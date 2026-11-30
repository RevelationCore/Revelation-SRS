# ADR-038: One Transactional Outbox for Domain Events

**Status**: Accepted
**Date**: 2026-11-29
**Amends**: [ADR-035](ADR-035-service-metrics-and-alerts-that-can-fire.md), the `srs_outbox_*` label values. `outbox="workflow"` is retired, because the workflow outbox becomes the event outbox, reported as `outbox="event"`, the value ADR-035 reserved for BL-009. `outbox="scheduled_effect"` is added for [ADR-037](ADR-037-effective-dated-changes-as-valid-time-split-versions.md). `adjustment_distribution` and `delivery` are unchanged. The `OutboxBacklogOld` rule needs no change, because it groups by `outbox`.
**Follows**: [ADR-024](ADR-024-live-temporal-execution.md) (the workflow outbox and the reconcile loop); [ADR-027](ADR-027-shared-runtime-state-in-postgresql.md) (NATS stays for domain events, through the outbox; `SKIP LOCKED` claims); [ADR-019](ADR-019-per-target-exchange-ledger-and-reconciliation.md) (per-target ledgers); [ADR-031](ADR-031-governed-identity-merge-and-propagation.md) (merge events already go through the outbox); [ADR-004](ADR-004-message-broker.md) (NATS JetStream)
**Backlog**: BL-009 (readiness 2.1, audit AVL-2); decides BL-557 item 2 (BP-02-010 OQ-7, pre-review F8)
**Patterns**: P-10 (transactional outbox), P-11 (many pods and partial failure), P-26 (every alert can fire), P-20 (enforceable module boundaries), P-01 (test with production privileges); changes P-10's "How to do it" and "Guard" (see Guard)

## Context

What the repository shows (read 2026-11-29):

- **55 publish calls in 22 files publish after commit, or not at all.** A grep of `eventBus.publish` and `.publish(EVENT_TYPES` in `apps/api/src` finds 60 calls. Five are relays (below); the other 55 are domain publish sites. The most are in:
  - `routes/students.ts` (6), in route handlers;
  - `catalogue/service.ts` (6);
  - `enrolment/service.ts` (5);
  - `registration/service.ts` and `governance/board-service.ts` (4 each).

  They run after `withTenantContext` has committed, guarded by `if (this.eventBus.isConnected())`. An event is lost if NATS is down, or if the pod stops between commit and publish. The wellbeing, attendance and VLE projections then diverge with no repair (AVL-2). `srs.student.re-enrolled` is one of them (`registration-periods/service.ts` `confirm()`; pre-review BP-02-010 F8).
- **A correct generic outbox already exists, under a narrow name.** `workflow_event_outbox` (`0000_baseline.sql:11322`) has these columns:
  - `id`, `tenant_id`, `event_type`, `event_version`, `correlation_id`, `data_classification`, `payload`;
  - `created_at`, `published_at`, `publish_attempts`, `next_attempt_at`, `last_error`.

  It has RLS and a partial index on unpublished rows. `enqueueWorkflowEvent(tx, ...)` (`apps/api/src/platform/platform-controls/workflow-event-outbox.ts`) writes it in the caller's transaction. `WorkflowEventOutbox` publishes it:
  - `publishNow` runs after commit;
  - `drain` runs from the worker;
  - rows are claimed `FOR UPDATE SKIP LOCKED`;
  - rows are published in `created_at` order, and the batch stops at the first failure;
  - backoff doubles, up to 5 minutes;
  - the row id is the envelope id and the NATS `msgID`.

  The workflow bridge, review execution and review activities use it, and so do identity merge and unmerge (`identity-resolution-service.ts:282`, `identity-unmerge-service.ts:166`), which are not workflow events.
- **Two per-feature outboxes are ledgers, not event queues.**
  - `adjustment_distribution` (`AdjustmentDistributionDispatcher`) is the per-target record of an adjustment instruction. Its `request_published_at` and `withdrawal_published_at` stamps interlock with `withdrawAuthorisedAdjustment`, which locks the same rows (ADR-034).
  - `delivery_item` (`DeliveryService.dispatchTenant`) is the per-target delivery ledger of ADR-019, with status, acknowledgement and failure.

  Each row has a fixed `request_event_id`. Their publish state is part of their business state.
- **The worker drains all three.** `reconcile()` (`apps/api/src/worker.ts:84–123`) calls `workflowReconciler.runOnce()`, `adjustmentDispatcher.drain()` and `deliveryService.drain()` every 15 s. `recordOutboxBacklogs()` sets `srs_outbox_pending` and `srs_outbox_oldest_pending_age_seconds` for `workflow`, `adjustment_distribution` and `delivery` (ADR-035).
- **The publisher supports de-duplication.** `IntegrationBusPublisher.publish` (`apps/api/src/platform/integration-bus/publisher.ts`) takes an `eventId` and sends it as the JetStream `msgID` (the `Nats-Msg-Id` header). The server drops a repeat inside the stream's duplicate window, a couple of minutes by default ([NATS JetStream headers](https://docs.nats.io/reference/jetstream/api/headers); [Synadia, de-duplication window](https://www.synadia.com/insights/checks/nats-large-deduplication-window)). `ensureStream` creates `SRS_EVENTS` with no explicit configuration.
- **Consumers already de-duplicate by event id.** The wellbeing and attendance consumers record `envelope.id` in their `event_log` in the same transaction as the handler, and skip ids already recorded (`modules/*/src/consumers/consumer.ts`, `repositories/event-log-repository.ts`). The domain-events catalogue requires it (§Event Envelope).
- **Ordering is promised per partition.** Principle §12 says events are "durable, ordered within a partition". The catalogue gives a partition key per event (for example `personId` for `srs.student.*`). Nothing in the code carries a partition key or a sequence.
- **Stage.** Alpha, pre-production. Renaming a table and changing 55 call sites is cheap now.

## Decision

1. **One generic event outbox for domain events.** Rename `workflow_event_outbox` to `event_outbox`, in a numbered migration with its `_journal.json` entry, and add:

   | Column | Type | Notes |
   |---|---|---|
   | `seq` | `bigint GENERATED ALWAYS AS IDENTITY`, unique | publish order |
   | `partition_key` | `text NOT NULL` | the catalogue's key, for example the `personId`; `tenant_id` when the catalogue gives none |
   | `occurred_at` | `timestamptz NOT NULL DEFAULT now()` | |
   | `valid_at` | `timestamptz NOT NULL DEFAULT now()` | the fact's valid time (ADR-037) |
   | `causation_id` | `text` | |
   | `subject_suffix` | `text` | for consumer-addressed subjects, checked as the publisher checks it |

   Replace the unpublished index with `(tenant_id, seq) WHERE published_at IS NULL`. The row `id` stays the event id. RLS is unchanged.

2. **Per-target ledgers stay their own outboxes.** `adjustment_distribution` and `delivery_item` keep their dispatchers. Their publish stamps are business state, and moving them would split one fact across two tables. The rule for new work: **an event goes through `event_outbox`, unless it is the publication of a per-target ledger row with its own lifecycle (ADR-019), which uses that row's fixed event id.** No other per-feature outbox may be added.

3. **The only way to publish is `events.enqueue(tx, event)`.** A new `EventOutbox` class (in `apps/api/src/platform/integration-bus/event-outbox.ts`, replacing `WorkflowEventOutbox`) offers:
   - `enqueue(tx, { type, version, partitionKey, dataClassification, payload, correlationId, causationId?, validAt?, subjectSuffix? }): Promise<string>`, which inserts the row in the caller's transaction and returns the event id. A `TenantScopedDb` is required, so it cannot be called outside a transaction. It validates the type against `EVENT_TYPES` and the payload against the event's schema before insert, so a bad event fails the business transaction rather than blocking the relay.
   - `publishNow(tenantId, ids)`, called after commit for low latency. It never throws.
   - `drain()`, the relay, called by the worker's reconcile loop.
   - `backlog(tenantId)`, for the gauges.
   - `purge()`, which deletes published rows older than `EVENT_OUTBOX_RETENTION_DAYS` (default 7, in the one configuration schema, P-06). Payloads carry personal data and JetStream holds the published copy.

   Services receive `EventOutbox` in their constructors, never `IntegrationBusPublisher`. Only the three relays (`EventOutbox`, `AdjustmentDistributionDispatcher`, `DeliveryService` dispatch) hold the publisher. `app.ts` wires it so.

4. **The relay.** It runs in `srs-worker` (`reconcile()`), and also as `publishNow` in `srs-api`, both through the same code.
   - Per tenant, claim up to 100 unpublished, due rows in `seq` order with `FOR UPDATE SKIP LOCKED`.
   - Publish each with `eventId = id`, `occurredAt`, `validAt`, `causationId`, `subjectSuffix`, and the new envelope fields `partitionKey` and `sequence` (`seq`).
   - On success stamp `published_at`. On failure set `publish_attempts`, `last_error` and `next_attempt_at` (exponential, capped at 5 minutes, as now). **Skip the rest of that partition key for this batch, and continue with other partition keys.** One stuck student does not stop a tenant's events, and no event overtakes an earlier one for the same key.
   - There is no producer-side dead letter. A publish fails because the broker or the network is down, and giving up would lose the event; a row that keeps failing raises `OutboxBacklogOld` (ADR-035, age over 900 s), and its `last_error` says why.
   - The publish runs while the row is locked. `IntegrationBusPublisher` must apply a publish timeout (P-09; default 5 s) so a hung broker cannot hold locks for long.

5. **Ordering contract.**
   - **Producer:** events with the same `(tenant_id, partition_key)` are published in `seq` order, and `seq` follows commit order for one aggregate, because `enqueue` is called after the aggregate's rows are written and locked in the same transaction.
   - **Consumer:** JetStream redelivery can reorder. A consumer that applies state where order matters keeps the last `sequence` applied per `partitionKey`, and ignores an older one.
   - **No global order** is promised across partition keys.
   - The envelope additions are optional fields, so they are non-breaking under §Schema Versioning.

6. **De-duplication.**
   - **Delivery is at least once.** The id is fixed at enqueue, sent as `Nats-Msg-Id`, and stored by consumers.
   - The JetStream window catches a republish after a crash between publish and stamp.
   - Consumers' `event_log` is the authoritative de-duplication, for anything older than the window.
   - `ensureStream` sets `SRS_EVENTS` explicitly instead of taking the defaults:
     - `duplicate_window: 10m`, longer than the relay's 5-minute backoff cap;
     - file storage;
     - `max_age` from configuration (default 30 days).

7. **Migrating the 55 call sites.** Each `if (eventBus.isConnected()) await eventBus.publish(...)` after commit becomes `events.enqueue(tx, ...)` inside the transaction that made the change, then `events.publishNow(tenantId, ids)` after it.
   - The six publishes in `routes/students.ts` move into the services the routes call.
   - Where the change and the publish are now in different transactions, the publish moves into the change's transaction; where there is no transaction, the change gets one.
   - The migration is done by area, enrolment and registration first, because of the BP-02-010 interim rule. It is finished when the guard's allow-list holds only the three relays.

8. **BP-02-010 OQ-7 and the interim rule.** `srs.student.re-enrolled` is implemented and stays (pre-review F1: it is published by `confirm()`). The interim rule, "no adapter may depend on `srs.student.re-enrolled` alone", lifts when `registration-periods/service.ts` enqueues it through the outbox and the guard test passes for it. *Lifted 2026-11-30 (BL-572).*

## Rationale

- **The pattern is already in the code and already right.** The workflow outbox has the transaction, the claim, the order and the backoff. Generalising it adds no new part and no new technology; it ends the 55-site exception.
- **One outbox, not one per feature.** One relay, one gauge, one alert, one place to look. Per-feature event outboxes would multiply relays and gauges for no gain. The two ledgers are not exceptions to this: they are business records whose publish state matters to their own logic (ADR-019, ADR-034).
- **Partition-scoped blocking.** The current relay stops the whole batch on a failure. That keeps order, but one bad row would stall every event in the tenant. Blocking by partition key keeps the order principle §12 promises and no more.
- **Validation at enqueue.** A payload that fails its schema fails the change that produced it, while the user is still there to see the error. It does not block a partition in the relay later.
- **The structural guard is stronger than a lint rule.** If no service has the publisher, a direct publish does not compile. The grep test catches what wiring alone does not.

## Options considered

| Option | Verdict |
|---|---|
| Do nothing; keep publishing after commit | Rejected. Events are lost during a NATS outage or a crash (AVL-2), against principle §12's "durable" |
| Retry the direct publish in-process | Rejected. A crash between commit and publish still loses the event |
| One outbox table per feature (enrolment, catalogue, assessment and so on) | Rejected. More relays, gauges and alerts, and the same code repeated |
| Fold the adjustment and delivery ledgers into `event_outbox` | Rejected. Their publish stamps are part of their state and their locking (ADR-034); a second table would split one fact |
| Change data capture from the PostgreSQL WAL (Debezium, logical decoding) | Rejected. It adds a connector, replication slots and their operations, and it captures row changes, not domain events. Reconsider only if outbox write volume is measured as a problem |
| Publish to NATS inside the database transaction | Rejected. A two-phase problem with no two-phase protocol; a commit can still fail after publish |
| Temporal as the relay | Rejected. Temporal is behind a rollout flag (ADR-024), and an activity per event adds load and a dependency for a table scan |
| Rename and extend `workflow_event_outbox` as `event_outbox`; keep the two ledgers; one relay with partition-scoped order | **Chosen** |

## Consequences

- **Events survive a NATS outage and a pod crash.** The API's change succeeds while NATS is down, and events follow when it returns. The `isConnected()` checks go.
- **Every change that publishes writes one more row in its transaction.** At current volumes this is negligible; the relay purges published rows after 7 days.
- **Publish latency:** normally immediate (`publishNow`), at worst one reconcile interval (15 s) plus backoff.
- **`srs-worker` must run wherever events matter.** It already must, for the workflow and ledger relays (ADR-024).
- **ADR-035 changes:**
  - `outbox="workflow"` disappears and `outbox="event"` appears;
  - `outbox="scheduled_effect"` is added (ADR-037);
  - the dashboard panels, the label list in the metrics catalogue and the runbook entry for `OutboxBacklogOld` follow.
- **Envelope:** two optional fields, `partitionKey` and `sequence`. `docs/architecture/domain-events.md` and `schemas/events/envelope.v1.json` gain them.
- **Modules:** wellbeing and attendance publish nothing to the core stream today. If they do, they add the same table in their own schema and relay, under the same rule (P-20: no module writes core tables).

## Guard

1. **Wiring:** services take `EventOutbox`, not `IntegrationBusPublisher` (item 3). A service that needs the publisher does not get one from `app.ts`.
2. **Architecture test** `apps/api/test/architecture/event-publish.test.ts`:
   - fails on any `.publish(` on an `IntegrationBusPublisher`, or `eventBus.publish(`, in `apps/*/src`, `modules/*/src` and `adapters/*/src`, outside `integration-bus/event-outbox.ts`, `adjustments/distribution-dispatcher.ts` and `delivery/delivery-service.ts`;
   - fails on `eventBus.isConnected()` outside those files and the health routes;
   - has an allow-list of not-yet-migrated files that may only shrink, and is empty when BL-009 closes.
3. **Integration test** `apps/api/test/event-outbox.int.test.ts` (testcontainers PostgreSQL and NATS, as the application role, P-01):
   - BL-009's done-when: stop NATS; confirm a re-enrolment and approve a status change; the API calls succeed; start NATS; run the relay; a JetStream consumer that de-duplicates by id receives each event exactly once;
   - a rolled-back transaction leaves no outbox row and publishes nothing;
   - a publish failure for one partition key does not delay another's, and same-key events arrive in `seq` order;
   - running two relays at once publishes each row once;
   - a republish of a stamped-but-uncommitted row is dropped by the duplicate window.
4. **ADR-035's catalogue test** expects `outbox` values `event`, `adjustment_distribution`, `delivery` and `scheduled_effect`.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| `event_outbox`: rename and extend `workflow_event_outbox`; `EventOutbox` (enqueue with schema validation, publishNow, partition-scoped relay, backlog, purge); envelope `partitionKey` and `sequence`; publish timeout; workflow and identity callers moved | Feature | Integrations | P1 | M |
| Move the 55 direct publish sites (22 files) into their transactions through `EventOutbox`, enrolment and registration first; services lose the publisher | Tech debt | Integrations | P1 | L |
| Event outbox guards: architecture test and NATS-outage integration test (ADR-038 Guard) | Test | Integrations | P1 | M |
| Configure `SRS_EVENTS` explicitly: 10-minute duplicate window, file storage, `max_age` from configuration | Improvement | Infrastructure | P2 | S |
| ADR-035 label values `event` and `scheduled_effect` (retire `workflow`): worker gauges, catalogue test, dashboard, `OutboxBacklogOld` runbook | Improvement | Infrastructure | P2 | S |
| Docs: domain-events envelope and ordering contract, BP-02-010 v0.2 answer to OQ-7, ADR-024 consequence note | Docs | Documentation | P3 | S |
