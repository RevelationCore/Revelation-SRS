# ADR-039: Governed Cases and Wellbeing State Machines Stay Off Temporal; Every Stored Deadline Is Swept

**Status**: Accepted; decision 3 amended by [ADR-041](ADR-041-staff-hear-of-case-deadlines-through-a-role-scoped-deadlines-queue.md) (2026-11-30: staff are told through a role-scoped Deadlines queue on the deadline rows; adds `escalated_to_role_code`)
**Date**: 2026-11-29
**Follows**: [ADR-024](ADR-024-live-temporal-execution.md) (decision 5 left Stage 6b out of scope "unless a later ADR says otherwise"; this is that ADR, and it keeps 6b out); [ADR-016](ADR-016-authoritative-business-state-and-workflow-separation.md) (domain and case state are separate from workflow execution); [ADR-023](ADR-023-pgr-supervision-and-examination-authority.md) (PGR as governed cases on `business_case`); [ADR-027](ADR-027-shared-runtime-state-in-postgresql.md) (scheduled jobs run in the worker under one advisory lock each, with row claims); [ADR-037](ADR-037-effective-dated-changes-as-valid-time-split-versions.md) (`scheduled_effect`); [ADR-038](ADR-038-one-transactional-outbox-for-domain-events.md) (the event outbox)
**Backlog**: BL-090 (Stage 6b of the [Temporal integration plan](../architecture/temporal-integration-plan.md))
**Patterns**: P-11 (many pods and partial failure), P-20 (enforceable module boundaries), P-10 (transactional outbox), P-26 (every alert can fire), P-21 (evidence for status claims); proposes a new catalogue pattern, "every stored deadline has something that acts on it" (see Guard)

## Context

What the repository shows (read 2026-11-29):

- **Temporal runs one shape of process.** Since Stage 6a, every workflow-bridge caller (module registration change, module selection, legal identity change, admissions hand-off and the five regulatory submissions) can start on Temporal through one helper, `GovernedReview` (`apps/api/src/platform/platform-controls/governed-review.ts`). In each case Temporal waits for one review task, owns its deadline timer and the order in which saved commands are applied. The SRS database stays authoritative (ADR-024 decision 4).
- **The governed cases are not that shape.** `business_case` (`packages/db/src/schema/business-case.ts`) is the root of at least 14 services in `apps/api/src/platform`: PGR supervision, progress review, examination and completion; rights requests; identity resolution, merge and unmerge; status cases and leaver closure; non-registration; corrections; audit review; clearing; financial registration; award documents. Each step is a synchronous command that validates, writes the case version, its typed extension and any `case_decision` in one `withTenantContext` transaction, and returns. Nothing in them waits in process; a case sits in PostgreSQL between human actions, for days or months.
- **Wellbeing has its own engine and its own database boundary.** `modules/wellbeing/src/domain/status-rules.ts` declares six transition maps (disability, mental health, intervention plan, evidence, alert triage, EC claim). Routes refuse any other transition with 409 and return the allowed next statuses. The module has its own schema and database role, reaches core only through authenticated hand-offs (ADR-029), and has no dependency on `@temporalio/*` or `packages/workflow` (`modules/wellbeing/package.json`).
- **What the cases lack is not orchestration but deadlines that act.** A grep of the core and module schemas for deadline-like columns (`*deadline*`, `due_at`, `due_date`, `reminder_at`, `closes_at`, `review_date`) finds 15 columns. Only one has code that acts when it passes, `workflow_task.due_at` (`WorkflowEscalationService.sweepOverdueTasks`), and that sweep runs only when a route is called (BL-013 schedules it). Two more, `module_selection_window.closes_at` and `resubmission_closes_at`, are windows checked on each request, which is enough, because nothing has to happen when a window closes. The others are stored and shown, and nothing happens when they pass:
  - `individual_rights_request.statutory_deadline_date` and the FOI equivalent (statutory clocks; BL-288 computes the DSAR one);
  - `thesis_correction_requirement.deadline_date` and `thesis_submission.restriction_review_date` (PGR);
  - `status_case_condition.due_date`, `reassessment_plan.due_date` and `support_instalment.due_date`;
  - `reenrolment_period.reminder_at` and `closes_at` (BP-02-010 delegate review N1 and N2: no reminder is sent, and a period past `closes_at` is never prompted, so the UKVI row c clock runs unseen);
  - wellbeing `evidence_deadline`, mental health `review_date`, `retention_due_date` (the last is acted on only through an admin route), and attendance intervention `due_at`.
- **Principle §4 asks for deadlines to be enforced.** It requires that long-running processes have durable state, task assignment, enforced deadlines with escalation, retry and compensation, and an audited history. The governed cases meet every part of that except enforced deadlines.

The question for Stage 6b was whether to move these engines onto Temporal. Temporal would give them durable timers. It would also give them an execution history, replay and versioning that they do not need, because they hold no in-process state between steps.

## Decision

1. **Stage 6b is closed: it is not done.** Processes rooted on `business_case` and the wellbeing module's state machines do not run on Temporal. This covers PGR, rights requests (DSAR included), identity resolution and merge, status cases, non-registration, leaver closure, corrections and audit review in core, and every `modules/wellbeing` lifecycle. Their state, history and decisions stay in PostgreSQL as they are (ADR-016, ADR-023). The Temporal plan's coverage matrix records them as "governed case: not a Temporal family (ADR-039)", not as "out of scope".

2. **Composition: a case may use a review; it does not become a workflow.** When a step in a governed case needs a review task with a deadline, a second person and the Task Inbox, the case service starts it through `GovernedReview` with the case id as the initiating business object. That review then runs on Temporal or the legacy bridge exactly as the Stage 6a families do. The case stays the system of record and applies the review's outcome as an idempotent domain effect (ADR-024 decision 4). No case service imports `@temporalio/*` or the workflow client directly.

3. **Every stored deadline is registered and swept.** A new non-bitemporal table, `case_deadline`, in core, tenant-scoped with RLS:
   - columns: `id`, `tenant_id`, `business_case_id` (nullable), `subject_type`, `subject_id`, `process_id` (the BP reference), `deadline_type_code` (value set `case-deadline-type-code`, P-16), `due_at`, `warn_at` (nullable), `owner_role_code`, `owner_actor_id` (nullable), `status_code` (`open` | `met` | `missed` | `cancelled`), `warned_at`, `missed_at`, `closed_at`, `closed_by`;
   - each `case-deadline-type-code` member carries metadata:
     - `statutory` (boolean);
     - `escalateToRoleCode`;
     - `warnBeforeWorkingDays`, counted with the statutory calendar (`addWorkingDaysFor(..., 'statutory')`).
     Product defaults for `warnBeforeWorkingDays` are 5 for DSAR and FOI, 2 for UKVI reporting and 0 (no warning) otherwise. A re-registration period uses its own `reminder_at`. A tenant may change these values but may not set `statutory` to false on a seeded member;
   - a domain service writes, moves or closes its deadline **in the same transaction** as the case change that sets, extends (for example a DSAR extension or a stop-the-clock pause, BL-288) or meets it. A deadline is never inferred later from another table;
   - one worker job, `case-deadlines`, runs in the reconcile loop under its own `pg_try_advisory_lock` (ADR-027 item 4). It claims due rows with `FOR UPDATE SKIP LOCKED`, then:
     - at `warn_at`, sets `warned_at` and sends a notification to the owner (actor, otherwise role queue) with the due date;
     - at `due_at`, sets `status_code = 'missed'` and `missed_at`, notifies the owner and the owner role's escalation role (`case-deadline-type-code` member metadata `escalateToRoleCode`), and enqueues `srs.case.deadline-missed` (subject, process, deadline type, due date; no personal detail beyond ids) through the event outbox (ADR-038);
     - stamping is claim-then-act, so two workers or a rerun act once (P-11);
   - a missed deadline is a fact to act on, not a decision. The sweep changes no case status and no domain record. Any automatic consequence (for example closing a re-registration period at `closes_at`) is a separate, named effect that a later decision must authorise, and runs through `scheduled_effect` (ADR-037);
   - metrics, in ADR-035 form, with closed label sets: `srs_case_deadlines_open{process,deadline_type}` and `srs_case_deadlines_missed_total{process,deadline_type}`. Missing a statutory deadline (`deadline_type_code` members with metadata `statutory: true`: DSAR, FOI, UKVI reporting) raises the `StatutoryDeadlineMissed` alert to the compliance receiver.

4. **Wellbeing keeps its boundary.** The wellbeing module does not write `case_deadline` (P-20: no module writes core tables). When it builds a deadline that must act (the EC decision due date, BL-507; `evidence_deadline`; `review_date`; `retention_due_date`), it adds the same table, `wellbeing.case_deadline`, in its own schema, with the same columns and the same sweep. The sweep runs in the wellbeing service process under its own advisory lock and notifies through the wellbeing notifier. It does not adopt Temporal. Until each deadline is built, it stays on the Guard's display-only list with a backlog row.

5. **When a later ADR may bring a family onto Temporal.** All three conditions must hold:
   - the process must coordinate several external systems, one after another;
   - a failure partway must need compensating steps that no single database transaction, outbox or ledger (ADR-019) can express;
   - the process must hold execution state between steps that is not business state.
   A process that waits for people, or for dates, does not qualify.

## Rationale

- **Temporal solves the wrong problem here.** Its strengths are durable in-process waiting, ordered command application and replay of multi-step code. A governed case does one transaction per human action and has nothing to replay. Moving it would split one fact between the case tables and a Temporal history. ADR-016 rejected exactly that split, and ADR-024 decision 4 keeps the database authoritative even for the families that do run on Temporal.
- **Fewer moving parts.** The one missing capability, deadlines that act, is a table and a sweep. The worker and its reconcile loop already exist, as do advisory-lock scheduling (ADR-027), the outbox (ADR-038) and the notification service. Temporal would need a workflow per case for months-long timers, versioned workflow code for every case type, Worker Versioning in production (still not done, ADR-024 Consequences) and a migration of every open case. All of that would buy a timer.
- **Temporal stays behind its flag.** `workflow.temporal-execution` defaults to off (ADR-024 decision 5). If case processes depended on Temporal for their deadlines, a deployment that leaves the flag off would have no deadlines at all. The sweep works in every deployment.
- **One mechanism for every deadline.** A DSAR clock, a UKVI 10-working-day report, a thesis correction deadline and a re-registration close are the same thing: a date, an owner and what happens when it passes. One table gives one gauge, one alert and one guard. Per-domain sweeps would repeat the pattern 15 times.
- **The module boundary holds.** Wellbeing is separately deployable and holds special category data under its own role (ADR-029). Putting its cases on the core worker's Temporal task queue would join the two at runtime. The same table in its own schema keeps them apart.
- **Principle §4 is met, not set aside.** The governed case is the process engine for case-shaped processes. Its state is durable, its tasks have owners, its history is bitemporal and audited, its transitions are declared and enforced, and with this ADR its deadlines act. Failure handling is the transaction, followed by the outbox and ledger retries. §4 names a "workflow engine", not a product. This ADR adds one sentence to §4 to say so.

## Options considered

| Option | Verdict |
|---|---|
| Do nothing: leave 6b "out of scope" | Rejected. The plan stays open-ended, and the real gap (15 deadlines, of which only one is acted on, and that one only on demand) stays unowned |
| Move `business_case` processes and wellbeing onto Temporal, one workflow per case | Rejected. Splits authoritative state, needs versioned workflow code per case type and a migration of open cases, depends on a flag that is off by default, and crosses the wellbeing module boundary. It buys a timer |
| Model each case step as a workflow-bridge review, so every case is a `workflow_instance` | Rejected as a rule; kept as composition (item 2). Cases have steps that are not reviews (evidence received, contact attempts, panels), and reshaping 14 services into review chains adds work without changing an outcome |
| Temporal only for deadlines: a timer workflow per deadline that calls back into the case | Rejected. A distributed timer service for something a sweep does every 15 seconds, and still nothing when the flag is off |
| Per-domain sweeps, each service scanning its own date columns | Rejected. Repeats the same code and metrics 15 times, and a new deadline column is silently unswept (the defect found here) |
| A Kubernetes CronJob per deadline type | Rejected. ADR-027 already chose the in-worker advisory-lock scheduler over CronJobs |
| Governed cases stay off Temporal; one `case_deadline` table swept by the worker; wellbeing has the same table in its own schema | **Chosen** |

## Consequences

- **The Temporal plan's Stage 6 is complete.** 6a is done, and 6b is decided as not a Temporal family. The plan's status line and coverage matrix change accordingly (follow-up).
- **Deadlines need writing at the point of change.** Each service that sets a deadline gains one call, `caseDeadlines.set(tx, …)`, `move(tx, …)` or `close(tx, …, 'met' | 'cancelled')`. The rights-request clock (BL-288), the re-registration reminder and close prompt (BP-02-010 delegate review N1 and N2), the UKVI reporting tasks (BL-213), the PGR correction deadline, and the status-case condition and reassessment-plan due dates are the first users.
- **Owners hear about deadlines before they pass, and escalation hears when they do.** For statutory clocks, a missed deadline reaches the compliance receiver as an alert.
- **Nothing is decided automatically by a passed date.** That keeps D-9's rule that nothing changes status automatically, and ADR-016's separation. An institution that wants automatic period closure gets it as a named, authorised `scheduled_effect`, not as a side effect of the sweep.
- **`WorkflowEscalationService` stays.** It escalates `workflow_task` rows on the legacy backend. Temporal-run tasks keep their own timer. BL-013 schedules the escalation sweep in the same loop. The two do not overlap, because `workflow_task.due_at` is on the Guard's register as "swept by workflow escalation".
- **Wellbeing deadlines remain display-only until each is built.** They are listed, not hidden.
- **ADR-024 is not superseded.** Its decision 5 anticipated this ADR, and Stage 6a stands as built.

## Guard

1. **Architecture test** `apps/api/test/architecture/temporal-scope.test.ts`, in the form of the ADR-036 register test:
   - fails if any file under `modules/*/src` imports `@temporalio/*` or `@revelation-srs/workflow`, or a module `package.json` depends on them;
   - fails if any file under `apps/api/src` imports `@temporalio/*` or `@revelation-srs/workflow`, except `platform/platform-controls/` (the bridge, `GovernedReview`, the Temporal gateway, review activities and the reconciler) and `worker.ts`. This is true today: those are the only importers (read 2026-11-29).
2. **Deadline register test** `apps/api/test/architecture/deadline-register.test.ts`:
   - parses `packages/db/src/schema/*.ts` and `modules/*/src/db/schema/*.ts` for `timestamp(...)` and `date(...)` columns whose SQL name matches `deadline|due_at|due_date|due_by|reminder_at|closes_at|review_date|expires_at|expiry_date`;
   - each one must appear in `apps/api/test/architecture/deadline-register.ts` in one of three forms:
     - `swept`, naming the `case-deadline-type-code` member, `workflow-escalation` or the right-to-study scan;
     - `checked-on-request`, for a window that refuses late requests and needs no action when it closes (the module selection windows), naming the check;
     - `display-only`, with a reason and a backlog ID;
   - the `display-only` list may only shrink. On the day this lands it holds the columns not yet wired, each with its row.
3. **Integration test** `apps/api/test/case-deadlines.int.test.ts`, against testcontainers PostgreSQL, as the application role (P-01):
   - a deadline set in a rights-request transaction that rolls back leaves no `case_deadline` row;
   - a deadline at `warn_at` notifies once, and at `due_at` is marked `missed`, notifies the owner and the escalation role once, and enqueues one `srs.case.deadline-missed`;
   - two sweeps at once act once;
   - meeting the deadline in the case transaction stops the sweep acting;
   - the sweep changes no `business_case` row.
4. **ADR-035's catalogue test** lists the two new metrics, and the alert-rule check (`scripts/check-alert-rules.mjs`) passes for `StatutoryDeadlineMissed`.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| `case_deadline` table, `CaseDeadlineService` (`set`, `move`, `close` in the caller's transaction), the `case-deadline-type-code` value set, and the `case-deadlines` worker job (advisory lock, claim-then-act, notify, `srs.case.deadline-missed` through the event outbox) | Feature | Workflow | P1 | M |
| Deadline guards: `temporal-scope.test.ts`, `deadline-register.test.ts` with its register, and `case-deadlines.int.test.ts` | Test | Workflow | P1 | S |
| Wire the first deadlines: rights-request and FOI statutory deadlines, re-registration `reminder_at` and `closes_at`, PGR correction deadlines, status-case condition and reassessment-plan due dates | Feature | Workflow | P1 | M |
| Deadline metrics and the `StatutoryDeadlineMissed` alert, in the ADR-035 catalogue, with a receiver | Improvement | Infrastructure | P2 | S |
| `wellbeing.case_deadline` and its sweep in the wellbeing service, first for the EC decision due date and `evidence_deadline` | Feature | Wellbeing | P2 | M |
| Temporal plan: Stage 6 complete; coverage matrix rows for PGR, DSAR, identity resolution and wellbeing read "governed case: not a Temporal family (ADR-039)"; workflow-engine guide note | Docs | Documentation | P3 | S |
