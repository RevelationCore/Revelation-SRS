# ADR-043: Process Variation by Class, Product-Authored Variants, and Pinned Process Versions

**Status**: Accepted (product decision; the class of each process is a product default to be reviewed by the nominated-sme-reviewer; institutional choices are listed under "Institution must confirm")
**Date**: 2026-12-05
**Follows**: [ADR-015](ADR-015-workflow-feature-flags-and-environment-promotion.md) (workflow, flags and environments as platform controls); [ADR-016](ADR-016-authoritative-business-state-and-workflow-separation.md) (domain state separate from workflow state; "every workflow instance references tenant, definition/version"); [ADR-024](ADR-024-live-temporal-execution.md) (per-instance execution backend never changes); [ADR-039](ADR-039-governed-cases-stay-off-temporal-and-every-deadline-is-swept.md) (governed cases and wellbeing stay off Temporal; a case may compose a GovernedReview); [ADR-041](ADR-041-staff-hear-of-case-deadlines-through-a-role-scoped-deadlines-queue.md) (escalation role read at the time of the miss); principle §6 (separation of duties)
**Backlog**: BL-640. Feeds BL-636 to BL-639 and BL-641 to BL-646; follow-up rows are listed under Follow-up work.
**Amends**: nothing superseded. Adds one sentence to core-principles §14 (see Consequences).
**Decided by**: the solutions-architect agent under the product owner's delegation (an AI delegate decision, open to ratification).

## Context

What the repository shows (read 2026-12-05, working tree):

- **Three engines.** Reviews run through `GovernedReview` (`apps/api/src/platform/platform-controls/governed-review.ts`) on Temporal or the legacy bridge. Governed cases are rooted on `business_case` (`packages/db/src/schema/business-case.ts`). The wellbeing state machines are in `modules/wellbeing/src/domain/status-rules.ts`.
- **Reviews are already pinned.** Each caller resolves `workflow_definition.current_version_number` when it starts (for example `#getActiveChangeWorkflowVersionId` in `apps/api/src/platform/registration/service.ts`). After that, `workflow_instance.workflow_definition_version_id` and `execution_backend` never change.
- **Product reviews take their step role from code.** `GovernedReviewSpec.assigneeRoleCode` fixes it. `workflow_assignment_rule` exists, but GovernedReview does not consult it.
- **Governed cases have no version.** `business_case` has `process_id`, a business-process reference that several case types share (four use BP-08-004), and `status_code`. It has no process code, version or variant, and the transitions are in each service's code.
- **A hook could replace a whole transition matrix.** `TransitionValidator` (`apps/api/src/platform/workflow/transition-service.ts`) accepts `configuredTransitions`, which replaces the default matrix outright. No caller passes it today.
- **No instance records the flag values it started under.** `flagSnapshot` in the seeded `definition_json` lists only flag keys, but principle §14 requires the values.
- **Two flags can switch off a safeguard.**
  - `exam-board.external-examiner.required` lets a tenant ratify with no external examiner sign-off (`governance/board-service.ts`, around line 542). BL-265 already removed the equivalent quorum flag.
  - `cas.approverMustDiffer` relaxes separation of duties on CAS. SME-26 and BL-454 already require a recorded reason when it is off.
- **The generic Task Inbox doesn't enforce separation of duties.** `POST /workflow-tasks/:id/completion` checks only the assignee and role (`assertActorCanCompleteWorkflowTask` in `workflow-responsibility-service.ts`). The person who started the instance can decide it.
- **Defect: one tenant can disable product workflows for every tenant.**
  - Product workflow definitions are global rows (`tenant_id IS NULL`).
  - The `tenant_or_platform_visibility` policy on `workflow_definition` is `USING (tenant_id IS NULL OR …)` with no `WITH CHECK`, so a tenant context may UPDATE global rows.
  - `WorkflowDefinitionService.updateDefinition` selects and updates global rows from a tenant context.
  - `PATCH /workflow-definitions/:id` (`workflow:write`, which `tenant-administrator` holds) sets `status_code`.
  - So one tenant pressing Disable on `WorkflowDefsPage.tsx` disables the product definition for every tenant. Disabling doesn't skip the step: callers throw `NotFoundError` and the whole process stops.
- **Defect: tenant administrators can change global flag definitions.** `feature_flag` has no tenant column, and `PATCH /feature-flags/:id` (`feature-flag:write`, which includes `tenant-administrator`) can change `default_variant_key` and `status_code` for every tenant.

## Decision

### 1. Every process has a class, recorded in the process register

The register (BL-636) is a typed module in code (`packages/domain/src/processes/register.ts`), not tenant data. Each entry records:

- `processCode` (a stable key such as `rights.dsar`), `bpRefs` and `engine` (`review` | `case` | `wellbeing`);
- `class` (`statutory` | `governed` | `local`);
- `versions`, each with its states, transitions, decision commands and steps;
- product-authored `variants` for each version;
- `extensionPoints`;
- `settings`, each with its source key, the scopes it may be set at, and whether it is `pinned` or `live`;
- `eligibleRoles` for each step;
- `floors` (item 3), `deadlineTypes` and `jurisdictions`.

The three classes:

- **statutory:** the steps, clocks or content are set by law or a regulator, so the institution cannot lawfully design the flow.
- **governed:** the process decides or changes a student's academic or registration standing under the institution's own regulations, which the OIA and OfS (conditions B and E) review.
- **local:** operational working practice with no statutory content, where a badly designed flow can be put right without a decision about anyone's standing.

A process takes the strictest class of any step it contains. The exception is a step that triggers a separate registered process. For example, withdrawal (BP-02-009) is governed, but its UKVI report is the statutory process `ukvi.reporting`.

Only a product change (a PR with SME review) changes a class. A jurisdiction pack may raise a class for its nation, but never lower it.

**Initial classification** (the register's starting fixture; the nominated-sme-reviewer confirms it):

| Class | Processes |
|---|---|
| statutory | BP-01-005 CAS; BP-02-002 right to study; BP-02-004 fee-status assessment; BP-07-001 to BP-07-008 (HESA, student finance, UKVI sponsor reporting, OfS, SFC, Medr, DfE-NI, submission data quality); BP-08-003 DSAR; BP-08-004 restriction, rectification and erasure; FOI requests; BP-08-005 retention and disposal |
| governed | BP-01-003 and BP-01-004 offers and conditions; BP-02-006 to BP-02-009, BP-02-011 and BP-02-012 status cases, non-registration and leaver closure; BP-03-007 PGR supervision; BP-04-002 non-engagement (its UKVI leg is statutory); BP-04-003 PGR progress; BP-04-004 reasonable adjustments; BP-04-005 EC; BP-05-004 moderation; BP-05-005 module result; BP-05-006 misconduct; BP-05-007 to BP-05-011 boards, external examining, ratification, thesis and corrections; BP-06-001 to BP-06-004 and BP-06-006 progression, reassessment, award, documents and PGR completion; BP-08-001 identity resolution and merge; BP-08-002 data correction; BP-08-006 audit review; complaints and academic appeals |
| local | BP-01-001, BP-01-002, BP-01-006 and BP-01-007 admissions intake, assessment routing, Clearing handling and conversion; BP-02-001, BP-02-003, BP-02-005 and BP-02-010 registration preparation, academic registration, access activation and re-registration (the UKVI clock stays a statutory deadline); BP-03-001 to BP-03-006 curriculum and module selection, approval and registration; BP-04-001 engagement recording; BP-04-006 support distribution; BP-05-001 to BP-05-003 assessment set-up, entries and marks; BP-06-005 graduation attendance; every tenant-authored (`custom`) workflow definition |

### 2. What each class may vary

| Variation | statutory | governed | local |
|---|---|---|---|
| Parameters (internal targets, thresholds, templates, warning lead times) | Yes, within legal bounds; a statutory due date is never lengthened or switched off | Yes | Yes |
| Which role performs a step | Yes, but only among the register's `eligibleRoles` | Yes, but only among `eligibleRoles` | Any role holding the step's permission |
| Assignment by scope (faculty, programme, source system) | Yes | Yes | Yes |
| Add a review step | Yes, at declared `extensionPoints` only; it adds a step and the clock keeps running | Yes, at declared `extensionPoints` | Yes, anywhere (they author the flow) |
| Make a product step optional or required | No | Only steps the register marks `optional` | Yes |
| Remove a step or a decision gate | No | No | Yes |
| Select a product variant | Set by the jurisdiction pack only; the institution cannot override it | The institution chooses among the allowed variants; the pack sets the default; programme scope only where the register allows | n/a |
| Author states and transitions | No | No | Yes, through `custom` workflow definitions; a case state machine may only be restricted where the register marks a transition `removable` |
| Relax a separation-of-duties safeguard | Never (item 3) | Never | Never |

### 3. Safeguards no configuration can relax

Each process declares its safeguards in the register. The domain service enforces them, never a flag.

- **F1:** the person who proposed, recorded, prepared or started a decision does not decide it. This includes deciding any review through the generic Task Inbox.
- **F2:** nobody decides a case about themselves.
- **F3:** the deciding person is taken from the sign-in token, and each decision records a reason and the authority it was taken under.
- **F4:** every governed or statutory flow ends in a recorded decision. No configuration can reach an outcome without one.
- **F5:** statutory clocks are computed from the law (ADR-039 `statutory: true` members) and cannot be switched off or lengthened. Only stop-the-clock and extension paths the law provides may move them.
- **F6:** every stored deadline stays registered and swept (ADR-039).

The only way past a safeguard is an **exception policy** declared in the register:

- It names who may grant it.
- It needs a recorded reason and reference.
- It is shown on every affected case.
- Every case decided under it is listed for review afterwards.

Today the only exception policy is the CAS small-sponsor exception (SME-26, BL-454). `exam-board.external-examiner.required` becomes the second: an exception granted by the Academic Registrar for a particular board or programme, no longer a free switch. No other flag that affects a safeguard may exist. On the flag side, such flags are marked `non_bypassable = true`.

### 4. How a variant is expressed and authored

- **Product variants (statutory and governed processes).**
  - The product writes each variant in code, as a version of the transition map or a `GovernedReviewSpec`, and registers it under `variants`.
  - A multi-variant setup flag, `process.<processCode>.variant` (BL-644), selects it. The flag's variants must match the register's list.
  - The value is resolved through the BL-643 layers: product, nation pack, institution, then programme where allowed.
  - For statutory processes the flag accepts values only from the pack layer. An assignment at the institution layer is refused with 422.
  - For governed processes, a `tenant-administrator` proposes a change at the institution layer and a second person approves it. The approver holds the process owner's role: `registry-administrator`, or `dpo` for BP-08. The change is effective-dated and never applies to running instances (item 5).
- **Parameters and roles.**
  - Parameters stay where they are: settings, value-set metadata (`case-deadline-type-code`) and flags.
  - The role for each step of a product review comes from `workflow_assignment_rule` rows, validated against `eligibleRoles`. `GovernedReviewSpec.assigneeRoleCode` becomes the product default.
- **Added reviews at an extension point.**
  - The institution writes the review as a `custom` workflow definition version and attaches it to a declared `extensionPoint` with a tenant-scoped attachment row.
  - The owning service starts it through `GovernedReview`, with the case or instance id as the starting object (ADR-039 item 2).
  - It may add a gate, but cannot change the outcome options of the product step.
- **Local flows.** The institution writes its own `custom` workflow definitions in the builder, as today. By default one tenant administrator can publish, audited; setting `process.local.twoPersonPublish` (default `false`) requires a second person.
- **Switching a product step on or off** is possible only for a step the register declares `optional`. `PATCH /workflow-definitions/:id` refuses `status_code` on product definitions (`tenant_id IS NULL`).
- **A tenant context never writes product definitions.**
  - Switching a whole optional module workflow on or off for one tenant moves to a new tenant-scoped table, `workflow_definition_tenant_setting`.
  - Global `feature_flag` rows can be written only with `feature-flag:govern`; tenants change behaviour only through assignments.
- **The `configuredTransitions` replacement hook is removed.** `resolveTransitionMatrix` accepts only removals of transitions the register marks `removable`, and only for local processes.

### 5. Versioning and pinning of running instances

**Pinned when an instance starts, on every engine:**

- the process code, version and variant;
- the extension reviews attached at that moment;
- every register setting marked `pinned`: anything that changes what is decided, by which role, or which gates exist. Each is recorded with its value and the layer it came from, in a `configuration_snapshot`.

**Settings marked `live` apply to running instances:**

- notification and queue routing;
- warning lead times on deadlines not yet warned;
- the escalation role, read when a deadline is missed (ADR-041).

Who holds a role is always live, because it is identity, not process configuration.

**By engine:**

- **Reviews** (`workflow_instance`):
  - Version pinning stays as it is.
  - Add `process_code`, `process_variant_code` and `configuration_snapshot jsonb NOT NULL DEFAULT '{}'`.
  - Once any instance uses a `workflow_definition_version`, a trigger stops that row and its steps, transitions and gateways from being updated; a change means publishing a new version.
  - Temporal-run reviews keep `execution_contract_version`, and code changes use SDK patching.
  - BL-088 (Worker Versioning) must be done before any review workflow code changes while production executions are open.
- **Governed cases** (`business_case`):
  - Add `process_code text NOT NULL`, `process_version integer NOT NULL`, `process_variant_code text NOT NULL DEFAULT 'standard'` and `configuration_snapshot jsonb NOT NULL DEFAULT '{}'`.
  - Each case service declares its transition maps in the register as `Record<version, Record<variant, TransitionMatrix>>` and checks each step against the case's pinned version and variant.
  - Old versions stay in code while any open case uses them. The gauge `srs_process_instances_open{process,version}` shows when an old version can be deleted.
- **Wellbeing:** the same four columns on each wellbeing case table in the wellbeing schema (P-20, ADR-039 item 4), with versioned maps in `status-rules.ts`.

**Moving a running instance to a newer version.** By default this never happens: an instance finishes on the version it started on. There are two controlled ways to move one:

- **Adoption.** Someone with permission `process:adopt-version` moves one instance, or a filtered batch, to a newer version or variant.
  - Only where the register declares how states map from the old version to the new.
  - A reason is required. For statutory and governed processes a second person approves (F1).
  - It writes a new `business_case` version (or updates the instance, with old and new values in the audit trail) and enqueues `srs.process.version-adopted` (audience `internal`).
- **Mandatory adoption.** When the law changes, a product release marks a version change as `mandatory` with an effective date. On that date a named `scheduled_effect` (ADR-037) moves the open instances, as a system effect that cites the release, audited per instance.

Cancelling and restarting remains available, but only for local reviews.

**Rules are not process versions.** Assessment, progression and classification rules stay as effective-dated rule versions (principle §13). A case applies them as at the relevant valid time, not according to its pinned process version, so two mechanisms never decide which regulation applies.

### 6. Backfill (Alpha, no production tenants)

Existing `business_case`, wellbeing case and `workflow_instance` rows get:

- `process_code` from a map of case types;
- version `1`;
- variant `standard`;
- `configuration_snapshot = {"source":"backfill"}`.

The migration updates `_journal.json`.

## Rationale

- **Principles §4 and §14 want variation through definitions, flags and configuration, but §14 also forbids flags from bypassing "mandatory legal … controls".** Classes make both true: nobody can rewire a statutory flow, and local flows aren't frozen.
- **Governed processes need their own class.** The OIA Good Practice Framework expects decisions at the formal stage to be taken by someone not previously involved. The product can guarantee that, and fair, consistent handling, only if it owns the flow. Institutions do differ here (an EC panel or a single decider, for example), and product-written variants let them choose without losing those guarantees.
- **Statutory clocks are fixed by law, not policy.**
  - UK GDPR Art. 12(3) gives one month for a DSAR, extendable by two months, and Art. 12A (Data (Use and Access) Act 2025) allows stop-the-clock.
  - UKVI treats late or missing sponsor reports as a possible serious breach.
  - Hence F5, and variants for statutory processes chosen only by the pack.
- **Pinning extends what is already built.** ADR-016 requires every instance to reference its definition version; governed cases are the gap. ADR-024 already never changes an instance's backend. Pinning code, version, variant and settings applies the same rule on every engine, and gives §14 its "flag configuration the instance started under".
- **It reuses existing machinery rather than adding new.**
  - Variants use flags, with BL-643 layering, the evaluation log, the impact preview and the existing `flag_class_code` and `non_bypassable` columns.
  - Added reviews use `GovernedReview` and the builder.
  - Roles use `workflow_assignment_rule`.
  - Mandatory adoption uses `scheduled_effect`.
  - No generic engine is introduced.
- **Safeguards stay out of configuration.** Principle §6 puts separation of duties in the domain service, and BL-265 already moved the quorum check out of a flag. This decision applies the same rule to every safeguard.

## Options considered

| Option | Verdict |
|---|---|
| (a) Settings and roles only, everywhere | Rejected. It contradicts §4 and §14 and the existing builder for custom definitions, and local processes (module approval routes, admissions routing) genuinely differ |
| (b) Two classes: statutory processes by settings, everything else by flow | Rejected as proposed. It would let tenants rewire processes that affect a student's standing and that the OIA and OfS review, and the product could no longer guarantee F1 to F4 on them |
| (c) Fully configurable flows on a generic engine | Rejected. It contradicts ADR-016 and ADR-039, lets a tenant break statutory compliance, multiplies the combinations to test, and is months of work at Alpha |
| Variant selection in a new dedicated table | Rejected. It would duplicate the flags' layering, scoping, audit and preview, while a setup flag evaluated once and pinned gives the same result |
| Tenant-written code plugins for variants | Rejected. They would fork the core (§11, §15) and cannot be assured |
| Apply new versions to running instances automatically | Rejected. It changes the rules mid-case without a decision, which is unfair to the student and can't be audited |
| Never move a running instance | Rejected. A change in law must reach open cases, hence adoption and mandatory adoption |
| **Three classes; product variants selected by flag; added reviews only at declared points; safeguards in code; pinned instances moved only by controlled adoption** | **Chosen** |

## Consequences

- **The register is the source of truth for what can be configured.** Admin screens read classes, variants, extension points, pinned and live settings, and safeguards from it, not from hard-coded lists.
- **Schema changes:**
  - four columns on `business_case` and the wellbeing case tables;
  - three columns on `workflow_instance`;
  - new tenant tables `workflow_definition_tenant_setting` and `process_extension_attachment`;
  - a trigger making used definition versions immutable;
  - `WITH CHECK (tenant_id = current tenant)` on `workflow_definition` and its child tables' policies;
  - permission and RLS changes for global flags.
- **Removed:**
  - the tenant Disable button for product definitions;
  - the `configuredTransitions` replacement hook;
  - `exam-board.external-examiner.required` as a free flag (it becomes an exception policy).
- **Other ADRs:**
  - ADR-015 is refined, not superseded.
  - ADR-016's requirement that instances reference their version is now met for governed cases.
  - ADR-039 is unchanged.
  - ADR-041's escalation when a deadline is missed is a `live` setting.
  - ADR-024 gains a prerequisite: BL-088 before review workflow code changes in production.
- **Principle §14** gains: "How far a process may vary is set by its class in the process register (ADR-043); separation-of-duties floors and statutory clocks are never flags."
- **Effect on the backlog rows:**
  - **BL-636:** the register carries the fields in Decision 1 and the class fixture above.
  - **BL-637:** shows the class in plain English, the variant in force and its source layer, attached extension reviews, optional steps switched off, and which settings are pinned or live.
  - **BL-638:** shows each instance's process version, variant, configuration snapshot, and the adoption action and its history.
  - **BL-639:** shows the definition version and execution contract version for each execution.
  - **BL-641 and BL-643:** packs choose the variants for statutory processes (no institution override), may raise a class, and set defaults for governed processes. Each pinned value records the layer it came from.
  - **BL-642:** the profile selects the pack; changing it never changes running instances.
  - **BL-644:** variant selectors and exception policies are `setup` class; the existing `flag_class_code` default `release` maps to `rollout`; `non_bypassable` marks safeguards.
  - **BL-645:** hosts variant choices, with the two-person path.
  - **BL-646:** says for every flag whether running cases keep the old value.
  - **BL-647 to BL-649:** pack content includes variant choices. For example, the Scotland pack makes complaints statutory, because of the SPSO model complaints procedure.

## Guard

1. **`apps/api/test/architecture/process-register.test.ts`** (extends BL-636):
   - Every `business_case` creation site, `GovernedReviewSpec`, product workflow definition and wellbeing transition map is registered with a class, versions, variants, safeguards and settings.
   - The class assignments match a checked-in fixture, so any class change shows up in review.
   - Every `process.<code>.variant` flag's variants equal the register's.
2. **`apps/api/test/architecture/process-variation-limits.test.ts`:**
   - The builder refuses non-`custom` definitions (this already exists).
   - `resolveTransitionMatrix` refuses additions, refuses removals not marked `removable`, and refuses any configuration for statutory or governed processes.
   - No registered flag can turn off a safeguard except a declared exception policy.
   - Variant flags for statutory processes refuse institution-layer assignments.
3. **`apps/api/test/separation-of-duties-floors.int.test.ts`:** table-driven from the register. For each decision command, the proposer, recorder or starter is refused, and so is the subject of the case. This includes the generic `POST /workflow-tasks/:id/completion` by the person who started the instance.
4. **`apps/api/test/process-pinning.int.test.ts`:**
   - Start a case and a review, then change the variant flag, a pinned setting and the definition version. The running instance keeps its behaviour; a new instance gets the new behaviour. A `live` setting applies to both.
   - Adoption without a declared state mapping returns 409.
   - Adoption by the proposer is refused.
   - A successful adoption writes an audited version and one `srs.process.version-adopted`.
5. **`apps/api/test/workflow-definition-tenancy.int.test.ts`**, run as the app role:
   - A tenant context cannot update or insert `tenant_id IS NULL` rows in `workflow_definition`, versions, steps, transitions or gateways.
   - It cannot write an assignment rule for another tenant.
   - A tenant administrator cannot PATCH a global `feature_flag`.
   - Switching a workflow on or off for one tenant affects only that tenant.
   - A definition version in use cannot be updated.
6. **Temporal replay tests** in `packages/workflow` run each review workflow against histories recorded at every supported `execution_contract_version`.

## Follow-up work

Backlog rows in `docs/product/backlog.csv`:

- BL-653: stop tenants writing product workflow definitions and global flags (defect, P1)
- BL-654: the person who started a review cannot decide it in the Task Inbox (defect, P1)
- BL-655: pin process code, version, variant and configuration on governed cases (P1)
- BL-656: pin configuration on workflow instances; used definition versions immutable
- BL-657: pin process version and variant on wellbeing cases
- BL-658: product variant selection through setup-class `process.<code>.variant` flags
- BL-659: extension points for institution-added reviews
- BL-660: step roles for product reviews from assignment rules, within eligible roles
- BL-661: governed and mandatory adoption of new process versions
- BL-662: floors out of flags (external examiner exception policy; remove `configuredTransitions`)
- BL-663: the guard tests above (P1)

The register's floors also deliver BL-405 (the governed-steps table asked for by ADR-033).

## Institution must confirm

1. Which product variant it uses for each governed process where there is more than one (EC, misconduct, appeals panels). These become adoption-checklist items.
2. Which role approves setup changes to governed processes. The default is `registry-administrator`, or `dpo` for BP-08.
3. Whether a second person must approve publishing local custom definitions. The default is no.
4. Any CAS small-sponsor exception (existing checklist item A-78).
5. Any provision ratified without an external examiner, which needs the Academic Registrar's exception and a reason.
6. Its UK nation (BL-641).

## Amendment, 2026-12-16: hard-coded case and wellbeing transition maps (BL-592)

**Decided by**: the product owner, in person (not a delegate decision).

BL-592 asked whether the transition maps in `modules/wellbeing/src/domain/status-rules.ts` and the business-case services break principle 4. They do not, on these terms. Principle 4 forbids *privately* encoding *institution-specific* process order. Under this ADR, the product authors in code the transitions of statutory and governed processes. That code is not private once the process register lists it, and it is not institution-specific once versions and variants are written by the product and chosen by setup flag. The maps stay in code. They comply when BL-636 registers them and BL-655 and BL-657 pin their version and variant on each case. Until then, the breach is that the maps are unregistered and unversioned, not that they are written in code.

The initial class fixture in Decision 1 left out four wellbeing maps. They are classified as follows:

| Map | Class | Reason |
|---|---|---|
| `MENTAL_HEALTH_CASE_TRANSITIONS` | governed | Closing, discharging or holding a case changes the support and safeguarding a student receives, and involves special-category health data. A local redesign must not be able to skip assessment or discharge. |
| `INTERVENTION_PLAN_TRANSITIONS` | governed | A plan is the agreed record of the support a student is given. Completion and discontinuation stay final. |
| `ALERT_TRIAGE_TRANSITIONS` | local | Triage is working practice. Only the shortcuts out of `pending` (`pending → assigned`, `pending → resolved`, `pending → dismissed`) are marked `removable`, so an institution can require a review first. No other transition is removable, so an alert can always reach a final state, and `resolved` and `dismissed` stay final. |
| `EVIDENCE_TRANSITIONS` | invariant, whatever the class of the case it belongs to | `verified` and `rejected` are final, because an outcome relies on them. No variant changes this map. |

`DISABILITY_CASE_TRANSITIONS` and `EC_CLAIM_TRANSITIONS` are already governed under BP-04-004 and BP-04-005. The business-case transition maps take the class of their process in the existing fixture.

A dismissed alert records the actor and an audit entry, but no reason. BL-727 adds the reason.

## Sources

- [OIA Good Practice Framework: handling complaints and academic appeals](https://www.oiahe.org.uk/resources-and-publications/good-practice-framework/handling-complaints-and-academic-appeals/the-process/)
- [ICO: a guide to subject access](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/subject-access-requests/a-guide-to-subject-access/)
- [GOV.UK: Data (Use and Access) Act 2025, data protection and privacy changes](https://www.gov.uk/guidance/data-use-and-access-act-2025-data-protection-and-privacy-changes)
- [GOV.UK: Student sponsor guidance, sponsorship duties](https://gov.uk/government/publications/student-sponsor-guidance/sponsorship-duties-accessible)
