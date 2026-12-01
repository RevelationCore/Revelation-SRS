# ADR-042: One NATS Identity per Service, and a Filtered Stream for Each Connector

**Status**: Accepted
**Date**: 2026-11-30
**Follows**: [ADR-040](ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) decision 1.8 (defence in depth: the broker enforces the audience), which left the mechanism to be chosen after testing; [ADR-038](ADR-038-one-transactional-outbox-for-domain-events.md) (one event outbox, `SRS_EVENTS` declared by the `srs-nats-streams` Job, order per partition key); [ADR-032](ADR-032-tenant-bound-service-identity-for-the-vle-connector.md) (the VLE connector is a separately deployed adapter, one deployment per tenant); BL-337 (nkey authentication on the bus)
**Decides**: ADR-040 decision 1.8
**Backlog**: BL-605
**Patterns**: P-03 (deny by default), P-24 (a service authenticates as itself), P-30 (personal data leaves only through registered per-recipient channels: this is its "broker identity" bullet), P-05 (refuse insecure configuration), P-01 (test with production privileges: here, the production broker configuration), P-20 (enforceable module boundaries); proposes a new catalogue pattern (see Guard)

## Context

What the repository shows, and what was measured against `nats:2.10-alpine` (server v2.10.29) and `nats@2.29.3`, the client every service uses (2026-11-30):

- **One user for everything.** `infra/k8s/base/nats.yaml` has one account `SRS` with JetStream and one nkey user, `$SRS_NKEY_PUBLIC`, with no permissions. Every Deployment (`srs-api`, `srs-worker`, `srs-wellbeing`, `srs-attendance`, `srs-vle-adapter` in `infra/k8s/base/api.yaml` and `workers.yaml`) reads the same seed from OpenBao `kv/data/srs/nats`, and every OpenBao policy in `infra/k8s/base/openbao.yaml` can read it. Any service, including the replaceable VLE connector, can create a consumer on `srs.>` and read every person-bearing `internal` event.
- **Who does what on the bus.**
  - `IntegrationBusPublisher` (`apps/api/src/platform/integration-bus/publisher.ts`), run by `srs-api` and `srs-worker`, publishes to `srs.>` and, in `ensureStream`, creates `SRS_EVENTS` or updates its duplicate window and maximum age. Nothing in `apps/api` subscribes.
  - Wellbeing (`modules/wellbeing/src/consumers/consumer.ts`, durable `wellbeing-context-consumer`) and attendance (`modules/attendance/src/consumers/consumer.ts`, durable `attendance-context-consumer`) each create one durable pull consumer on `SRS_EVENTS` with several `filter_subjects`, and update the filter on restart.
  - The VLE connector (`adapters/vle/src/consumers/vle-event-consumer.ts`) creates one durable per tenant, `vle-connector-<tenantId>` (`event-ledger-repository.ts`), on `SRS_EVENTS`, with `filter_subjects` = `VLE_SUBSCRIBED_SUBJECTS` (`adapters/vle/src/consumers/handlers.ts:31`). That list now has six subjects: three catalogue events (audience `connector`), `srs.adjustment.distribution-requested.vle`, `srs.adjustment.distribution-withdrawal-requested.vle` and `srs.delivery.requested.f-sis-vle-01`. It restarts from the highest `stream_seq` in `vle_event_ledger`.
- **Per-user JetStream API permissions cannot limit a multi-filter consumer's filters.** Measured: with `filter_subjects` (an array), `nats@2.29.3` sends the legacy `$JS.API.CONSUMER.DURABLE.CREATE.<stream>.<durable>` (`jsmconsumer_api.js`: "new api doesn't support multiple filter subjects"). The filter is only in the request body, so a subject permission cannot see it. Only a single `filter_subject` with the new API puts the filter in the subject (`$JS.API.CONSUMER.CREATE.<stream>.<name>.<filter>`). Limiting the connector by filter would therefore mean one consumer per subject, which loses the order between an adjustment request and its withdrawal.
- **Permissions on the stream name do work.** Every JetStream API subject names the stream. Measured with an allow-list user: consumer create, info, next and ack on a named stream are allowed, and everything on another stream (info, consumer create in all three forms, `STREAM.MSG.GET`, `DIRECT.GET`) is refused with a permissions violation.
- **A sourced stream can carry exactly the allowed subjects, in order.** Measured: a stream `VLE_EVENTS` with no subjects of its own and one source, `SRS_EVENTS` with `subject_transforms` (one identity transform per allowed subject), received only the allowed subjects, in their `SRS_EVENTS` order. It back-fills from the start of `SRS_EVENTS` when created late, and it waits without error when `SRS_EVENTS` does not exist yet. The `nats` CLI in `natsio/nats-box:0.14.5` declares and edits it with `--config <json>`, and that image has `jq`.
- **Core NATS leaks around JetStream unless subscriptions are limited too.** In one account, any user may by default subscribe to `srs.>` (live copies of every event) or to `_INBOX.>` (other services' pull replies, which carry the messages). Measured: a subscribe allow-list of one service-specific inbox prefix refuses both, and `nats.js` honours the `inboxPrefix` connect option for requests, pull consumers and publish acknowledgements.
- **The deployed configuration does not start.** Measured with the ConfigMap's `nats.conf` as written: `nats-server` exits on `unknown field "log_time"` (the option is `logtime`), and, with that fixed, exits again with `Not allowed to enable JetStream on the system account`, because `system_account: SRS` names the JetStream account. `apps/api/test/nats-auth.int.test.ts` did not catch either, because it boots a hand-copied subset of the file.

## Decision

1. **One account, one user per service, each with an allow-list.** The `SRS` account keeps JetStream. It has six nkey users, each with `publish` and `subscribe` allow-lists and nothing else. Anything not allowed is denied (P-03). There are no deny lists and no `>` grants.

2. **The VLE connector reads its own stream, `VLE_EVENTS`, never `SRS_EVENTS`.** `VLE_EVENTS` has no subjects of its own, so nothing can publish into it. It has one source, `SRS_EVENTS`, with one identity subject transform for each subject in `VLE_SUBSCRIBED_SUBJECTS`. The VLE user may create, read and acknowledge durable consumers on `VLE_EVENTS` only. It may not create, edit or delete any stream, delete a consumer, read a message directly, subscribe to an event subject, or publish one. The broker therefore holds only `connector` and VLE-suffixed data where the connector can reach it, which is ADR-040 1.8's audience rule enforced by the stream's contents rather than by the consumer's filter. The connector keeps one multi-filter consumer per tenant, so cross-subject order is kept.

3. **Every service uses its own inbox prefix.** `packages/service-client` exports `NATS_INBOX_PREFIX = { core: '_INBOX_core', wellbeing: '_INBOX_wellbeing', attendance: '_INBOX_attendance', vle: '_INBOX_vle' } as const`. `natsConnectOptions(servers, env, { inboxPrefix })` takes it as a required third argument, so a caller that forgets it does not compile. `srs-api` and `srs-worker` share `_INBOX_core`: they run the same publisher and their replies are publish acknowledgements with no event data. The streams Job uses `_INBOX_streams`.

4. **The system account is a separate, empty `SYS`.** `system_account: SYS`, with `SYS: {}` holding no users and no JetStream. `log_time` becomes `logtime`.

5. **The `nats.conf` in the `srs-nats-config` ConfigMap** becomes, exactly:

   ```
   port: 4222
   http_port: 8222

   jetstream {
     store_dir: /data/jetstream
     max_memory_store: 1GB
     max_file_store: 10GB
   }

   # ADR-042: one identity per service, each with an allow-list; anything not
   # allowed is denied. Each service has its own inbox prefix, so no service
   # can read another's replies.
   CORE = {
     publish: { allow: ["srs.>", "$JS.API.INFO",
                        "$JS.API.STREAM.INFO.SRS_EVENTS", "$JS.API.STREAM.CREATE.SRS_EVENTS", "$JS.API.STREAM.UPDATE.SRS_EVENTS"] }
     subscribe: { allow: ["_INBOX_core.>"] }
   }

   accounts {
     SRS {
       jetstream: enabled
       users: [
         { nkey: $SRS_NATS_API_PUBLIC,    permissions: $CORE }
         { nkey: $SRS_NATS_WORKER_PUBLIC, permissions: $CORE }
         { nkey: $SRS_NATS_WELLBEING_PUBLIC, permissions: {
             publish: { allow: ["$JS.API.INFO", "$JS.API.STREAM.INFO.SRS_EVENTS",
                                "$JS.API.CONSUMER.DURABLE.CREATE.SRS_EVENTS.wellbeing-context-consumer",
                                "$JS.API.CONSUMER.INFO.SRS_EVENTS.wellbeing-context-consumer",
                                "$JS.API.CONSUMER.MSG.NEXT.SRS_EVENTS.wellbeing-context-consumer",
                                "$JS.ACK.SRS_EVENTS.wellbeing-context-consumer.>"] }
             subscribe: { allow: ["_INBOX_wellbeing.>"] } } }
         { nkey: $SRS_NATS_ATTENDANCE_PUBLIC, permissions: {
             publish: { allow: ["$JS.API.INFO", "$JS.API.STREAM.INFO.SRS_EVENTS",
                                "$JS.API.CONSUMER.DURABLE.CREATE.SRS_EVENTS.attendance-context-consumer",
                                "$JS.API.CONSUMER.INFO.SRS_EVENTS.attendance-context-consumer",
                                "$JS.API.CONSUMER.MSG.NEXT.SRS_EVENTS.attendance-context-consumer",
                                "$JS.ACK.SRS_EVENTS.attendance-context-consumer.>"] }
             subscribe: { allow: ["_INBOX_attendance.>"] } } }
         { nkey: $SRS_NATS_VLE_PUBLIC, permissions: {
             publish: { allow: ["$JS.API.INFO", "$JS.API.STREAM.INFO.VLE_EVENTS",
                                "$JS.API.CONSUMER.DURABLE.CREATE.VLE_EVENTS.*",
                                "$JS.API.CONSUMER.INFO.VLE_EVENTS.*",
                                "$JS.API.CONSUMER.MSG.NEXT.VLE_EVENTS.*",
                                "$JS.ACK.VLE_EVENTS.>"] }
             subscribe: { allow: ["_INBOX_vle.>"] } } }
         { nkey: $SRS_NATS_STREAMS_PUBLIC, permissions: {
             publish: { allow: ["$JS.API.INFO",
                                "$JS.API.STREAM.INFO.SRS_EVENTS", "$JS.API.STREAM.CREATE.SRS_EVENTS", "$JS.API.STREAM.UPDATE.SRS_EVENTS",
                                "$JS.API.STREAM.INFO.VLE_EVENTS", "$JS.API.STREAM.CREATE.VLE_EVENTS", "$JS.API.STREAM.UPDATE.VLE_EVENTS"] }
             subscribe: { allow: ["_INBOX_streams.>"] } } }
       ]
     }
     # No users and no JetStream: nats-server refuses JetStream on the system account.
     SYS: {}
   }

   system_account: SYS
   no_auth_user: ""

   logtime: true
   debug: false
   trace: false
   ```

   - *Amended 2026-12-01 (BL-617): the config ends with `include ./cluster.conf`, which is empty in the base and holds `server_name: $POD_NAME` and the routes to each replica in the production overlay (`nats-cluster-patch.yaml`), so the three production nodes are one cluster.*
   - The consumer-create grants are the legacy `DURABLE.CREATE` form because that is what `nats@2.29.3` sends for `filter_subjects`, for both create and update. Nobody is granted the new-API `CONSUMER.CREATE` form, which nothing uses.
   - The VLE user's consumer name is `*`, because one connector deployment per tenant names its durable `vle-connector-<tenantId>` and the server configuration is not per tenant (see decision 9).
   - The core users keep create and update on `SRS_EVENTS` only, because `ensureStream` runs on connect (ADR-038); they cannot delete or purge it, read from it, or touch `VLE_EVENTS`.
   - The streams user can declare the two streams and nothing else: it cannot read a message or create a consumer.

6. **Keys and secrets.**
   - The `srs-nats-nkey` Kubernetes Secret holds six public keys, `api-public`, `worker-public`, `wellbeing-public`, `attendance-public`, `vle-public` and `streams-public`, and one seed, `streams-seed`, for the Job. The `srs-nats` StatefulSet maps each public key to the environment variable of the same name in item 5 (`SRS_NATS_API_PUBLIC` from `api-public`, and so on). `SRS_NKEY_PUBLIC` and the keys `public` and `seed` are removed.
   - Each service's seed moves to its own OpenBao path, `kv/data/srs/nats/api`, `…/worker`, `…/wellbeing`, `…/attendance` and `…/vle-adapter`, field `nkey_seed`. Each Deployment's `agent-inject-secret-nats` annotation and template read its own path. Each OpenBao policy in `openbao.yaml` grants read on its own path only; `kv/data/srs/nats` is removed from every policy.
   - New script `infra/scripts/provision-nats-identities.mjs` generates the six key pairs with `nkeys.js` and prints the `kubectl create secret generic srs-nats-nkey …` and `bao kv put kv/srs/nats/<service> nkey_seed=…` commands. It writes nothing to disk. The production overlay's prerequisite 2 is reworded to name it.

7. **The `srs-nats-streams` Job declares both streams.**
   - `VLE_EVENTS`'s configuration lives in one file, `infra/k8s/base/nats/vle-events.json`:
     ```json
     {
       "name": "VLE_EVENTS", "subjects": [], "retention": "limits", "storage": "file",
       "num_replicas": 1, "discard": "old", "max_age": 2592000000000000, "max_bytes": 2147483648,
       "duplicate_window": 600000000000,
       "sources": [{ "name": "SRS_EVENTS", "subject_transforms": [
         { "src": "srs.catalogue.programme-updated",                      "dest": "srs.catalogue.programme-updated" },
         { "src": "srs.catalogue.module-updated",                         "dest": "srs.catalogue.module-updated" },
         { "src": "srs.catalogue.learning-outcome-updated",               "dest": "srs.catalogue.learning-outcome-updated" },
         { "src": "srs.adjustment.distribution-requested.vle",            "dest": "srs.adjustment.distribution-requested.vle" },
         { "src": "srs.adjustment.distribution-withdrawal-requested.vle", "dest": "srs.adjustment.distribution-withdrawal-requested.vle" },
         { "src": "srs.delivery.requested.f-sis-vle-01",                  "dest": "srs.delivery.requested.f-sis-vle-01" }
       ]}]
     }
     ```
     `max_age` is 30 days, the same as `SRS_EVENTS`.
   - `infra/k8s/base/kustomization.yaml` gains a `configMapGenerator` entry `srs-nats-streams` with that file. The Job mounts it read-only at `/etc/nats-streams`.
   - The Job's `NKEY_SEED` comes from key `streams-seed`. Every `nats` call adds `--inbox-prefix _INBOX_streams`. After `SRS_EVENTS` (unchanged), it runs:
     ```sh
     jq --argjson r "$STREAM_REPLICAS" '.num_replicas = $r' /etc/nats-streams/vle-events.json > /tmp/vle-events.json
     if nats $OPTS stream info VLE_EVENTS >/dev/null 2>&1; then
       nats $OPTS stream edit VLE_EVENTS --config /tmp/vle-events.json --force
     else
       nats $OPTS stream add VLE_EVENTS --config /tmp/vle-events.json
     fi
     nats $OPTS stream info VLE_EVENTS --json | head -c 400
     ```
     with `OPTS="--server $NATS_URL --nkey /tmp/nkey --inbox-prefix _INBOX_streams"`. `STREAM_REPLICAS` applies to both streams, so the production overlay needs no change.
   - `infra/compose/docker-compose.yml` gains a one-shot `nats-streams` service (`natsio/nats-box:0.14.5`, `depends_on: nats: service_healthy`, the same JSON mounted) that declares `VLE_EVENTS` against the unauthenticated development NATS. The source waits for `SRS_EVENTS`, which the API still creates on connect.

8. **What each service's code changes.**
   - **`packages/service-client/src/nats.ts`**: `NATS_INBOX_PREFIX` and the required `{ inboxPrefix }` argument (item 3). `packages/auth`'s re-export follows. `assertNatsCredentials` is unchanged.
   - **`apps/api`**: `IntegrationBusPublisher.connect` passes `NATS_INBOX_PREFIX.core`. No other change.
   - **`modules/wellbeing`, `modules/attendance`**: each consumer passes its own prefix. No other change: their creates and updates already use the granted subjects.
   - **`adapters/vle`**:
     - `config.ts` gains `VLE_EVENT_STREAM`, default `VLE_EVENTS`, validated against `^[A-Za-z0-9_-]+$`. There is no fallback to `SRS_EVENTS` in any environment.
     - `VleEventConsumer` takes the stream name from its options instead of the `STREAM_NAME` constant, uses it in `streams.info`, `consumers.add`, `consumers.update` and `consumers.get`, and names it in the "stream not found" log line. It connects with `NATS_INBOX_PREFIX.vle`.
     - `vle_event_ledger` gains `stream_name text NULL` (migration `0003_event_ledger_stream_name.sql`, with its `_journal.json` entry). `writeLedger` records the stream name with `stream_seq`. `getLastStreamSeq(db, tenantId, streamName)` reads only rows for that stream. Rows from `SRS_EVENTS`, whose sequence numbers mean nothing in `VLE_EVENTS`, are ignored, so a first start on `VLE_EVENTS` delivers all, and `isAlreadyProcessed` absorbs the replay by event id.
     - `main.ts` and `test/helpers/test-app.ts` pass the configured stream.
   - **No service creates `VLE_EVENTS`.** If it is missing, the connector logs and does not start its consumer, as today.

9. **Not in this decision: per-tenant isolation on the broker.** Subjects carry no tenant, so `VLE_EVENTS` holds every tenant's VLE-bound events, and one VLE user serves every tenant's connector deployment. Each connector still drops other tenants' events in `dispatch`, as now. Closing this needs the tenant in the subject, a stream and user per connector tenant, and per-tenant provisioning. That is follow-up work with its own decision. The direction is to append the tenant id as the final subject token.

## Rationale

- **It is the only tested option that limits what the connector can read without changing how it reads.** Permissions on the stream name are reliable in every API form. Permissions on the filter are not, because the multi-filter create carries no filter in its subject.
- **Order is kept.** One source with subject transforms preserves `SRS_EVENTS` order across the six subjects, and the connector keeps one consumer. A request and its withdrawal for the same adjustment arrive in the order they were published (ADR-038's per-key order holds within the subset).
- **Durability is unchanged.** The sourced stream is fed by the server's own internal consumer, which catches up after an outage or a late creation. A capture stream over imported subjects would only see messages published while it existed, and its loss would be silent, because the publisher's acknowledgement comes from `SRS_EVENTS` and the adjustment dispatcher and delivery ledger do not republish acknowledged events.
- **Fewer moving parts.** One account, no exports or imports, one more stream declared by the Job that already exists, and code changes limited to a connection option, a stream name and one ledger column.
- **Least privilege and fail closed** (core principles §6). Each service can do only what its code does, measured. A compromised connector or module key exposes only its own data, and each key can be rotated alone.
- **It fixes a server that could not start.** Writing the full configuration and booting it in a test found two fatal errors that a hand-copied test configuration had hidden.
- **Pre-production.** The status is Alpha and the deployed broker could not have run, so there are no durable consumers or seeds to migrate. Breaking the secret layout is acceptable now and would be expensive later.

## Options considered

| Option | Verdict |
|---|---|
| Do nothing: one shared user, the connector trusted to filter | Rejected. ADR-040 1.8 requires the broker to enforce the audience, and any leaked seed reads every event |
| (a) Per-service users in one account; the VLE user may create only single-filter consumers on allowed filters, one consumer per subject | Rejected. It works only for single-filter creates, so the connector needs six consumers per tenant and six checkpoints, and loses order between subjects, including an adjustment request and its withdrawal. It also needs the core NATS and inbox limits of the chosen option anyway |
| (b) A separate `VLE` account whose stream sources `SRS_EVENTS` across accounts | Rejected. Cross-account sourcing needs `SRS` to export its JetStream consumer-create API and flow-control subjects to the `VLE` account. That widens what the second account can call, and the extra exports and imports buy nothing that stream-name permissions in one account do not |
| (b') A separate `VLE` account importing the allowed subjects, with a stream capturing them | Rejected. The capture is not durable: a message published while the `VLE` stream is missing, full or electing a leader is lost for the VLE without any signal, and none of the publishers republish |
| (c) One account, per-service allow-lists, and a same-account `VLE_EVENTS` sourced from `SRS_EVENTS` through subject transforms; the VLE user is limited to `VLE_EVENTS` | **Chosen** |
| Operator/JWT mode (`nsc`, resolver) instead of static nkeys in `nats.conf` | Deferred. It would allow per-tenant users without restarting NATS, which decision 9's follow-up may need. Static configuration is enough for one user per service |

## Consequences

- Six key pairs to provision instead of one, and an OpenBao path per service. The provisioning script and the production prerequisites say how.
- Adding a subject to `VLE_SUBSCRIBED_SUBJECTS` now also needs the same subject in `vle-events.json` and a Job rerun. The connector-audience test fails until both agree, so the subject cannot be forgotten. Until the Job reruns, the connector does not receive the new subject.
- A new connector gets the same shape: a `<TARGET>_EVENTS` stream sourced with its subjects, its own user limited to that stream, and its own inbox prefix.
- A new internal consumer, or a renamed durable, needs its user's grants changed. The integration test fails until they are.
- **The client version is part of the contract.** The grants name the subjects `nats@2.29.3` sends. Moving to the `@nats-io/*` v3 clients may change them (for example to the new-API create), and the integration test is what will say so.
- Development NATS stays unauthenticated, so development does not exercise the permissions. The integration test does.
- Each `vle-connector-<tenantId>` durable on `SRS_EVENTS` left over in an environment is no longer used. None can exist in a deployed environment, because the old configuration did not start. A development environment can delete it with `nats consumer rm SRS_EVENTS vle-connector-<tenantId>`.
- The existing JetStream lag alert covers the `VLE_EVENTS` consumers without change, because it groups by `stream_name` and `consumer_name`.
- ADR-040's status line notes "decision 1.8 decided by ADR-042".

## Guard

1. **Broker integration test, `apps/api/test/nats-permissions.int.test.ts`**, which replaces `nats-auth.int.test.ts` and keeps its four cases. It boots the production configuration, not a copy:
   - it reads `nats.conf` from the `srs-nats-config` ConfigMap in `infra/k8s/base/nats.yaml`, changing only `store_dir`, and starts the image named in the `srs-nats` StatefulSet (asserted to be `nats:2.10-alpine`);
   - it generates six nkey users and passes their public keys as the container environment, under the variable names the StatefulSet maps;
   - as the streams user, it declares `SRS_EVENTS` with `eventStreamConfig()` and `VLE_EVENTS` from `infra/k8s/base/nats/vle-events.json`.

   Then it asserts:
   - **core** (both `api` and `worker` seeds, `IntegrationBusPublisher`): connects, publishes an `internal` subject, all six VLE subjects and another target's subject (`srs.adjustment.distribution-requested.sams`, `srs.delivery.requested.f-sis-lib-01`); cannot create a consumer; cannot subscribe to `srs.>`;
   - **wellbeing and attendance**: create, update and consume their own durable with the subjects their code uses; cannot create a consumer with another name; cannot read `VLE_EVENTS`;
   - **vle**, with the real `natsConnectOptions(url, env, { inboxPrefix: NATS_INBOX_PREFIX.vle })`: creates `vle-connector-<tenant>` on `VLE_EVENTS` with `VLE_SUBSCRIBED_SUBJECTS` and receives exactly the six VLE subjects, in publish order, and nothing else; and is refused:
     - stream info, consumer create (single-filter, multi-filter and new-API), `STREAM.MSG.GET` and `DIRECT.GET` on `SRS_EVENTS`;
     - `STREAM.MSG.GET`, stream edit and consumer delete on `VLE_EVENTS`, and stream create;
     - `MSG.NEXT` on `wellbeing-context-consumer`;
     - subscriptions to `srs.>`, `>`, `_INBOX.>`, `_INBOX_core.>`, `_INBOX_wellbeing.>` and `$JS.ACK.>`;
     - a core publish to `srs.catalogue.module-updated`, shown by `SRS_EVENTS`'s message count not changing;
   - **streams**: can create and edit both streams; cannot read a message or create a consumer;
   - a connection without a seed, or with an unknown seed, is refused; `assertNatsCredentials` behaves as before.

   Permission failures surface in `nats.js` as `PERMISSIONS_VIOLATION`; for subscriptions they arrive on the subscription's iterator. The test asserts on that code. Every behaviour listed here was measured on 2026-11-30.
2. **Connector VLE test, `adapters/vle/test/nats-identity.int.test.ts`**: the real `VleEventConsumer` (`connect`, `start`), with the VLE seed against the same booted configuration, processes a `srs.delivery.requested.f-sis-vle-01` event published by a core user, records `stream_name = 'VLE_EVENTS'` in the ledger, and restarts from that checkpoint. The broker helper (read the ConfigMap, generate the keys, start the container, declare the streams) is shared by both tests from `@revelation-srs/service-client/testing`, with `testcontainers` as an optional peer dependency.
3. **Connector audience test** (`apps/api/test/architecture/connector-subscriptions.test.ts`, ADR-040 Guard 1) gains three checks:
   - the `subject_transforms` sources in `vle-events.json` equal `VLE_SUBSCRIBED_SUBJECTS` as a set, and each `dest` equals its `src`;
   - `vle-events.json` has `"subjects": []` and exactly one source, `SRS_EVENTS`;
   - every `natsConnectOptions` call in `apps`, `modules` and `adapters` passes an `inboxPrefix` from `NATS_INBOX_PREFIX`, and no two services share one except `srs-api` and `srs-worker`. The required argument makes this a compile error as well.
4. **`check:k8s`** (`scripts/check-k8s.mjs`) gains:
   - every user in the `srs-nats-config` `nats.conf` has `permissions`, and no `allow` list contains `>`, `$JS.API.>` or `_INBOX.>`;
   - `system_account` is not an account with `jetstream: enabled`;
   - every `$SRS_NATS_*_PUBLIC` variable in `nats.conf` is set in the `srs-nats` StatefulSet from a `srs-nats-nkey` key, and the reverse;
   - each Deployment that connects to NATS (`srs-api`, `srs-worker`, `srs-wellbeing`, `srs-attendance`, `srs-vle-adapter`) reads its seed from its own `kv/data/srs/nats/<service>` path; no two share one; no OpenBao policy grants `kv/data/srs/nats` or another service's path;
   - the `srs-nats-streams` Job mounts the `srs-nats-streams` ConfigMap and declares `VLE_EVENTS` from it, and the existing `SRS_EVENTS` checks still pass.
5. **Proposed catalogue pattern** "Give each service its own broker identity, and each connector a filtered stream", offered to the engineering patterns catalogue, not created here.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| Per-service NATS identities and the `VLE_EVENTS` sourced stream: the `nats.conf` and StatefulSet env, secrets and OpenBao paths, provisioning script, streams Job and compose service, inbox prefixes, VLE stream name and ledger `stream_name`, and Guards 1 to 4 (BL-605) | Improvement | Infrastructure | P2 | M |
| The deployed `nats.conf` does not start: `log_time` is not an option, and `system_account: SRS` has JetStream (fixed by the BL-605 configuration; Guard 1 boots the manifest) | Bug | Infrastructure | P1 | S |
| Production NATS runs three replicas with no `cluster` block, so they are three separate servers; `SRS_EVENTS` with three replicas cannot be placed and clients are split across servers | Bug | Infrastructure | P1 | M |
| Per-tenant isolation on the broker: tenant id as the final subject token, a sourced stream and a user per connector tenant, per-tenant provisioning (possibly operator/JWT mode); a decision first | Improvement | Infrastructure | P2 | L |
