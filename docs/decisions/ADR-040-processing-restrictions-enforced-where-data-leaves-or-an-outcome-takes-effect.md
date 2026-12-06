# ADR-040: Processing Restrictions Are Enforced Where Data Leaves or an Outcome Takes Effect

**Status**: Accepted (the product defaults in "To be confirmed" are ratifiable by the DPO); decision 1.8 decided by [ADR-042](ADR-042-one-nats-identity-per-service-and-a-filtered-stream-for-each-connector.md)
**Date**: 2026-11-29
**Follows**: [ADR-019](ADR-019-per-target-exchange-ledger-and-reconciliation.md) (per-target exchange ledger; it already names restriction as a ledgered propagation); [ADR-021](ADR-021-governed-identity-rights-retention-and-audit.md) ("restrictions are enforceable processing markers consulted by APIs, workflows, extracts and integrations"); [ADR-038](ADR-038-one-transactional-outbox-for-domain-events.md) (one event outbox; per-target ledgers keep their own); [ADR-039](ADR-039-governed-cases-stay-off-temporal-and-every-deadline-is-swept.md) (`case_deadline`); [ADR-012](ADR-012-architectural-style.md) and [ADR-032](ADR-032-tenant-bound-service-identity-for-the-vle-connector.md) (the VLE connector is a separately deployed, replaceable adapter)
**Amends**: [ADR-031](ADR-031-governed-identity-merge-and-propagation.md) item 7, for the VLE connector only: it learns of a merge or unmerge from its per-target ledger flow, not from `srs.person.merged` and `srs.person.unmerged`. Wellbeing and attendance keep the events.
**Decides**: SME-33 ([sme-delegate-decisions-2026-11-28.md](sme-delegate-decisions-2026-11-28.md)), the architecture for its `processing-paused` and `no-automated-decision` effects
**Backlog**: BL-285
**Patterns**: P-10 (transactional outbox), P-03 (deny by default), P-11 (many pods and partial failure), P-20 (enforceable module boundaries), P-22 (separation of duties in the service), P-24 (tenant-bound service identity), P-29 (every deadline is acted on), P-16 (coded values from value sets); proposes a new catalogue pattern, "personal data leaves only through registered per-recipient channels" (see Guard)

## Context

What the repository shows (read 2026-11-29):

- **The guard and the first two exits are built.** `RestrictionGuard.blockingIn(tx, tenantId, personId, flowCode)` (`apps/api/src/platform/privacy/restriction-guard.ts`) returns the active `processing-paused` restriction that has no release for the flow, or null. Releases are rows in `processing_restriction_release` (migration `0002_regulatory_audit_and_restrictions.sql`, originally `0024_restriction_enforcement.sql`), with a ground from the value set `restriction-release-ground` (`consent`, `legal-claims`, `protect-another-person`, `important-public-interest`). They are withdrawn, never deleted. The releasable codes are the 15 delivery-ledger flows (`apps/api/src/platform/delivery/flows.ts`) and `communications`. Since this decision, adjustment instructions to the VLE (`F-SIS-VLE-02`) are held the same way (migration `0002_regulatory_audit_and_restrictions.sql`, originally `0025_adjustment_distribution_held.sql`, BL-598), and `F-SIS-VLE-02` is releasable.
  - The delivery ledger records a restricted person's hand-off as `held`, and sends it on when the restriction is lifted or the flow released (`DeliveryService.applyRestrictions`).
  - Email and template communications are refused or suppressed (commit 7283dd9).
- **The VLE connector takes person data from general domain events.** `VLE_SUBSCRIBED_SUBJECTS` (`adapters/vle/src/consumers/handlers.ts:37`) has 14 subjects:
  - three catalogue events, which carry no person data;
  - two per-target adjustment subjects suffixed `.vle`, from the `adjustment_distribution` ledger;
  - seven general person-bearing events: `srs.student.enrolled`, `srs.student.status-changed`, the three `srs.enrolment.module-registration*` events, `srs.assessment.module-result-ratified` (written to the VLE gradebook by `handleModuleResultRatified`), and `srs.person.merged`/`unmerged`.

  The attendance module subscribes to the same enrolment, registration and merge events (`modules/attendance/src/consumers/consumer.ts:37`), and wellbeing to its own list (`modules/wellbeing/src/consumers/consumer.ts:46`).
- **NATS does not limit what a connector can read.** `infra/k8s/base/nats.yaml` has one account, `SRS`, with one nkey user. Every service, the VLE connector included, uses that identity (BL-337), so any of them may create a consumer on any subject of `SRS_EVENTS`. The `.vle` suffix limits what the connector is sent by its own filter, not what it is allowed to read.
- **Envelopes carry a classification, not an audience.** `DomainEventEnvelope.dataClassification` (`packages/domain/src/events/envelope.ts`) is set per publish call. Nothing says which event types an external system may receive.
- **None of the regulatory services consult the guard.** `hesa-service.ts`, `slc-service.ts`, `ukvi-service.ts`, `ucas-service.ts`, `ucas-decision-outbox.ts`, `cas-case-service.ts`, `ofs-service.ts` and `regulatory-collection-service.ts` contain no reference to restrictions. (Nor did the adjustment distribution ledger when this was written; see above.) The shapes differ:
  - **Per-person exchanges:** UKVI sponsor decisions and attendance reports, CAS export to the Sponsor Management System, SLC attendance confirmations and change-of-circumstance notifications, and UCAS confirmations and decisions. Each line is about one person, though some go in a batch file.
  - **Whole-population returns:** `HesaService.generateStudentReturn` writes one `hesa_student_return_records` row per student in scope. Submission goes through a second-person `GovernedReview` (`decideReturnSubmission`) and `generateSubmissionFile`. Regulatory collections (`regulatory-collection-service.ts`) have the same shape.
  - **Aggregates:** `OfsService.generateB3Extract` and `generateParticipationReport` hold counts and rates per segment, with no person rows. The delivery extracts `F-SIS-EST-01` and `F-SIS-CM-01` are counts. `F-SIS-SETS-01` is a roster, one item per offering with many people in it, and `personId` is null on extract items, so `applyRestrictions` never holds a restricted person's line in it.
- **The rules engine looks up parameters; it does not decide.** `RulesEngine` (`apps/api/src/platform/rules-engine/engine.ts`) offers `getRule`, `getRuleOrDefault`, `getOptionalRule`, `resolveForEnrolment` and typed getters. It returns a pass mark, a penalty rate or a credit limit. The outcome is computed and written by 11 calling services. Some outcomes take effect with no person at all:
  - module selection confirmed automatically (`module-selection/service.ts:401`, `:426`, `decisionAuthorityCode: 'automatic'`, BP-03-004 A4);
  - late penalties applied to a mark (`assessment/mark-service.ts`, `#applyLatePenalty`);
  - SME-43: adjustments not affecting assessment are accepted unless declined within 5 working days.

  Others are computed and then decided by a person: module results (ratified by a board), progression and classification (board decided), awards (conferment authority), UKVI compliance alerts (raised for a person to act on), and attendance alerts (`modules/attendance`).
- **Law and guidance.**
  - ICO, *Right to restrict processing* (last updated 24 November 2026, read 2026-11-29). While restricted, data may be stored, and other processing needs consent or an Art. 18(2) ground. Automated systems need technical measures to stop further processing, and a flag on the record. Each recipient is told, unless that is impossible or involves disproportionate effort, and the individual is told who the recipients are if they ask. The individual is told before a restriction is lifted. The page does not say whether recipients must be told when it is lifted.
  - Data Protection Act 2018, Sch. 2 para 5(2) ([legislation.gov.uk](https://www.legislation.gov.uk/ukpga/2018/12/schedule/2/part/1), read 2026-11-29). Art. 18(1) and Art. 19 are "listed GDPR provisions". They do not apply where disclosure is "required by an enactment, a rule of law or an order of a court or tribunal, to the extent that the application of those provisions would prevent the controller from making the disclosure". That is the usual basis for continuing a statutory return. It is not in the release-ground value set.
- **Stage.** Alpha, pre-production, no live tenant. Changing the VLE connector's contract now is cheap.

## Decision

### 1. Event-driven connectors: person data reaches an external system only through its per-target ledger

1. **Two audiences for domain events.** A new `EVENT_AUDIENCE: Record<keyof typeof EVENT_TYPES, 'internal' | 'connector'>` in `packages/domain/src/events/audience.ts`. Because it is a `Record`, a new event type that is not classified fails to compile.
   - `connector`: the payload carries no person data (no person, student, enrolment, registration, application or HESA identifier and no personal attribute). Today these are the catalogue events.
   - `internal`: everything else. These go only to first-party SRS modules (wellbeing, attendance), which are part of the institution's own record.
   - As built (BL-596, 2026-11-29), a third value, `target`, marks the per-target ledger instructions (`srs.adjustment.distribution-requested`, `…withdrawal-requested`, `srs.delivery.requested`), so the guard can tell them from general events: a connector may subscribe to them only with its own target or flow as the final subject token (item 2).
2. **External connectors subscribe only to `connector` events and to their own per-target ledger subjects.** These are `srs.delivery.requested.<flow>` for a flow whose `targetSystem` is theirs, and `srs.adjustment.distribution-*.<target>`. A connector never receives an `internal` event.
3. **The VLE's person data becomes delivery-ledger flow `F-SIS-VLE-01`** (reference-model code), added to `DELIVERY_FLOWS` with `targetSystem: 'vle'`, `defaultMode: 'connected'`, `stateSync: true` and `producer: 'implemented'`. Two subject types:
   - `module_registration`: a snapshot per registration, with the person's VLE-facing reference, offering, registration status, enrolment status, and the ratified result once there is one. It is produced in the same transactions that today publish `srs.student.enrolled`, `status-changed`, the three registration events and `module-result-ratified`. A status change produces a snapshot for each of the person's open registrations.
   - `person`: an identity redirect, produced by merge and unmerge (this amends ADR-031 item 7 for the VLE only).

   The connector applies items idempotently and acknowledges each through the existing delivery acknowledgement route, which refuses a held item with 409. The seven person-bearing subjects are removed from `VLE_SUBSCRIBED_SUBJECTS`. `flows.ts`'s header comment, which says the VLE has a dedicated integration, changes accordingly.
4. **Restriction is decided once, in core, at dispatch.** The delivery ledger already holds items for a restricted person and sends them when the restriction is lifted or the flow released. The connector needs no knowledge of restrictions, and a replacement connector cannot forget to check.
5. **When a restriction is lifted or the flow is released**, held items go out as now. `stateSync` means a later snapshot for the same registration has already superseded an earlier one, so the VLE receives current state, not a replay of everything that happened in between. Nothing was dropped, so nothing needs replaying. The connector's existing `ReconciliationService.reconcileRoster` and the flow's roster snapshot repair any drift as usual.
6. **Internal modules keep receiving events, and learn of restrictions from one event.** Core enqueues `srs.privacy.restriction-changed` v1 through the event outbox (ADR-038) in the transaction that applies, lifts, releases or withdraws a release. Its audience is `internal`, its partition key is `personId` (so it is ordered with the person's other events), and its payload is `{ personId, restrictionId, restrictionTypeCode, state: 'applied' | 'lifted', releasedFlowCodes }`, with no reason. Wellbeing and attendance keep a `person_restriction` projection in their own schemas (P-20). They consult it at their registered automated-outcome sites (item 4). Keeping their projections current is storage, and is allowed.
7. **Until 1.3 lands, the VLE is not restriction-safe.** The outbound register (Guard 2) lists `F-SIS-VLE-01` as `not-yet-guarded`, naming its backlog row, and the readiness record says so.
8. **Defence in depth: the broker enforces the audience.** Each service gets its own NATS identity. The VLE connector may only create consumers whose filter subjects are `connector` events and its own suffixed subjects. The mechanism (per-user JetStream API permissions, or a connector account importing only allowed subjects) is chosen after testing against the deployed NATS version. It is not the primary control. *Decided by ADR-042 (2026-11-30): one NATS user per service with allow-lists, and the connector reads only `VLE_EVENTS`, a stream sourced from `SRS_EVENTS` with its allowed subjects.*

### 2. Statutory returns and regulator exchanges: held per person, blocked per return, aggregates pass

Every regulator exchange gets a releasable flow code, using the reference-model codes: `F-SIS-HESA-01`, `F-SIS-UKVI-01` (CAS export, sponsor reports and attendance submissions), `F-SIS-SLC-01`, `F-SIS-UCAS-01`, and `F-SIS-REGCOL-01` for `regulatory-collection-service` collections. They are added to the guard's releasable list (`OTHER_OUTBOUND_FLOWS`, renamed `RELEASABLE_FLOWS`). A new ground is added to `restriction-release-ground`: `required-by-enactment`, labelled "Disclosure required by an enactment, rule of law or court order (DPA 2018 Sch. 2 para 5(2))". Only the DPO records a release, as now. What "blocked by default" means depends on the kind of exchange:

1. **Per-person exchanges (UKVI, CAS, SLC, UCAS): the person's line is held, and everyone else's goes.**
   - The line is still created and stored, with `held_by_restriction_id` set (the same column and semantics as `delivery_item`). It is left out of the file or call.
   - The batch result and the regulatory officer's worklist show "held: processing restricted" against the person, with no detail of the restriction.
   - When a line is held, a `case_deadline` (ADR-039) is set for the DPO, type `restriction-statutory-release`, `statutory: true`. Its due date is the exchange's own statutory due date, for example the UKVI 10-working-day reporting window, or the next batch date where there is none. Holding a line never stops the statutory clock. The DPO sees exactly what is waiting and by when.
   - On release or lift, the held line goes in the next file or call. For state-sync exchanges (SLC status, UCAS status) it is regenerated from current state, not resent as stored.
2. **Whole-population returns (HESA student return, regulatory collections): the return is prepared, but not submitted until every restricted person in it is released.**
   - Generation and internal validation run as now, because nothing leaves the SRS. Each record for a person blocked on `F-SIS-HESA-01` (or `F-SIS-REGCOL-01`) is flagged `restriction_held`.
   - `requestReturnSubmission`, `decideReturnSubmission` (approval) and `generateSubmissionFile` refuse with 409 `restriction-held` while any record in the return is flagged and still unreleased. The response gives the count. The return's person-level view, which the regulatory officer can already see, lists the people. A DPO `case_deadline` is set as in 2.1, due at the collection's submission deadline.
   - The person is never omitted, and their record is never altered to get round the block. An incomplete statutory return is a false return, and it would need an amendment later inside the amendment window.
   - On release or lift the flags clear, and an amendment return (`generateAmendment`) follows the normal route.
3. **Aggregate outputs are not a flow of the person's data, and are not held, if they meet two conditions.** They must contain no row, identifier or free text about a person. They must also apply the tenant's minimum cell size: a count, or a rate's denominator, below `privacy.aggregate.minimumCellSize` (default 5, in the one configuration schema, P-06) is suppressed. This covers the OfS B3 and participation extracts, `F-SIS-EST-01` and `F-SIS-CM-01`. An aggregate that does not yet suppress small cells is `not-yet-guarded` in the register until it does.
4. **Multi-person extracts that are not statutory leave the restricted person out.** A roster extract (`F-SIS-SETS-01`) omits a blocked person's line and records the count omitted on the item. The next extract after lift or release includes them. This is the opposite of 2.2, because a survey roster has no completeness duty.

### 3. Art. 19 recipient notices: derived from the ledgers, carried by the delivery ledger

1. **Who is a recipient is read from the ledgers, not kept separately.** `RecipientQuery.forPerson(tx, tenantId, personId)` in `apps/api/src/platform/privacy/recipients.ts` returns each `(targetSystem, flowCode)` that has been sent the person's data:
   - delivery items for the person that were published (connected) or delivered (manual, file);
   - `adjustment_distribution` rows for the person that were published;
   - regulatory per-person lines and whole-population records in a submitted return;
   - after 1.3, the VLE through `F-SIS-VLE-01`.

   Items that were held throughout, or superseded before they were sent, do not count. The same query answers the student's Art. 19 request to be told the recipients, shown on the rights case and included in its response.
2. **A notice is a delivery-ledger item on the flow the data went by.**
   - It is created in the transaction that applies the restriction, one per recipient. Its `subject_type` is `processing-restriction-notice`, its `subject_id` is the restriction id, and its idempotency key is `restriction:<id>:applied`.
   - Its payload is `{ notice: 'restriction-applied' | 'restriction-lifted', personRef, restrictionId, effectiveAt }`: the target's own reference for the person, and no reason or request detail.
   - For a delivery flow it uses that flow's configured mode (connected: an event to the connector; manual or file: the target owner's task or file).
   - For flows outside `DELIVERY_FLOWS` (adjustment targets `F-SIS-VLE-02`, `F-SIS-AM-02` and `F-SIS-EXAMS-01`, and the regulator flows), it is a `manual` item for the data protection team, who tell the recipient and record that they did. These codes are registered in `flows.ts` as `NOTICE_ONLY_FLOWS`, with `producer: 'notice-only'`.
3. **Notices are never held.** They are processing for the rights case itself, which SME-33 always allows. `DeliveryService` exempts the `processing-restriction-notice` subject type from the guard.
4. **"Impossible or disproportionate effort" is a decision, not a gap.** The DPO may close a notice as an ADR-019 accepted exception with a coded reason (new value set `restriction-notice-exception-reason`: `recipient-no-longer-exists`, `disproportionate-effort`, `recipient-is-regulator-statutory`) and a source reference (BL-489: no typed free text). Open notices are listed on the restriction.
5. **When the restriction is lifted**, a `restriction-lifted` notice goes to every recipient that was sent `restriction-applied`. This is the product default: the ICO is silent on it, but a recipient that paused needs to know it may resume. It is configurable as `privacy.restriction.notifyRecipientsOnLift` (default `true`). The existing check that the student was told first (`liftRestriction`, `subjectInformedAt`) is unchanged.
6. **A notice is evidence once acknowledged.** A connected or manual acknowledgement records that the recipient was told. A notice that has not been acknowledged by `alertAfterHours` is overdue in the usual way.

### 4. Automated outcomes: one gate, called by each service where the outcome takes effect

1. **Not in the rules engine.** The engine returns parameters, and is also called for display and to validate a student's own request. It cannot tell whether a value leads to an outcome. Some automatic outcomes do not use it at all (SME-43 deemed acceptance is a timer). So the check sits where the outcome is written. There is one implementation, `AutomatedOutcomeGate` in `apps/api/src/platform/privacy/automated-outcome-gate.ts`:
   ```ts
   gate.decide(tx, { tenantId, personId, siteCode, proposed, subject })
     // → { kind: 'apply' } | { kind: 'refer', reviewId } | { kind: 'hold', heldOutcomeId }
   ```
   Each service calls it in the transaction that would apply the outcome, and applies the outcome only on `apply`. Wellbeing and attendance use the same rules over their projection (1.6), through a copy in their own packages (P-20).
2. **What counts as "taking effect without a person".** All three must hold:
   - the outcome changes the person's record, status, entitlement or obligation, or sends something about them to a third party;
   - it is determined by a rule, a calculation, a timer or a default;
   - no person with authority decides it before it takes effect. A person who could reverse it later does not count.

   Calculations that a person then decides (module results before ratification, progression and classification before the board, award before conferment) do not count. Nor do alerts and tasks that only ask a person to act (UKVI compliance alerts, attendance alerts, ADR-039 missed deadlines), or the consequence of a change a person already decided (ADR-037 `scheduled_effect`; IAM account end after an approved leaver closure; adjustment withdrawal when an enrolment ends, `adjustment-withdrawal-service.ts:212`, because the enrolment end is itself decided by a status case or conferral, ADR-034). The first sites that do count are module selection auto-confirmation, late penalty application, and SME-43 deemed acceptance.
3. **`no-automated-decision` refers the outcome to a person.**
   - The gate starts a `GovernedReview` (ADR-039 item 2). The subject is the outcome's business object, the assignee role is the site's `decisionRoleCode` from the register (for example `registry-administrator` for module selection, `module-tutor` for a late penalty, `adjustment-approver` for a deemed acceptance; existing roles in `packages/domain/src/permissions.ts`), and the context is the proposed outcome and its rule trace.
   - The reviewer applies it, varies it or rejects it. The decision is recorded with the reviewer's authority, not `automatic`.
   - Nothing is applied while the review is open.
4. **`processing-paused` holds both outcomes and calculations.** A "rule run" (SME-33) covers both, so registered calculation sites (board-pack results, progression and classification calculations) call the gate too.
   - **Outcomes:** a held outcome is stored in `restriction_held_outcome`: site, subject, proposed outcome, restriction id, created at.
   - **Calculations:** a held calculation is shown to its person as "held: processing restricted", with no figure.
   - **Releases:** the DPO can release one site family, using flow codes `rules:selection`, `rules:assessment`, `rules:progression`, `rules:award`, `rules:adjustments`, `rules:engagement` and `rules:regulatory`, which are added to `RELEASABLE_FLOWS`.
   - **On lift or release:** held outcomes are **not** applied automatically, because they may be stale. Each becomes a review as in 4.3 ("this would have happened while processing was restricted"). Held calculations rerun at their next natural run (the next pack or calculation).
5. **Site registration.** Every site that writes an automatic outcome is in `apps/api/src/platform/privacy/automated-outcome-register.ts` as one of:
   - `gated`: names `siteCode`, `family`, `kind` (`outcome` or `calculation`) and `decisionRoleCode`;
   - `not-a-decision`: gives the reason against 4.2, for example `'applies the programme default rule set to all students'` for the rule-set binding at `module-selection/service.ts:1390`.

6. **The sites, as built (BL-603, BL-615, BL-625, 2026-12-01).** The register in `automated-outcome-register.ts` is the full list; these are the decisions made placing them.
   - **Module results are calculations.** A module result recalculated when a mark is entered or corrected (`assessment.module-result`) is held like the board pack: the mark is recorded, no result is calculated, and the next board pack generated after the lift or a `rules:assessment` release recalculates every registration in its scope whose current marks are newer than its result, before the pack's snapshot.
   - **A board ratifies only what was put before it.** A candidate held in the ratified pack has nothing ratified or locked (results, marks, progression decision, reassessment plans, VLE snapshot). Their results stay open for the next board that considers them with figures.
   - **Engagement.** The attendance module's one automated outcome is the `at-risk` engagement outcome a matched policy records in core (`engagement.at-risk`). Under `processing-paused` the evaluation, a rule run, is refused with 409 `calculation-held`. Under `no-automated-decision` the alert is raised (it asks a person to act) but `at-risk` is not recorded: opening an intervention on the alert is the person deciding it, and records it; a triage of no action records nothing. The module checks its own projection (1.6), so the register's guard requires `outcomeRestriction` there instead of `gate.decide`.
   - **Regulatory.** An SLC tuition-fee-loan confirmation arranging the year's financial registration by the tenant's `slcCountsAsArranged` rule (`registration.slc-tuition-loan`) is gated, decided by a `finance-administrator`. UKVI compliance alerts and the right-to-study recheck mark on a visa change are `not-a-decision`: they ask a person to act.
   - **Adjustments.** No automated adjustment outcome exists until SME-43 deemed acceptance is built (BL-241), so `rules:adjustments` stays not-yet-guarded against BL-241.
   - **Wellbeing.** The module sets no outcome by rule; its early-warning alert from a UKVI alert asks a practitioner to triage. Closing cases past their retention date is a retention action, not a rule-run outcome; 4.7 decides what a restriction does to it.

7. **Retention closure and disposal of a restricted person's wellbeing case (BL-626, SME-53, 2026-12-01).** Decided by the AI SME delegate (role: data protection officer and records manager) on 2026-12-01, under the product owner's delegation. Ratifiable by: data protection officer. Work may proceed before ratification.
   - **Closure is held by `processing-paused`.** `POST /api/v1/admin/retention/apply` (`modules/wellbeing/src/routes/admin-retention.ts`) does not close a due case whose person has an applied `processing-paused` restriction in the module's `person_restriction` projection. Closing a case alters the record and is the step before disposal. Under Art. 18(2), restricted data may only be stored unless a ground applies. Art. 18(1)(b) and (c) restrictions are asked for precisely to stop the record going.
   - **No release applies.** The `rules:<family>` releases are for rule runs (4.4), and closure is not one, so the check ignores `releasedFlowCodes`. A DPO who judges that closure should go ahead lifts the restriction, telling the person first (Art. 18(3)). The module has no manual closure of a `wellbeing_case` today, so there is no other route.
   - **Other kinds do not hold closure.** `no-automated-decision` concerns decisions about the person (Art. 22), and closure has no legal or similarly significant effect on them: it ends no entitlement and destroys nothing. `no-marketing` is irrelevant to it.
   - **The check reads the projection, set-based, in the apply transaction.** It does not call `outcomeRestriction`: retention is not an `OutcomeFamily`, and no `rules:retention` release is added. It does not use a record hold: `record_hold` belongs to core's `retention_assignment`, which wellbeing cases do not have (P-20), and a hold copied on each apply and lift would be a second state that could disagree. A restriction the projection has not yet received is an acceptable gap for closure, because closure destroys nothing; disposal (below) does not rely on the projection.
   - **What the run reports.** The response is `{ closedCases, heldCases }`. `heldCases` counts the due cases left open for this reason, on every run while they are held. No person or case ids are returned.
   - **After a lift.** A held case closes at the next run after the projection records the lift, with no review. Its retention date was set by a person holding `wellbeing-retention:write`, and the person was told before the lift (Art. 18(3)). This differs from a held outcome (4.4), which may be stale.
   - **Disposal is stricter.** No wellbeing disposal exists yet (BL-242, BL-486). When it is built it is held by any unlifted restriction of any kind, an active record hold or an open rights request, as core anonymisation is (`retention-service.ts`, BL-284). It checks core's own records when the plan is executed, not only the projection, because disposal cannot be undone. It goes through the two-person plan.
   - **Register.** The apply route is listed in `automated-outcome-register.ts` as `not-a-decision`: "a retention action on a date a person set; held under processing-paused by the module's projection (ADR-040 4.7)".

## Rationale

- **Decide once, at the exit, in core.** The delivery ledger already holds and releases correctly. Routing connector-bound person data through it means one check, one place for the DPO to release, and one held state that lifting clears. A connector, which ADR-012 and ADR-032 make replaceable and possibly third-party, has nothing to get right.
- **Nothing is dropped, so nothing needs replaying.** Withholding or dropping events would leave the VLE missing state it could never ask for again. A held state-sync item is replaced by current state, which is exactly what the target needs after a lift.
- **Internal processing that is storage continues.** Wellbeing and attendance projections are the institution's own record. Holding their events would break the outbox's per-partition order (ADR-038) and stop storage, which SME-33 allows. Their rule runs are what must stop, and the gate stops them.
- **Statutory duties stay possible, and are not presumed.** SME-33 rejected allowing statutory flows by default. Holding per person keeps everyone else's exchange on time. Blocking a whole-population return, rather than omitting the person, avoids a knowingly false return. The DPA 2018 Sch. 2 para 5(2) ground lets the DPO record the true legal basis, and the deadline makes sure the DPO acts in time.
- **Notices from the ledgers are accurate by construction.** The ledgers already know who was sent what. A separate recipient register would drift from them. Carrying notices on the same ledger gives them modes, acknowledgement, overdue alerts and accepted exceptions at no extra cost (ADR-019).
- **A gate at the point of effect is the only place that knows.** Only the service knows whether a value is about to take effect. One shared gate keeps the rule identical everywhere, and the register test finds sites that do not call it.
- **Fewer moving parts.** No new infrastructure. The work is one event type, one gate, one query, two registers, and items on the existing ledger, outbox, deadline sweep and `GovernedReview`.

## Options considered

### Question 1: event-driven connectors

| Option | Verdict |
|---|---|
| Do nothing; rely on the delivery ledger only | Rejected. The VLE takes seven person-bearing domain events with no check |
| Withhold publication of a restricted person's events at the outbox | Rejected. It stops storage in wellbeing and attendance, breaks per-partition order, and loses state the VLE cannot recover without a replay mechanism that does not exist |
| Mark the envelope (`restricted: true`) and require connectors to drop | Rejected. It trusts every connector, including replaceable third-party ones, to implement Art. 18. The mark is fixed when the event is enqueued, so a restriction applied before consumption is missed. Dropped events need a reconcile on lift. And any connector can still read every subject today |
| Publish a restriction event that connectors keep locally | Rejected for connectors, kept for first-party modules (1.6). For a connector it is the same trust problem, with Art. 18 logic copied into every connector |
| Person data to connectors only through per-target ledgers; general events internal; restriction event for modules; NATS limits as defence in depth | **Chosen** |

### Question 2: statutory returns and regulator exchanges

| Option | Verdict |
|---|---|
| Statutory flows allowed by default | Rejected by SME-33: the DPO must judge the ground |
| Omit the restricted person from every return | Rejected for statutory returns, because the return is false and needs an amendment later. Kept for non-statutory rosters (2.4) |
| Block every regulator exchange for the whole tenant while anyone is restricted | Rejected. One restriction would stop everyone's UKVI and SLC reporting |
| Hold per person; block whole-population submission until released, with a statutory DPO deadline; anonymous suppressed aggregates pass | **Chosen** |

### Question 3: Art. 19 notices

| Option | Verdict |
|---|---|
| A manual checklist on the rights case | Rejected. It relies on staff knowing every system the person's data went to |
| A separate recipient register table | Rejected. It duplicates what the ledgers already record, and drifts from them |
| A new `restriction_notice` ledger with its own relay | Rejected. ADR-038 item 2 allows no new per-feature outbox |
| Recipients derived from the ledgers; notices as delivery-ledger items on the same flow; accepted exceptions coded | **Chosen** |

### Question 4: automated outcomes

| Option | Verdict |
|---|---|
| Enforce in `RulesEngine` | Rejected. It returns parameters and cannot tell display from effect. Outcomes not driven by rules would escape |
| Each service implements its own check | Rejected. The rule would diverge, with no way to find a missing site |
| One gate called at the point of effect, with a register and a guard test | **Chosen** |

## Consequences

- **The VLE connector's contract changes.** It consumes `srs.delivery.requested.f-sis-vle-01` and acknowledges items, instead of seven domain events. This is a breaking change, made before production. The connector's handlers keep their VLE-side logic, and only their input changes.
- **Producers gain one ledger write.** The services that publish enrolment, registration and ratified-result events also create `F-SIS-VLE-01` items in the same transaction. That is at most one item per open registration on a status change. Registration volumes already go through `F-SIS-TTB-01` the same way.
- **A restriction now visibly delays statutory work.** The regulatory officer sees held lines and blocked returns, and the DPO gets a statutory deadline. That is intended: the DPO decides, in time.
- **A restricted student's results and progression are held in board packs until release or lift.** That follows from SME-33's "no rule run uses it". A DPO who judges the board's processing necessary releases `rules:assessment` or `rules:progression` with a ground.
- **Recipients learn of restrictions.** Data protection staff get manual notice tasks for regulators and manual targets.
- **Two registers to keep:** outbound mechanisms and automated-outcome sites. The tests fail when a new one appears unclassified.
- **No change to ADR-019 or ADR-038.** This ADR uses them as written. ADR-031 item 7 is amended for the VLE connector only.

## Guard

1. **Connector audience test** `apps/api/test/architecture/connector-subscriptions.test.ts`:
   - every exported `*_SUBSCRIBED_SUBJECTS` in `adapters/*/src` contains only `connector` event types, or per-target subjects whose suffix is that adapter's own target;
   - every `connector` event type's JSON schema in `schemas/events/` has no property in the person-identifier list (`personId`, `studentId`, `enrolmentId`, `moduleRegistrationId`, `applicationId`, `hesaId`, `srsPersonId`, `survivorPersonId`, `mergedPersonId`), at any depth;
   - `EVENT_AUDIENCE` is a `Record`, so an unclassified type does not compile.
2. **Outbound register test** `apps/api/test/architecture/restriction-register.test.ts`, in the form of the ADR-036 and ADR-039 register tests. `apps/api/src/platform/privacy/outbound-register.ts` lists every outbound mechanism:
   - each `DELIVERY_FLOWS` code, each `NOTICE_ONLY_FLOWS` code, `communications`, and each `rules:*` family;
   - each with status `guarded` (naming its integration test) or `not-yet-guarded` (with a backlog ID);
   - `RELEASABLE_FLOWS` must equal the register's codes;
   - every file in `apps/api/src/platform` that calls `recordExchange` with `directionCode: 'outbound'`, creates an `adjustment_distribution` row, or sends through `EmailService` or `CommunicationService` must map to a register entry;
   - the `not-yet-guarded` list may only shrink.
3. **Automated-outcome register test**, in the same file:
   - every occurrence of `decisionAuthorityCode: 'automatic'`, `actorType: 'system'` or an `actorId` beginning `'system` in `apps/api/src/platform/**` and `modules/*/src/**` must be in a file listed in `automated-outcome-register.ts`;
   - each `gated` entry's file must call `gate.decide`.
4. **Integration tests**, against testcontainers PostgreSQL, as the application role (P-01):
   - `restriction-connectors.int.test.ts`: a restricted person's status change creates a held `F-SIS-VLE-01` item and no publish; a lift sends one current snapshot; the VLE consumer test applies it and acknowledges.
   - `restriction-regulatory.int.test.ts`: an SLC batch leaves out and holds the restricted line and sets the DPO deadline; a HESA submission request returns 409 `restriction-held` until a `required-by-enactment` release; an OfS aggregate with a suppressed small cell is not held.
   - `restriction-notices.int.test.ts`: applying a restriction creates notices only for recipients that were sent data; notices are not held; a lift creates lifted notices; an accepted exception needs a coded reason.
   - `automated-outcome-gate.int.test.ts`: under `no-automated-decision`, a fully valid module selection opens a review and is not confirmed; under `processing-paused`, the outcome is held, and the lift opens a review rather than applying it.
5. **Proposed catalogue pattern.** "Personal data leaves only through registered per-recipient channels." This entry is offered to the engineering patterns catalogue, not created here.

## To be confirmed

These are product defaults. Each is configurable or reversible, and the DPO ratifies them, as for SME-33.

- `privacy.restriction.notifyRecipientsOnLift`, default `true`.
- `privacy.aggregate.minimumCellSize`, default 5, and the rule that suppressed anonymous aggregates are not held.
- The new ground `required-by-enactment`, and which regulator flows the institution treats as required by an enactment. That is the DPO's judgement for each restriction, recorded on the release.
- The notice exception reasons.

## Follow-up work

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| VLE person data through delivery flow `F-SIS-VLE-01`: producers in the enrolment, registration, result-ratification and merge transactions; connector consumes and acknowledges delivery items; person-bearing subjects removed from `VLE_SUBSCRIBED_SUBJECTS` | Feature | Integrations | P1 | L |
| `EVENT_AUDIENCE` classification and the connector audience test | Test | Integrations | P1 | S |
| `srs.privacy.restriction-changed` through the event outbox, and `person_restriction` projections in wellbeing and attendance | Feature | Identity & rights | P1 | M |
| Restriction holds on adjustment distribution (`F-SIS-VLE-02`, `F-SIS-AM-02`, `F-SIS-EXAMS-01`) | Feature | Adjustments & EC | P1 | M |
| Per-person regulator exchanges hold a restricted person's line (UKVI, CAS, SLC, UCAS), with a statutory DPO deadline; regulator flow codes and the `required-by-enactment` ground | Feature | Regulatory | P1 | L |
| Whole-population returns (HESA, regulatory collections) refuse submission with 409 `restriction-held` until every restricted person is released | Feature | Regulatory | P1 | M |
| Roster extracts omit restricted people; aggregate outputs apply `privacy.aggregate.minimumCellSize` | Feature | Integrations | P1 | M |
| Art. 19 recipient notices: `RecipientQuery`, notice items on apply and lift, `NOTICE_ONLY_FLOWS`, coded accepted exceptions, recipients on the rights case | Feature | Identity & rights | P1 | M |
| `AutomatedOutcomeGate`, its register, referral through `GovernedReview`, `restriction_held_outcome` and reviews on lift; first sites and calculation holds | Feature | Identity & rights | P1 | L |
| Restriction register guards: the outbound and automated-outcome register tests and the four integration tests | Test | Identity & rights | P1 | M |
| Per-service NATS identities, with the connector limited to its allowed subjects (mechanism chosen after testing) | Improvement | Infrastructure | P2 | M |
| Docs: domain-events catalogue audience column, delivery flows header, BP-08 restriction pages, ADR-031 note, current capabilities | Docs | Documentation | P3 | S |
