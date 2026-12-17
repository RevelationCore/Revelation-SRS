# ADR-041: Staff Hear of Case Deadlines Through a Role-Scoped Deadlines Queue on the Deadline Rows

**Status**: Accepted (the seeded escalation role for `restriction-statutory-release` is a product default, ratifiable by the DPO; decided 2026-12-16 by SME-76 as `regulatory-officer`, see "To be confirmed")
**Date**: 2026-11-30
**Follows**: [ADR-039](ADR-039-governed-cases-stay-off-temporal-and-every-deadline-is-swept.md) (`case_deadline` and the `case-deadlines` sweep); [ADR-038](ADR-038-one-transactional-outbox-for-domain-events.md) (the event outbox); [ADR-040](ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) decision 2.1 (the first deadline: `restriction-statutory-release` for the DPO); [ADR-027](ADR-027-shared-runtime-state-in-postgresql.md) (worker jobs under an advisory lock with row claims); [ADR-035](ADR-035-service-metrics-and-alerts-that-can-fire.md) (metrics and alerts)
**Amends**: ADR-039 decision 3. "Sends a notification to the owner" and "notifies the owner and the escalation role" are met by the deadline row's own state, listed in a role-scoped Deadlines queue, not by a separate notification. Adds one column, `escalated_to_role_code`. Allows `close` on a `missed` row.
**Backlog**: BL-581
**Patterns**: P-29 (every deadline is acted on), P-11 (many pods and partial failure: claim-then-act), P-10 (transactional outbox), P-30 (registered per-recipient channels: the event is `internal`), P-03 (deny by default), P-07 (contract on every route), P-12 (paginate every list), P-13 (index by design), P-16 (coded values from value sets), P-18 (domain identity is not the IdP subject; see Consequences)

## Context

ADR-039 decision 3 says the `case-deadlines` sweep, at `warn_at`, "sends a notification to the owner (actor, otherwise role queue)", and at `due_at` "notifies the owner and the owner role's escalation role". BL-581 cannot be built until "notify" means something that exists for staff. What the repository shows (read 2026-11-30):

- **The notification table is for people with an SRS person record.** `NotificationService.deliver` (`apps/api/src/platform/notifications/notification-service.ts`) writes a `notification` row keyed by `person_id` and pushes it to SSE connections registered for that person. The route (`apps/api/src/routes/notifications.ts`) reads `request.user.srsPersonId`, so only students receive notifications. Staff are a Keycloak `sub` with roles (`request.user.roles`, the `ROLES` list in `packages/domain/src/permissions.ts`). There is no staff notification table and nothing addressed to a role.
- **Staff work reaches people as role-scoped queues over the record that needs action.**
  - The Task Inbox: `GET /workflow-tasks` (`apps/api/src/routes/platform-controls.ts`) lists `workflow_task` rows where `assignee_actor_id = sub` or `assignee_role_code` is one of the caller's roles, unless the caller has `workflow:read` (`workflow-runtime-service.ts` `listTasks`).
  - The adjustment and delivery manual task queues flag overdue items. `AdjustmentTaskNoticeService` (`apps/api/src/platform/adjustments/task-notices.ts`) sends at most one digest a day to an optional team mailbox configured per target. The digest holds counts and a link and no student detail, because "the queue is where the detail is access-controlled".
  - UKVI compliance alerts are rows that the regulatory screens list.
- **A `workflow_task` is a review, not a reminder.** It needs a `workflow_instance` and a `workflow_definition_version`. Its outcome options are completed through `POST /workflow-tasks/:id/completion`, and `WorkflowEscalationService` escalates it on its own `due_at`. A case deadline is met by the case action, on the case's own page (ADR-039: `close(tx, …, 'met')` in the case transaction). Nothing would complete a reminder task. `dpo`, the first owner role (ADR-040 decision 2.1), does not hold `workflow-task:complete`.
- **Staff email addresses are not held per role.** `EmailService` and `CommunicationService` can send to an address, but the only staff addresses configured are the per-target `notifyEmail` mailboxes.
- **The worker's reconcile loop** (`apps/api/src/worker.ts`) already runs idempotent scans every 15 seconds: right-to-study expiry, adjustment withdrawals and overdue digests. The `case-deadlines` job joins it (ADR-039).

## Decision

1. **The deadline row is the notification.** The sweep writes no `notification` row, no `workflow_task` and no email. Staff are told through a Deadlines queue in the admin app. It lists `case_deadline` rows for the caller's roles, in their warned and missed state, and a count in the navigation shows how many need attention. Statutory misses also reach the compliance receiver through the `StatutoryDeadlineMissed` alert (ADR-039, BL-584). Every miss is published as `srs.case.deadline-missed` through the event outbox.

2. **What the sweep writes.** It runs in each reconcile run, under its own `pg_try_advisory_lock` (ADR-027), for each tenant inside `withTenantContext`. Each step selects up to 500 rows with `FOR UPDATE SKIP LOCKED`, then updates them with the state guard repeated in the `WHERE`. Each step is one transaction per tenant (P-11: claim, then act; never check, act, then mark).
   - **Warn.** Rows where `status_code = 'open' AND warned_at IS NULL AND warn_at <= now() AND due_at > now()`: set `warned_at = now()`. Nothing else is written. A row whose `due_at` has already passed is not warned. The miss step takes it.
   - **Miss.** Rows where `status_code = 'open' AND due_at <= now()`:
     - set `status_code = 'missed'`, `missed_at = now()`, and `escalated_to_role_code` from the `case-deadline-type-code` member's `escalateToRoleCode` metadata, read at the time of the miss (null if the member names none);
     - in the same transaction, for each claimed row, `EventOutbox.enqueue(tx, …)` one `srs.case.deadline-missed`:
       - payload: `deadlineId`, `processId`, `deadlineTypeCode`, `statutory`, `subjectType`, `subjectId`, `businessCaseId`, `dueAt`, `missedAt`, `ownerRoleCode`, `escalatedToRoleCode`;
       - ordering key: `subjectId`;
       - audience `internal` in `packages/domain/src/events/audience.ts`, because `subjectId` may be a person id (P-30);
     - increment `srs_case_deadlines_missed_total{process,deadline_type}` after the commit.
   - The sweep changes no `business_case` row and no domain record (ADR-039).

3. **Schema change to ADR-039's table.**
   - Add `escalated_to_role_code text NULL` to `case_deadline`. It records which role was told, even if the value-set metadata changes later, and it keeps the queue query to one table.
   - `CaseDeadlineService.set` and `move` refuse, with 422, an `owner_role_code` that is not in `ROLES`.
   - The value-set seed check refuses an `escalateToRoleCode` that is not in `ROLES`.
   - Partial indexes (P-13):
     - `(tenant_id, warn_at) WHERE status_code = 'open' AND warned_at IS NULL`;
     - `(tenant_id, due_at) WHERE status_code = 'open'`;
     - `(tenant_id, owner_role_code, due_at) WHERE status_code IN ('open', 'missed')`;
     - `(tenant_id, escalated_to_role_code, due_at) WHERE status_code = 'missed'`.
   - **`close` on a missed deadline.** `close(tx, id, 'met' | 'cancelled')` is allowed on an `open` or a `missed` row:
     - it sets `status_code`, `closed_at` and `closed_by`;
     - `missed_at` stays as the record of the miss;
     - a late `met` therefore shows as `met` with a `missed_at`, and the missed counter is not decremented.
     `move` on a `missed` row (for example a DSAR extension granted after the date) reopens it: `status_code = 'open'`, with `warned_at`, `missed_at` and `escalated_to_role_code` cleared. The earlier miss stays in the audit trail and the event already published. `move` writes an audit entry, as every `CaseDeadlineService` write does.

4. **Who sees which row.** A row is in the caller's queue when it is not closed (`status_code IN ('open', 'missed')`) and one of these holds:
   - `owner_actor_id = request.user.sub`;
   - `owner_actor_id IS NULL` and `owner_role_code` is one of `request.user.roles`;
   - `status_code = 'missed'` and `escalated_to_role_code` is one of `request.user.roles`.

   A row is **needing attention** when `status_code = 'missed'`, or when `status_code = 'open' AND warned_at IS NOT NULL`. With `scope=team`, the caller also sees rows in their owner roles that are assigned to a named actor, so colleagues can cover an absence. With `scope=all`, the caller sees every row in the tenant, and needs `case-deadline:read:all`.

5. **API.** New routes in `apps/api/src/routes/case-deadlines.ts`, with TypeBox contracts and the one error format (P-07, P-08):

   | Route | Permission | Returns |
   |---|---|---|
   | `GET /api/v1/case-deadlines?scope=mine\|team\|all&attention=true&statusCode=&processId=&deadlineTypeCode=&limit=&cursor=` | `case-deadline:read` (`scope=all` also needs `case-deadline:read:all`, otherwise 403) | 200, paginated with the project's list convention (P-12), ordered by `due_at` ascending. Each item has `id`, `processId`, `deadlineTypeCode` and its label, `statutory`, `subjectType`, `subjectId`, `businessCaseId`, `dueAt`, `warnAt`, `statusCode`, `warnedAt`, `missedAt`, `ownerRoleCode`, `ownerActorId`, `escalatedToRoleCode`, `needsAttention`. No names or other personal detail: the subject's page, behind its own permission, holds that |
   | `GET /api/v1/case-deadlines/attention-count` | `case-deadline:read` | 200 `{ count, missed }` for `scope=mine` and `attention=true` |

   - The routes are read-only. A deadline is met, moved or cancelled only by the domain service that owns it, in the case transaction (ADR-039).
   - New permissions in `PERMISSION_ROLES`:
     - `case-deadline:read`: every staff role except `external-examiner` and the service identities. The query in item 4 does the scoping, so the permission only admits staff to the screen;
     - `case-deadline:read:all`: `tenant-administrator`, `registry-administrator` and `dpo`. This mirrors `workflow:read`, with `dpo` added because the DPO owns the statutory restriction deadlines across processes.

6. **Admin surface.**
   - A `DeadlinesPage` at `/deadlines` behind `RequirePermission(['case-deadline:read'])`, with three tabs:
     - **Needs attention** (the default): missed first, then warned, each ordered by due date;
     - **All open**: everything open in the caller's queue;
     - **Team**: `scope=team`.
     A `case-deadline:read:all` holder also gets an **All** tab.
   - Each row shows the process, the deadline type label and a `Statutory` badge, the due date in the tenant's time zone, the status (`Due soon`, `Missed`, `Open`), the owner role, and the escalated role when escalated. It links to the subject through a `subjectType` to admin-route map in one file, `apps/admin/src/lib/deadline-links.ts`. An unmapped type shows the id without a link.
   - A `Deadlines` item in `Layout.tsx`, shown with `case-deadline:read`. Its count comes from `attention-count` and is fetched when the layout loads and every 60 seconds. The count is styled as missed when `missed > 0`. All text comes from the localisation framework (principle §19).

7. **Defaults and configuration.** The owner role comes from the domain service when it sets the row. The escalation role comes from the value-set member's metadata, which a tenant may change (ADR-039). For `restriction-statutory-release` (BL-599), the seeded owner is `dpo` and the seeded `escalateToRoleCode` is `regulatory-officer` (SME-76; migration 0007, BL-728, changed it from `tenant-administrator` wherever a tenant had not already chosen another role). The seeds for the BL-583 types are set with those types.

8. **Deferred**, each with a backlog row:
   - **Push channels for staff.**
     - A daily digest to an optional per-role team mailbox, on the model of `AdjustmentTaskNoticeService`: counts and a link, no personal detail, through `CommunicationService`, so the tenant's email channel flag applies.
     - An SSE push to the admin app.
     Neither is needed for the first users. The queue, the count and the statutory alert cover them.
   - **Acknowledging a deadline**: "I have this", with `acknowledged_by` and `acknowledged_at`, so an escalation role can see that someone is handling it.
   - **A `srs.case.deadline-warned` event.** No consumer needs it.
   - **Wellbeing.** `wellbeing.case_deadline` (ADR-039 decision 4, BL-585) adopts the same model: its rows are its queue, listed in the wellbeing admin screens. ADR-039's "notifies through the wellbeing notifier" is read in that light.

## Rationale

- **The row already holds everything a notification would.** It has the owner, due date, warned and missed state and the escalated role. A separate notification row would copy it and could disagree with it. Read state that is addressed to a role has no clear meaning: if one DPO reads it, has the other? The deadline's own status does: the deadline stays in the queue until the case meets it.
- **It is the pattern staff work already follows.** The Task Inbox, the manual adjustment and delivery queues and UKVI alerts are all role-scoped lists over the record that needs action. Detail is access-controlled where it is shown, and any push carries only counts and a link. One more queue of the same shape is no new concept.
- **Fewer moving parts.** It needs one column, two read routes, one page and one navigation count, with no new table, no new channel and no change to the notification or workflow subsystems. It fits in one sitting with the rest of BL-581.
- **A task would be the wrong record.** A deadline is met by the case action, not by completing a task. Reminder tasks would need a workflow definition, a completion path that means nothing, and cleanup when the case meets the deadline. They would compete with `WorkflowEscalationService`, and they would show the DPO a task the DPO cannot complete.
- **Statutory misses still reach someone who is not looking.** The alert goes to the compliance receiver (BL-584). The pull-only gap remains for warnings and for misses of non-statutory deadlines. It is listed as deferred, not hidden.
- **Minimum necessary data.** The queue carries ids and codes. Names stay behind the subject's own permission. The event is `internal`, so no connector receives it (P-30).

## Options considered

| Option | Verdict |
|---|---|
| (a) A new core `staff_notification` table addressed to an actor `sub` or a role code, listed in the admin app, with SSE later | Rejected for now. It copies the deadline's state into a second record that can disagree with it, needs role-level read semantics that nothing defines, and adds a table, service and screen that the deadline queue already provides. It may return if a second, non-deadline source of staff notifications appears, as a superseding ADR |
| (b) The `case_deadline` rows are the role queue: a Deadlines list for the caller's roles, a navigation count, `srs.case.deadline-missed` through the outbox, and the statutory alert | **Chosen** |
| (c) A Task Inbox `workflow_task` for the owner role at warn, and for the escalation role at miss | Rejected. It needs a synthetic `workflow_instance` per deadline, and completing the task means nothing because the case meets the deadline. It competes with `WorkflowEscalationService` on `due_at`, and `dpo` cannot complete workflow tasks. It reshapes deadlines into reviews, which ADR-039 rejected as a rule |
| (d) Email the owner and escalation roles | Rejected now and deferred as a digest. No addresses are held per role, and per-item email would carry personal detail to mailboxes outside the access control |
| Reuse `notification` with a staff person id | Rejected. Staff have no SRS person record, and adding one only to receive notifications would confuse domain identity with the login (P-18) |

## Consequences

- **BL-581 can be built.** The sweep writes `warned_at` at the warning time. At the miss it writes `status_code`, `missed_at`, `escalated_to_role_code` and one outbox event. The API and page in items 5 and 6 are part of BL-581.
- **Warnings are pull-only until the digest is built.** An owner who never opens the admin app is not told before the date. For statutory types, the alert covers the miss. Institutions should know this before relying on warnings (see "To be confirmed").
- **`owner_actor_id` is a Keycloak `sub`**, the same as `workflow_task.assignee_actor_id`. That is consistent with the Task Inbox, and it departs knowingly from P-18's preference for a domain identity for staff. Staff have no domain identity record yet. If they gain one, both columns move together.
- **A missed deadline can be closed late or moved**, and its `missed_at` and published event remain. So the missed count and the alert count each miss once, and a late completion is recorded.
- **ADR-039's status line** notes "decision 3 amended by ADR-041".

## To be confirmed

- **The escalation role for `restriction-statutory-release`** (`tenant-administrator` by default). The DPO, or the institution's senior information risk owner, should confirm or change it through the tenant's value-set metadata. It goes to the sme-decision-maker delegate with the other ADR-040 defaults.
- **Pull-only warnings.** Whether an institution needs a pushed warning (the deferred digest) before go-live is an adoption-checklist item for each institution's DPO and registry lead.

> Decided 2026-12-16 ([SME-76](sme-delegate-decisions-2026-12-16.md#sme-76-who-is-told-when-a-restricted-persons-held-regulator-line-misses-its-statutory-date), BL-612), by the AI SME delegate under the product owner's delegation; ratifiable by the DPO or senior information risk owner. The seeded escalation role for `restriction-statutory-release` becomes `regulatory-officer` (it owns the regulator relationship and already reads the Deadlines queue; `tenant-administrator` cannot act on a held line). Item 7 was updated when the seed migration landed (BL-728, migration 0007). Pull-only warnings stay the product default; each institution's DPO records whether that is acceptable in adoption checklist A-107. Until BL-584 ships, a miss is not pushed either.

## Guard

1. **`apps/api/test/case-deadlines.int.test.ts`** (ADR-039 Guard 3), against testcontainers PostgreSQL as the application role (P-01). It adds these cases:
   - after a warn run and a miss run, the sweep has inserted no `notification` row and no `workflow_task` row;
   - a warned row is listed for an owner-role caller under `attention=true`, and not for a caller holding only an unrelated role;
   - a missed row is listed for a caller holding only `escalated_to_role_code`, and `attention-count` returns `missed = 1`;
   - a row assigned to a named actor is not in another owner-role member's `scope=mine`, and is in their `scope=team`;
   - `scope=all` without `case-deadline:read:all` returns 403;
   - `close(…, 'met')` on a missed row keeps `missed_at` and drops the row from the queue;
   - two concurrent miss runs enqueue exactly one `srs.case.deadline-missed`.
2. **The event audience map** (`packages/domain/src/events/audience.ts`) must classify `CASE_DEADLINE_MISSED` as `internal`, or the build fails. The ADR-040 audience test fails if a connector subscribes to it.
3. **Permission test.** A new `apps/api/test/architecture/case-deadline-permissions.test.ts`, in the form of `adjustment-permissions.test.ts`, pins `case-deadline:read` and `case-deadline:read:all` with the roles in item 5.
4. **Admin E2E.** One Playwright test in the admin suite: a seeded warned deadline shows on `/deadlines` with the `Due soon` status, and the navigation count is 1.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| BL-581 scope grows: `escalated_to_role_code`, the four partial indexes, close and move on missed rows, `GET /case-deadlines` and `/attention-count`, two permissions, `DeadlinesPage` and the navigation count (this ADR, items 2 to 6) | Feature | Workflow | P1 | M (was M; stays M if the page is a plain table) |
| Daily case-deadline digest to an optional per-role team mailbox: counts and a link, through `CommunicationService` | Feature | Workflow | P2 | S |
| Acknowledge a case deadline ("I have this"): `acknowledged_by` and `acknowledged_at`, shown to the escalation role | Improvement | Workflow | P3 | S |
| SSE push of the deadline attention count to the admin app, through the PostgreSQL fan-out (ADR-027) | Improvement | Workflow | P3 | S |
| Confirm the `restriction-statutory-release` escalation role (default `tenant-administrator`) and whether pushed warnings are needed before go-live | Decision | Compliance | P2 | S |
