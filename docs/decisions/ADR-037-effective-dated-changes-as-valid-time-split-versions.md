# ADR-037: Effective-Dated Changes as Valid-Time-Split Versions, Read As at a Valid Time

**Status**: Accepted. The engineering decision is final. The retrospective limit is SME-30's (`statusCase.retrospectiveLimitDays`, default 30, ratifiable by the academic registrar). The future limit set here (`statusCase.futureLimitDays`, default 366) is a product default for the academic registrar to confirm through the adoption checklist; it does not block the build.
**Date**: 2026-11-29
**Amends**: [ADR-013](ADR-013-bitemporal-storage.md). The four `TIMESTAMPTZ` columns stay. Two of ADR-013's consequences change: a table that accepts effective-dated changes may hold several transaction-current rows for one logical id, provided their valid periods do not overlap; and "`UPDATE` is never used on bitemporal rows" becomes enforced by a trigger, with `recorded_until` the only column an `UPDATE` may set. The non-overlap rule is enforced by an exclusion constraint over `tstzrange(valid_from, valid_to)`, an expression in a constraint, not a range column (see Rationale for the departure from ADR-013's rejection of `tstzrange`).
**Follows**: [ADR-016](ADR-016-authoritative-business-state-and-workflow-separation.md) (the record, not the case, holds business state); [ADR-031](ADR-031-governed-identity-merge-and-propagation.md) (changes as new versions); [ADR-038](ADR-038-one-transactional-outbox-for-domain-events.md) (the on-the-day event goes through the event outbox); [SME-30](sme-delegate-decisions-2026-11-28.md) (the retrospective limit)
**Backlog**: BL-212; decides BL-557 item 1 (BP-02-006 to 009 review Q8); constrains BL-216 (SME-30 limit)
**Patterns**: P-15 (migration discipline), P-13 (index by design), P-11 (many pods and partial failure: the effect sweep), P-21 (evidence for status claims), P-01 (test with production privileges); proposes a new catalogue pattern for effective-dated changes (see Guard)

## Context

What the repository shows (read 2026-11-29):

- **A future-dated change applies at once.** `transitionStatus` and `changeStudyArrangement` (`apps/api/src/platform/enrolment/service.ts:600–612` and `:754`) set `recorded_until = now` **and** `valid_to = validFrom` on the one transaction-current row, then insert the new version with `valid_from = validFrom`. `getEnrolment` (`:377–393`) reads `recorded_until IS NULL` only, so an interruption from next month is today's status in every read, snapshot and downstream trigger (pre-review BP-02-006 to 009, F1).
- **A retrospective change rewrites the past.** Setting `valid_to` on the retired row changes what the system believed before the change: a query as at a transaction time before the change now shows the old row ending, which it did not. This breaks principle §3 and ADR-013 ("`UPDATE` is never used on bitemporal rows").
- **The pattern is platform-wide.** 22 writes in 14 service files set `validTo` in the same `UPDATE` as `recordedUntil` (grep of `recordedUntil: <x>, validTo` in `apps/api/src`), for example `setFeeStatus` (`enrolment/service.ts:827`), marks, module results, catalogue, registration, right to study, CAS cases, business cases, corrections. Most use `validTo = now`; enrolment uses the caller's effective date.
- **The schema allows only one transaction-current row.** Every bitemporal table has `{table}_current_version_unique ON (tenant_id, id) WHERE recorded_until IS NULL` (65 partial indexes in `packages/db/migrations/0000_baseline.sql`; `bitemporalConstraintsSql` in `packages/db/src/temporal.ts`; `docs/architecture/data-model.md` §Bitemporal Pattern), and `{table}_unique_logical_transaction ON (tenant_id, id, recorded_at)`. So the as-currently-recorded valid-time history of an entity cannot be stored: after a change, the earlier period exists only on a transaction-retired row.
- **Reads assume one current row.** `enrolments.recordedUntil` is referenced 46 times in 33 non-test files, plus 8 raw-SQL `recorded_until IS NULL` reads of `enrolment`. Only 11 call sites use the `currentVersionWhere` or `pointInTimeWhere` helpers, which already apply the valid-time predicate.
- **A guard already orders changes.** `assertChangeAfterCurrentVersion` (`apps/api/src/platform/bitemporal-guard.ts`) refuses a change whose effective date is not after the current version's `valid_from`, in five services.
- **Status cases accept any date.** `decide()` (`apps/api/src/platform/status-cases/status-case-service.ts`) takes `effectiveDate ?? requestedEffectiveDate` with no future or past limit. SME-30 sets the past limit (30 days, beyond it a reason code and a second decider; BL-216, not built).
- **Side effects run at decision time.** After the write, `transitionStatus` recomputes the person's status, raises downstream triggers (SLC and others), requests delivery-ledger flows (`onEnrolmentChanged`, which carries `effectiveFrom` as data but does not defer dispatch), runs terminal listeners on withdrawal or graduation, and publishes `srs.student.status-changed`. For a future date all of them fire early.
- **The event envelope already separates the times.** `DomainEventEnvelope` has `occurredAt` and `validAt` (`docs/architecture/domain-events.md` §Event Envelope; `IntegrationBusPublisher.publish`).
- **PostgreSQL 16** is the database in compose and in the test containers. `btree_gist` ships in contrib and is a trusted extension, installable by a role with `CREATE` on the database ([PostgreSQL 16, btree_gist](https://www.postgresql.org/docs/16/btree-gist.html)).
- **Stage.** Alpha, pre-production. Changing a constraint on every bitemporal table, and every enrolment read, is acceptable now and expensive later.

## Decision

Keep valid-time-split transaction-current versions, as ADR-013 and principle §3 intend, and read as at a valid time (today, by default). Do not refuse future dates. The rule applies to every bitemporal table; enrolment adopts it first (BL-212) and the other tables follow table by table.

1. **One write path: a sequenced change.** A new helper in `packages/db/src/temporal.ts`:

   ```ts
   bitemporalChange(tx, table, {
     id, tenantId,
     effectiveFrom: Date,              // valid time the patch starts
     patch: Partial<Row>,              // only the fields that change
     orderedFields?: (keyof Row)[],    // fields whose later changes must not be overtaken (see 3)
   }): Promise<{ versionIds: string[] }>
   ```

   Inside the caller's transaction it:
   1. locks every transaction-current row of `(tenant_id, id)` with `SELECT ... FOR UPDATE`, ordered by `valid_from`;
   2. for each row whose valid period ends after `effectiveFrom`, sets `recorded_until = now()` and nothing else;
   3. re-inserts, with one `recorded_at = now()`:
      - for the row containing `effectiveFrom` and starting before it, a copy of its values valid `[row.valid_from, effectiveFrom)`;
      - for each affected period from `effectiveFrom` on, a copy of that row's values with `patch` applied, keeping its original `valid_to` (`NULL` for the last).

   The patch therefore runs through any later-dated rows that are already recorded, changing only the patched fields. No row is ever updated except to close it in transaction time.

2. **Reads are as at a valid time.** `currentVersionWhere` (valid at `now()`) is the default for "current". `pointInTimeWhere` serves historical and census reads. Each split-enabled table gets one repository read, for example `enrolmentAsAt(tx, tenantId, id, validAt = now())` and `listEnrolmentsAsAt(...)`, and no service reads `recorded_until IS NULL` alone. A second read, `pendingChanges(tx, tenantId, id)`, returns transaction-current rows with `valid_from > now()`, so screens and APIs can show "from 1 January: intermitting".

3. **Ordering rule for status-like fields.** A change is refused with 409 `later-change-pending` when a transaction-current row starting after `effectiveFrom` holds a different value of any `orderedFields` member from the row containing `effectiveFrom`. In words: a status, programme or mode change may not be inserted underneath a later change to the same field. The pending change must be rescinded first (item 6). For enrolment, `orderedFields` is `status_code`, `programme_id`, `mode_of_study_code` and `study_intensity_percent`. Other fields (for example `fee_status_code`) patch through. This replaces `assertChangeAfterCurrentVersion` on split-enabled tables. The transition validator checks the transition from the status valid at `effectiveFrom`, not from the latest row.

4. **Limits on effective dates.** They are enforced by the deciding service, not by the storage helper:
   - **Past:** SME-30. `statusCase.retrospectiveLimitDays` (default 30); beyond it a reason code and a second `status-case:decide` holder, with the funding effect shown (BL-216). A date before the valid start of the latest change to an ordered field is refused by item 3. Such a change is a correction of the record, not a new status change, and goes through a governed correction, which does not exist yet for enrolment (BL-222, the reinstatement case, covers a withdrawal only).
   - **Future:** `statusCase.futureLimitDays` (default 366, so a transfer from the next academic year, BP-02-006 A3, is accepted). Later dates are refused with 422.
   - **Day boundary:** an effective date (a calendar date) becomes `valid_from` at 00:00 in the tenant's time zone (`tenant.configuration.timezone`, default `Europe/London`), not 00:00 UTC (principle §19).

5. **Side effects happen when the change takes effect.** A new non-bitemporal table `scheduled_effect`, tenant-scoped with RLS:

   | Column | Notes |
   |---|---|
   | `id` | UUID PK |
   | `tenant_id` | RLS |
   | `entity_type`, `entity_id` | e.g. `enrolment`, the logical id |
   | `version_id` | the version that takes effect |
   | `change_kind` | `status`, `arrangement`, `fee-status` |
   | `change_key` | idempotency key, unique per tenant (the existing delivery `changeKey`) |
   | `effective_at` | the version's `valid_from` |
   | `applied_at`, `cancelled_at` | `NULL` until done or rescinded |
   | `attempts`, `last_error`, `created_at` | |

   - It is written in the same transaction as the change.
   - If `effective_at <= now()`, the service applies the effects at once through the same code path, and stamps `applied_at`.
   - Otherwise the worker's reconcile loop (`apps/api/src/worker.ts`) claims due rows (`effective_at <= now()`, not applied or cancelled) with `FOR UPDATE SKIP LOCKED`, applies them, and stamps `applied_at`.

   "Apply" is one method per entity, for example `EnrolmentService.applyEffects(tenantId, scheduledEffect)`, which:
   - recomputes the person's status as at now;
   - evaluates and inserts the downstream triggers;
   - requests the delivery flows (`onEnrolmentChanged`);
   - runs the terminal listeners;
   - enqueues `srs.student.status-changed` (or `srs.student.study-arrangement-changed`, F16 and BL-227) through the event outbox (ADR-038), with `validAt` the effective date and `occurredAt` the time it took effect.

   It is idempotent by `change_key`. For a retrospective change the effects run at decision time, and `validAt` is in the past. The audit record and `enrolment_status_transitions` row are written at decision time, as now.

6. **Rescinding a pending change.** Before its effective date, a future-dated change may be rescinded by a `status-case:decide` holder with a reason. Rescinding:
   - applies `bitemporalChange` with the prior values of the ordered fields from the same `effectiveFrom`, so the rows merge back in valid time and both beliefs stay in transaction time;
   - sets `cancelled_at` on its `scheduled_effect`;
   - records the rescission on the status case.

   After the date it is an ordinary new change.

7. **Schema, per split-enabled table** (enrolment first), in a numbered migration with its `_journal.json` entry:
   - `CREATE EXTENSION IF NOT EXISTS btree_gist;`
   - drop `{t}_current_version_unique` and add `CONSTRAINT {t}_current_no_overlap EXCLUDE USING gist (tenant_id WITH =, id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&) WHERE (recorded_until IS NULL)`;
   - replace `{t}_unique_logical_transaction` with `UNIQUE (tenant_id, id, recorded_at, valid_from)`, because one change inserts several rows with the same `recorded_at`;
   - add trigger `{t}_bitemporal_no_update`: `BEFORE UPDATE`, which raises unless `OLD.recorded_until IS NULL`, `NEW.recorded_until IS NOT NULL`, and every other column is unchanged (`to_jsonb(NEW) - 'recorded_until' = to_jsonb(OLD) - 'recorded_until'`). One shared function, `srs_bitemporal_no_update()`, serves every table.

   `bitemporalConstraintsSql` emits the new form for new tables. Existing tables move over as their writers adopt `bitemporalChange` (item 8).

8. **Other tables.** The 13 other service files that set `validTo` on a retired row move to `bitemporalChange`, table by table. Each move adds that table's constraint and trigger (item 7). A table whose changes are always effective now still uses the helper, with `effectiveFrom = now()`; it then holds two transaction-current rows (the closed-off remnant and the new version), which is the correct record. Its reads move to the as-at helpers in the same change.

## Rationale

- **It is what the model already promises.** Principle §3 asks the system to answer "what was true on date X?" and "what did the system believe on date X?". The split is the standard sequenced update of a bitemporal table. Rewriting `valid_to` answers neither question correctly.
- **Retrospective changes need it whichever option is chosen.** Refusing future dates removes only the future half of F1. A back-dated withdrawal still has to record both "enrolled until 1 November" and "withdrawn from 1 November" as currently believed, which needs two transaction-current rows. Once the split exists, future dating costs only the effect sweep.
- **The record holds the fact.** Under ADR-016, the business record, not the case, is authoritative. A known future status belongs on the record, where census reads (`pointInTimeWhere` as at a HESA or SLC date) and the portal can see it, not only in a case table that every reader must join.
- **The database enforces it, failing closed.** The exclusion constraint makes overlapping current periods impossible whatever the code does. The trigger makes "close only in transaction time" impossible to break by accident. ADR-013 rejected `tstzrange` columns for readability and Drizzle support; neither applies to a constraint expression, which leaves the columns, queries and Drizzle types unchanged. A GiST index on one constraint per table is a small price for the only fail-closed guard against overlap.
- **Fewer parts.** `scheduled_effect` is one small table drained by the reconcile loop the worker already runs (ADR-024, ADR-027), with the same `SKIP LOCKED` claim the outboxes use. No scheduler and no Temporal timer per change.

## Options considered

| Option | Verdict |
|---|---|
| Do nothing | Rejected. A future-dated interruption or transfer is today's status in every read and snapshot, and every change rewrites past belief (F1, principle §3) |
| Refuse future dates; hold the approved case until the day, then apply the change through the existing write | Rejected. It leaves retrospective changes rewriting `valid_to`, or still needs the split. It moves a known fact off the record into the case table, and it needs the same day-sweep |
| Refuse future dates, and for retrospective changes write only the new row (no remnant) | Rejected. The earlier period disappears from the as-currently-recorded history; census reads before the change date return nothing |
| Store pending future changes in a separate `enrolment_pending_change` table, keep one current row | Rejected. A second store for one fact; every reader of the future and every census read must merge two sources |
| Valid-time-split transaction-current versions, as-at reads, an effect sweep, DB-enforced non-overlap | **Chosen** |
| Enforce non-overlap in application code only, keeping a unique index on `(tenant_id, id, valid_from) WHERE recorded_until IS NULL` | Rejected as the main guard. It avoids `btree_gist` but lets a concurrent or careless writer create overlapping periods. Kept as the fallback if an institution's managed PostgreSQL refuses `btree_gist`, which none of the major ones do |
| Publish `status-changed` at decision time with a future `validAt`, and let consumers wait | Rejected. Every consumer would have to defer correctly, and the IAM, VLE and library flows would cut access early. The SRS knows when the change takes effect and says so then |

## Consequences

- **Breaking changes, acceptable at Alpha:**
  - every read of `enrolment` moves to the as-at helpers;
  - `getEnrolment` means "as at now";
  - the history endpoint (`getEnrolmentHistory`) returns several transaction-current rows;
  - integration tests that assert one current row change.
- **A future-dated change is visible as pending**, in the record, the API and screens, and takes effect on the day without anyone acting.
- **A future change is refused underneath another future change** to the same field until that one is rescinded (item 3). This is deliberate: silent reordering of status changes is worse.
- **A back-date before the latest status change is refused.** It needs a governed enrolment correction, which does not exist (risk noted against BL-222 and the correction service).
- **SME-30 is unaffected** and is still enforced in `decide()` (BL-216). Future dates gain a configurable limit.
- **Downstream triggers, delivery flows and terminal listeners move** from decision time to effect time. A UKVI compliance alert (F2, BL-213) remains a decision-time action; whether its due date runs from the decision or the effective date is for the compliance lead (already listed in the pre-review).
- **`docs/architecture/data-model.md`** §Bitemporal Pattern, the required-constraints block and the update procedure must be rewritten (BL row below). `bitemporalUpdate()` is deprecated in favour of `bitemporalChange()`.
- **Performance:** one GiST-backed constraint per split-enabled table, and an extra valid-time predicate on current reads. The existing B-tree indexes still serve tenant and person lookups; measure with the BL-212 test data before adding more (P-13, P-14).

## Guard

1. **Database:** the exclusion constraint and the no-update trigger on every split-enabled table (item 7).
2. **Architecture test** `apps/api/test/architecture/bitemporal-writes.test.ts`, in the form of the ADR-036 register test:
   - lists every table with a `recorded_until` column from the migrated schema;
   - asserts each has `{t}_current_no_overlap` and `{t}_bitemporal_no_update`, or is named in `NOT_YET_SPLIT` in the test;
   - asserts `NOT_YET_SPLIT` only shrinks: an entry for a table that has the constraint fails;
   - fails on any `.update(<t>).set({...validTo...})` in `apps/*/src`, `modules/*/src` and `packages/*/src` outside `packages/db/src/temporal.ts`;
   - fails on `isNull(<t>.recordedUntil)` for a split-enabled table outside its repository read file.
3. **Integration test** `apps/api/test/enrolment-effective-dating.int.test.ts`, as the application role (P-01):
   - a future-dated interruption: `getEnrolment` is unchanged until the date, `pendingChanges` shows it, the sweep applies it on the day (clock moved), and the person status, triggers, delivery flows and one event follow;
   - a retrospective withdrawal within 30 days: two transaction-current rows, effects at once, `validAt` in the past;
   - a read as at a transaction time before each change returns exactly what it returned before (no rewritten belief);
   - a status change under a pending later status change gets 409 `later-change-pending`, and a fee-status change patches through both rows;
   - rescinding merges the rows back and cancels the effect;
   - two concurrent changes: one wins, the other fails or waits, never overlapping;
   - a direct `UPDATE enrolment SET status_code = ...` by the application role raises.
4. **Unit tests** for `bitemporalChange`: splitting at a mid-period date, at a row boundary, and after the last row.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| `bitemporalChange` sequenced-change helper, as-at and pending reads, constraint and trigger SQL in `packages/db` (ADR-037 items 1, 2, 7) | Feature | Platform | P1 | M |
| Enrolment effective dating: migration (btree_gist, exclusion constraint, widened unique, no-update trigger); transitions, transfer and fee status through `bitemporalChange`; ordering rule; `statusCase.futureLimitDays`; tenant-time-zone day boundary (BL-212 itself) | Defect | Registration & status | P1 | L |
| Move every enrolment read to the as-at helpers (46 Drizzle references in 33 files, 8 raw-SQL reads) | Tech debt | Registration & status | P1 | M |
| `scheduled_effect` table and worker sweep; `EnrolmentService.applyEffects` for person status, triggers, delivery flows, terminal listeners and the status event; `srs_outbox_*` gauges with `outbox="scheduled_effect"` | Feature | Platform | P1 | M |
| Rescind a pending future-dated status change from its status case | Feature | Registration & status | P2 | S |
| Show pending future-dated changes on the admin enrolment and portal status screens | Feature | Registration & status | P2 | S |
| Move the other 13 bitemporal writers to `bitemporalChange`, table by table, until `NOT_YET_SPLIT` is empty | Tech debt | Platform | P2 | L |
| Bitemporal guard: architecture test and effective-dating integration test (ADR-037 Guard) | Test | Platform | P1 | M |
| Rewrite `data-model.md` §Bitemporal Pattern and ADR-013 consequences for split versions, as-at reads and the no-update trigger | Docs | Documentation | P2 | S |
