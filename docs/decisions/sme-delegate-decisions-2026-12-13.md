# SME Delegate Decisions, 2026-12-13

> Status: Decided (2026-12-13); open to ratification
> Date: 2026-12-13
> Context: SME-73: BL-707, found in BL-252 and named in [ADR-028](ADR-028-exceptional-circumstances-decision-authority.md) item 9 (amended 2026-12-13): how a student is told that the wellbeing service did not uphold an exceptional-circumstances claim. The notice content rule, the review route and the channels are already decided ([SME-72](sme-delegate-decisions-2026-12-11.md#sme-72-decision-notices-to-students-and-the-review-route-they-name)) and are not revisited.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Context (SME-74): BL-208, from the 2026-11-21 pre-review of BP-02-001 to 005 (F3): which student self-service routes a `pre-registration` student may use (Phase 3 D-19 "limited").
> Context (SME-75): BL-200, from the 2026-11-21 pre-review of BP-01-001 to 007 (F11): restricting conviction, safeguarding and fitness-to-practise answers in admissions.
> Numbering: SME-73 to SME-75, continuing [SME-72](sme-delegate-decisions-2026-12-11.md).

Roles taken: UK HE academic registrar, with the data protection officer and the complaints and appeals lead (SME-73); UK HE academic registrar, with the disability services lead and the data protection officer (SME-74); data protection officer, with the head of admissions (SME-75).

Work may proceed before ratification. No new checklist items: the EC review route a not-upheld notice names is A-24, already amended by SME-72.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation`, working tree, 2026-12-13: `modules/wellbeing/src/routes/ec-claims.ts` (`POST /api/v1/ec-claims/:claimId/determine`: `studentReason` required only when `isBoardVisible`; a `not_upheld` determination returns 204 and calls nothing); `modules/wellbeing/src/db/schema/srs-ec-handoff.ts` (outbox only for upheld and partially upheld); `modules/wellbeing/src/srs/srs-ec-client.ts` (`callCoreAsService`, the only outbound path besides `srs-adjustment-client.ts`); no notification, email or portal capability anywhere in `modules/wellbeing/src`; no student role holds an `ec-claim:*` permission (ADR-028 item 2), so the student cannot see a wellbeing claim | The gap; option B1 |
| Code (core) | Same tree: `apps/api/src/platform/decision-notices/decision-notice-service.ts` (`notify()` takes a title and body, adds the EC review route, support and ombudsman paragraphs, sends portal and email, writes one `student_decision_notice` row; subject is any `subjectEntityType` and uuid); `apps/api/src/platform/circumstances/ec-outcome-notice.ts` (no-action title "has not been upheld", fixed line "Your marks and deadlines are unchanged"); `apps/api/src/routes/circumstances.ts` lines 169-220 (the F-WELL-SIS-02 route records a claim and a proposal; a hand-off may not send notes); `packages/domain/src/permissions.ts` line 196 (`circumstances:record-determined`: `wellbeing-service`); `packages/db/src/disposal-inventory.ts` line 110 (`student_decision_notice`, class `student-record`, text scrubbed on disposal); no HTTP route reads notice rows yet (BL-700 adds the case-page view) | Option B2; what core stores |
| OIA, [Good Practice Framework: Requests for additional consideration, "Outcomes of requests for additional consideration"](https://www.oiahe.org.uk/resources-and-publications/good-practice-framework/requests-for-additional-consideration/outcomes-of-requests-for-additional-consideration/) | Read 2026-12-13, para 105: outcomes "should be communicated to students in writing", with "the reasons for the decision and any next steps", the right to appeal, the grounds, the time limit and where to get support. Para 105 covers all outcomes; there is no exception for a request not upheld | Every outcome gets a notice |
| UK GDPR, [Article 5](https://www.legislation.gov.uk/eur/2016/679/article/5) | Latest revised text on legislation.gov.uk, read 2026-12-13 (last amendment listed 05/02/2026; 5(1)(c) unamended): 5(1)(b) purpose limitation; 5(1)(c) "adequate, relevant and limited to what is necessary" | Minimisation in core |
| [ADR-017](ADR-017-minimum-necessary-outcomes-and-restricted-evidence.md) | Accepted, as in the repository 2026-12-13: the specialist service keeps evidence, assessment and reasoning; the SRS stores "the minimum approved outcome required to operate the student record"; no case detail in a board indicator | Option A rejected |
| [ADR-028](ADR-028-exceptional-circumstances-decision-authority.md), [ADR-029](ADR-029-tenant-bound-service-identity-for-wellbeing-hand-offs.md) | As in the repository 2026-12-13: item 9 (what the student is told, never the rationale), item 8 (core does not re-adjudicate a wellbeing decision); ADR-029 tenant-bound `wellbeing-service` identity | Route permission and identity |
| Code (SME-74) | Same tree: `apps/api/src/platform/delivery/producers/access.ts` line 25 (`pre-registration`: study `none`, account `limited`); `apps/api/src/platform/enrolment/service.ts` line 200 (`pre-registration` moves only to `enrolled` or `withdrawn`); `apps/api/src/platform/status-cases/status-case-service.ts` line 60 (`withdrawal` is the only case type that starts from `pre-registration`); `apps/api/src/platform/module-selection/service.ts` line 698 and `delivery/producers/timetable-demand.ts` lines 51 and 88 (module selection already treats pre-registration as a selecting student; timetable demand leaves it out); `apps/api/src/routes/award-documents.ts` line 86 (`/students/:personId/documents` is award documents); `pre-registration` appears in no route guard under `apps/api/src/routes/` | The gap; what already holds |
| [Phase 2 D-10, D-9](phase-2-gap-closure-decisions.md), [Phase 3 D-19](phase-3-gap-closure-decisions.md), [Phase 4 D-29](phase-4-gap-closure-decisions.md), [SME-41](sme-delegate-decisions-2026-11-28.md#sme-41-module-selection-window-enforcement-d-29) | As in the repository 2026-12-13 | No fee liability before registration; non-registration route; limited account; selection windows |
| Equality Act 2010, [s. 91](https://www.legislation.gov.uk/ukpga/2010/15/section/91) and [Sch. 13 para 4](https://www.legislation.gov.uk/ukpga/2010/15/schedule/13); EHRC, [Technical guidance on further and higher education (2015 PDF, archived)](https://dera.ioe.ac.uk/24048/1/EqualityAct2010-TechnicalGuidance-FEandHE-2015.pdf) chapter 7 | Read in summary 2026-12-13: the duty covers applicants and admission as well as students, and is anticipatory (owed to disabled students generally, planned ahead) | Disability declaration and adjustments before registration |
| GOV.UK, [Getting disabled students prepared for university or college](https://www.gov.uk/guidance/getting-disabled-students-prepared-for-university-or-college) | Read 2026-12-13: apply for DSA early, without waiting for the main finance decision, so support is in place for the start of the course | Same |
| [Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013, reg. 32](https://www.legislation.gov.uk/uksi/2013/3134/regulation/32) | Latest revised text, read 2026-12-13 (up to date to 2026-12-11; two DMCCA 2024 insertions not yet applied, neither changes 32(3)): a consumer cancels by the model form "or any other clear statement" | A student who decides not to come can say so |
| UK GDPR [Article 5(1)(c)](https://www.legislation.gov.uk/eur/2016/679/article/5) | As above | Refusing areas with no purpose before registration |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-73 | How a student is told that the wellbeing service did not uphold an EC claim | The wellbeing module requires a student reason on `not_upheld` and sends it, through its outbox, to a new narrow core route that sends the SME-72 EC notice and records only the notice. Core creates no EC claim, determination, event or board data. A withdrawal sends nothing | Product decision |
| SME-74 | Which student self-service routes a `pre-registration` student may use (BL-208) | Allowed: profile, own enrolment reads, registration, right to study, notifications, reference reads, disability and adjustments, module choice (setting), and withdrawal-type status cases. Refused until registration: exceptional circumstances, award documents, graduation, PGR, and any student route not on the list. One fixed refusal message | Product decision |
| SME-75 | How conviction, safeguarding and fitness-to-practise answers are restricted in admissions (BL-200) | One restricted type (`safeguarding`, relabelled "Safeguarding and suitability"); every type outside academic, contextual, interview and portfolio is restricted. New permission `application:suitability` on a new role `admissions-suitability-officer`, held by nobody by default; other assessors may record only a bare referral. Readers without it see type and outcome only; holders' reads are audited. The latest safeguarding assessment governs. Clearing stores no declarations. Splitting channel payloads at rest is a follow-up. | Product decision; two organisation facts |

## SME-73: Telling the student that the wellbeing service did not uphold their EC claim

Decided by the AI SME delegate (role: UK HE academic registrar, with the data protection officer and the complaints and appeals lead) on 2026-12-13, under the product owner's delegation. Ratifiable by: the Academic Registrar; the DPO for what core stores (item 3).

- **Question.** BL-707, from BL-252 and ADR-028 item 9. A claim the wellbeing service determines `not_upheld` stays in the module (`ec-claims.ts` returns 204 and calls nothing), and the module has no channel to the student. SME-72 requires a written notice for every EC outcome, so the student is told nothing: no outcome, no reason, no review route.
- **Kind.** Product decision. The EC review procedure the notice names is an organisation fact already covered by A-24.
- **Decision.**
  1. **Every wellbeing determination is told to the student.** `not_upheld` gets a notice under the SME-72 item 5 (c) content rule. The module requires `studentReason` (1 to 2000 characters) for `not_upheld` as well as for upheld and partially upheld outcomes, and returns 422 without it.
  2. **Core sends it, through a new narrow route, and records no claim.** The module calls `POST /api/v1/students/:personId/ec-not-upheld-notices` (contract `wellbeing-ec-not-upheld-notice.v1`, flow F-WELL-SIS-03) with exactly `sourceClaimId` (the module's claim id), `studentReason` and optional `moduleCodes`. Core builds the notice text itself from those fields. It does not accept free text for the title or body, so the module cannot put the rationale or anything else into the notice.
  3. **What core may store.** Only these:
     - the `student_decision_notice` row: kind `ec-outcome`, subject type `wellbeing_ec_claim`, subject id = `sourceClaimId` (an opaque reference under ADR-017);
     - the portal notification and email dispatch-log entries that `DecisionNoticeService.notify` already writes;
     - an audit row.
     Core writes no `exceptional_circumstances` row, no `ec_determination`, no event-outbox row and nothing in board-preparation data. The notice row stays in class `student-record` with the existing scrub-on-disposal rule. The student is entitled to a copy of their own correspondence, and it is the record the institution needs if the student takes the case to the OIA.
  4. **What the notice says.** It uses `ecOutcomeNotice` with outcome code `no-action` and the fixed label "Not upheld". That gives:
     - the title "Your exceptional circumstances claim has not been upheld";
     - "This applies to …" with the module code and title for each `moduleCodes` entry that resolves, otherwise "the assessments in your claim";
     - "Reason: <studentReason>";
     - the line "Your marks and deadlines are unchanged";
     - the `ec` review route, support and ombudsman paragraphs added by `DecisionNoticeService`.
     The portal link is `/notifications`, because the student cannot see wellbeing claims on `/circumstances`. The email uses template `student-decision.ec-outcome` under the SME-72 email rule: it says a decision has been made and gives the "ask by" date and the link, but not the outcome or the reason. Art. 18 handling is as in SME-72 item 6.
  5. **Never in the request or the notice:** `determinationRationale`, evidence reviews, evidence, the narrative, staff identifiers or names, `enrolmentId` and any date other than the send date. The core route's body schema rejects any other property with 400.
  6. **Delivery.** The module writes the notice to its outbox in the same transaction as the determination. The request is idempotent: core sends at most one notice per `(tenant, wellbeing_ec_claim, sourceClaimId)`. A failure returns 502 and is retried by calling determine again, as for upheld outcomes. A notice that has not been sent never undoes the determination.
  7. **Withdrawal sends nothing.** Under SME-72 item 5 a student's own withdrawal gets no notice, and ADR-028 item 4 says a withdrawal is not a decision. A claim the institution will not consider (out of time, out of scope) must be determined `not_upheld` with a student reason, not withdrawn. The withdraw route's description says so.
- **Rationale and evidence.**
  - OIA Good Practice Framework para 105 applies to every outcome, including one that is not upheld, and that is the outcome most likely to be challenged. A silent refusal leaves the student without the procedure, the time limit or a Completion of Procedures path.
  - UK GDPR Art. 5(1)(c) and ADR-017: core needs nothing about a claim that changed nothing in the student record. The notice is the only processing core needs. It is the student's own correspondence, already a record class in core, and holds only the text written for the student. The Art. 9 evidence and reasoning stay in the module.
  - Reusing `DecisionNoticeService` keeps one inbox, one review-route snapshot, one ombudsman resolver and one email rule for every EC notice. A student whose claims were handled partly in core and partly in wellbeing sees them in the same place.
  - Core builds the text from structured fields, which enforces the content rule at the boundary, as BL-711 did for `notes`.
- **Options rejected.**
  - *A: hand off `not_upheld` as a `no-action` proposal.* It puts a record of a refused, health-based claim into core EC data and board-preparation data (ADR-017, Art. 5(1)(c)). It makes a core decider decide it again (ADR-028 item 8). And a core "not upheld" vote would leave the claim pending, so the notice might never go.
  - *B1: a notice channel built in the wellbeing module.* It needs a student surface the module does not have (no student `ec-claim:*` permission), duplicates email suppression and the Art. 18 rules, and splits the student's notices across two places.
  - *B2 with a free-text title and body from the module.* Core could not enforce the "never" list.
  - *Telling the student outside the system (adviser email).* No review-route snapshot, no record, and the content rule cannot be checked.
- **Configuration point.** None new. The EC review route (`decisionNotices.ecReview.*`), the support contact and the email template wording are as in SME-72. The content rule, the route and what core stores are fixed by the product.
- **Safe default and adoption checklist.** No organisation fact is needed. Until A-24 is supplied the notice uses the SME-72 general wording.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-707 (refined, build): the core route, the permission, the module outbox kind and client, `studentReason` required on `not_upheld`, and the tests. Build steps are in the caller's report. Feature, Adjustments & EC, P2, S.
  - New: integration contract catalogue row `wellbeing-ec-not-upheld-notice.v1` (F-WELL-SIS-03); an ADR-028 item 9 amendment note replacing "is BL-707" with this route; correct the outbox schema comment, which says not-upheld claims never leave the module. Documentation, Adjustments & EC, P2, XS (solutions architect).
  - New: the withdraw route's summary and the EC user guide say that a claim the institution will not consider is determined `not_upheld`, not withdrawn. Documentation, Adjustments & EC, P3, XS.
- **Ratification.** Work may proceed before ratification.
## SME-74: What a pre-registration student may use before registering

Decided by the AI SME delegate (role: UK HE academic registrar, with the disability services lead and the data protection officer) on 2026-12-13, under the product owner's delegation. Ratifiable by: the Academic Registrar; the head of disability services for item 2 (disability and adjustments); the DPO for item 4.

- **Question.** BL-208, from pre-review F3 (`pre-review-bp-02-001-005.md`). D-19 gives a `pre-registration` student (converted from an accepted applicant, not yet registered for the year) a `limited` account and no study access, but no student route checks it: the student signs in with the `student` role and reaches every self-service route. The pre-review proposed registration, right to study, profile and notifications only.
- **Kind.** Product decision. Whether new entrants choose modules before arrival varies by institution, so that one choice is a setting.
- **Decision.**
  1. **Allowed before registration** (paths under `/api/v1`):
     - profile: `/students/:id`, `/identity`, `/identity-change-requests`, `/addresses`;
     - own enrolments, read only: `/students/:id/enrolments[/:id]`, history, transitions, fee-liabilities (empty under D-10 until registration);
     - registration: `/students/:id/registrations`, `/registration-confirmations/:id/confirmation`;
     - right to study: `/students/:id/right-to-study/share-code`;
     - notifications: `/notifications`;
     - reference reads: `/fields/:entity/:field/value-set`, `/programmes`, `/academic-periods`, `/module-offerings`;
     - disability and adjustments: `/students/:id/disability-declarations`, `/adjustment-cases`, `/students/:id/adjustments`;
     - module choice: `/module-selection-proposals*`, `/module-registrations*`, `/students/:id/module-registration-requests`, while `access.preRegistration.moduleSelection` is `allowed` and still subject to the D-29 windows (SME-41);
     - status changes: `/enrolments/:id/status-cases` (read, and a request of type `withdrawal`, the only type `STARTS_FROM` allows from `pre-registration`), `status-case-options`, `pending-changes`, `/status-cases/:id/withdrawal` (taking back one's own request).
  2. **Refused until registration:** exceptional circumstances (`/exceptional-circumstances/submissions`, `/students/:id/exceptional-circumstances`); award documents (`/students/:id/documents`); graduation (`/students/:id/graduation-invitations`, `/graduation-invitations/:id/response`); PGR (`/students/:id/enrolments/:id/pgr/*`); module choice when the setting is `refused`.
  3. **Fail closed.** The guard is an allow list. Any student self-service route not on it, including one added later, is refused to a pre-registration student until it is classified here.
  4. **Who it applies to.** Only a caller acting through the `student` role on their own record; staff permissions are unaffected. Person-scoped routes are refused only when every current enrolment of the person is `pre-registration`. Enrolment-scoped routes follow that enrolment's status, so a continuing student starting a second programme keeps everything on the first. The applicant portal (`/applicants/:id/*`, role `applicant`) is outside this guard and keeps its D-38 rules.
  5. **Refusal.** HTTP 403, error code `registration-required`, message: "This is available once you have registered for this year. Until then you can complete your registration, check your details, tell us about a disability or ask for adjustments, and tell us if you are not coming. If you need help, contact the registry." The portal hides refused areas, so the message is the backstop.
- **Rationale and evidence.**
  - Registration and right to study are what the student must do; profile data is checked at registration; notifications carry the decision notices (SME-72) and registration reminders.
  - Disability and adjustments: the Equality Act 2010 duty covers applicants and admission (s. 91, Sch. 13 para 4) and is anticipatory (EHRC technical guidance ch. 7). GOV.UK tells students to apply for DSA early so support is ready at the start of the course. Refusing declarations and adjustment requests until registration would push support past the first weeks, when it matters most.
  - Withdrawal: a student who decides not to come must be able to say so, which consumer law requires in any clear form (CCR 2013 reg. 32(3)). An own-request withdrawal gives the date and the student's own reason, and saves a D-9 non-registration case, with its contact attempts, for someone who has already told the institution. Simply not registering still goes through D-9 (BP-02-011).
  - Module choice: many UK providers open module selection to new entrants over the summer so timetables and capacity are known at arrival. The code already treats pre-registration students as selecting students (`module-selection/service.ts` line 698), and timetable demand leaves them out until they register. Some institutions select only in induction week with an adviser, and D-29 windows cannot separate direct entrants from continuing students at the same level, hence the setting.
  - Refused areas have no purpose before registration (Art. 5(1)(c)): no assessments for EC (something affecting arrival is a late-registration matter for the registry under D-9), no award, no graduation, and PGR supervision and progress start at registration. EC in particular collects Art. 9 data, which should not be collected without a purpose.
- **Options rejected.**
  - *The pre-review's four areas only.* Blocks disability support and adjustments before arrival (anticipatory duty) and leaves a student who is not coming with no way to say so except email.
  - *Allow everything.* Contradicts D-19 and invites EC and PGR records against an enrolment that may never start.
  - *A route-by-route setting.* Lets an institution remove the disability or withdrawal paths; only module choice genuinely varies.
  - *Deny-list instead of allow list.* A new route would be open to pre-registration students by default.
- **Configuration point.** `access.preRegistration.moduleSelection` (section `access`): `allowed` or `refused`; default `allowed`. Changing it needs `tenant-settings:write` and takes effect on the next request. No other part of the allow list is configurable. The D-19 matrix itself stays code-defined.
- **Safe default and adoption checklist.** No organisation fact is needed.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-208 (refined, build): one central pre-handler with the allow list above, the `registration-required` 403, the person and enrolment scoping in item 4, the setting in the settings catalogue, and a test that every student self-service route is either on the list or refused (so a new route fails the test until classified). Defect, Platform, P1, M.
  - New: withdrawing a `pre-registration` enrolment, by request or after D-9 non-registration, withdraws its module registrations and releases capacity; test it. Defect, Curriculum & modules, P2, S.
  - New: the portal hides refused areas for a pre-registration student and shows the allowed ones, including "Tell us you are not coming" and disability support, on the registration-first home page. Feature, Portal, P2, S.
  - New: decide the self-service set for a student withdrawn before ever registering (limited account until leaver closure, D-19 note); today they fall under the general rules. Question, Platform, P3, XS.
  - Documentation: D-19 implementation note, `current-capabilities.md` registration row and the student user guide name the allow list and the setting. Documentation, Platform, P3, XS.
- **Ratification.** Work may proceed before ratification.


## SME-75: Restricting conviction, safeguarding and fitness-to-practise answers in admissions

Decided by the AI SME delegate (role: data protection officer, with the head of admissions) on 2026-12-13, under the product owner's delegation. Ratifiable by: the DPO; the head of admissions for who records and clears a suitability check (items 1 and 2).

- **Question.** BL-200, from pre-review F11 and OQ rows BP-01-001 OQ-3 and BP-01-006 OQ-3 (`pre-review-bp-01-001-007.md`). Two problems:
  - Every `application:read` holder (registry administrators, programme approvers, the integration service) gets every `application_assessment` row in full, including the note, evidence reference and assessor of a `safeguarding` assessment. The route is `GET /applications/:applicationId` in `apps/api/src/routes/applications.ts`, and every `POST` action on an application returns the same DTO.
  - The Clearing fast path stores the caller's declaration flags in `application_received_payload.payload`, as `declarations: {...}` (`clearing-service.ts` `takeCall`).
- **Kind.** Product decision. Two parts are organisation facts: who holds the new role, and the Art. 10 condition and appropriate policy document. Both are covered by the adoption checklist below.
- **Decision.**
  1. **Which assessment types are restricted.**
     - **No new codes.** Conviction, safeguarding and fitness-to-practise checks are all recorded under the existing `safeguarding` code. Relabel it "Safeguarding and suitability", with the description "Criminal-conviction, safeguarding and fitness-to-practise checks. Restricted (SME-75)".
     - **Fail-closed allow-list.** The unrestricted types are exactly `academic`, `contextual`, `interview` and `portfolio`, held as a product constant in `packages/domain`. Every other code is restricted, including any tenant extension (the value set is extensible).
     - **Which assessment blocks an offer.** Recommending an offer is refused while the *latest* `safeguarding` assessment on the application has outcome `concern`. Today `application-service.ts` line 219 refuses if *any* concern was ever recorded, so a concern can never be cleared.
     - **Allowed outcomes.** A `safeguarding` assessment accepts only `clear` or `concern` (422 otherwise), so a `meets` cannot slip past the block.
  2. **The permission, who holds it, and who records.**
     - **The permission.** A new permission, `application:suitability`, is needed to read restricted detail and to record any restricted assessment. It is held only by a new role, `admissions-suitability-officer`. Nobody holds that role until the institution assigns it. By default it is not held by `registry-administrator`, `programme-approver`, `integration-service` or `dpo`.
     - **Referrals.** A holder of `application:assess` without `application:suitability` may record a referral, and nothing else. A referral is type `safeguarding`, outcome `concern`, with no `note`, `evidenceRef` or `evidenceVersion` (422 if any is present). Every other restricted write without the permission gets 403, and that includes recording `clear`.
  3. **What a reader without the permission sees.**
     - **The row stays, redacted.** The reader gets `id`, `applicationId`, `assessmentTypeCode`, `outcomeCode`, `assessedAt` and `restricted: true`. The fields `note`, `evidenceRef`, `evidenceVersion` and `assessedBy` are `null`.
     - **Where the redaction happens.** It is applied once, where the `ApplicationDto` is mapped for the caller. It therefore covers every response that carries the DTO: the `GET`, the identity, routing, assessment, recommendation and decision actions, `POST /applications` (receive) and `POST /clearing/calls`.
     - **Audit.** A response to a holder that contains at least one unredacted restricted row writes one `read` audit row per application ("Read restricted suitability assessments"). This follows the SME-31 and BL-221 precedent. The existing "Assessment recorded" audit summary stays free of detail.
     - **Admin UI.** `ApplicationDetailPage` shows a redacted row as "Restricted: detail is visible to admissions suitability officers". For non-holders, the page offers only the referral form for this type.
  4. **The Clearing payload.**
     - **What is stored.** `takeCall` stores `{ callReference, fastPathChecksConfirmed: true, ucasPersonalId? }` and no `declarations`. The request body is unchanged: it still takes the four flags, which must all be false.
     - **Existing rows.** A one-off migration rewrites existing `clearing` payload rows to the new shape and recomputes `payload_hash`.
     - **Refused calls** still store nothing.
  5. **Declarations in direct and UCAS payloads.** These are a follow-up, not part of BL-200 (row below). The interim safeguard is adoption checklist item (iii).
- **Rationale and evidence.**
  - **Why the type code itself matters.** UK GDPR Art. 10 and DPA 2018 s. 10(5) and Sch. 1 (legislation.gov.uk, revised text up to date at 12 December 2026) set the conditions for processing this data. A Part 2 condition, also used through Part 3 para 36, needs an appropriate policy document (para 5, Part 4 para 39). The ICO's criminal offence data guidance (read 2026-12-13; the page says it is under review for the Data (Use and Access) Act) includes "information relating to the absence of convictions". So a type code such as `criminal-conviction` with outcome `concern` would itself disclose criminal offence data to every reader of the redacted row. A single "safeguarding and suitability" type shows only the routing fact.
  - **Why the row stays.** ADR-017 keeps the evidence and the reasoning in a restricted layer, and gives general users the minimum operational effect. Programme approvers hold `offer:decide`, so they need to see that an offer is blocked. Removing the row would hide the block and invite a duplicate assessment. `assessedBy` is removed because who assessed can reveal the kind of check.
  - **Why not registry administrators by default.** SME-36 (the fraud flag, which is close to Art. 10 data) rejected `registry-administrator` as too wide. The sector separates conviction disclosure from academic selection. UCAS now asks about convictions only for courses with enhanced DBS checks or exempt from the Rehabilitation of Offenders Act (UCAS, criminal convictions good practice for HE providers, read 2026-12-13), and providers handle the rest under their own policy.
  - **Why referrals are allowed.** A referral holds no detail and only adds a block, which is the safe direction. It keeps the gate usable before the role is assigned. Clearing a referral needs a suitability officer, so a programme approver cannot lift a concern they cannot see.
  - **Why the Clearing marker adds nothing new.** It says no more than the existence of a fast-path offer already does, because the call is refused otherwise. The flags, `convictionDeclared: false` among them, are criminal offence data under the ICO reading. The payload is composed by the SRS and is not an external message, so rewriting it does not destroy received evidence.
  - **Why item 5 can wait.** The received payload is not exposed by any API route. No connector in the repository maps conviction, safeguarding or fitness-to-practise answers (repository search, 2026-12-13). The exposure BL-200 fixes is the read path.
  - **Code checked.** `apps/api/src/routes/applications.ts` (every action returns `wire(result)`); `apps/api/src/platform/admissions/application-service.ts` (`assess`, `recommend` line 219, `get`); `clearing-service.ts` lines 33 to 115; `packages/domain/src/permissions.ts` (the `application:*` block); the value set in `packages/db/migrations/0000_baseline.sql` (`is_extensible` true).
- **Options rejected.**
  - *New `criminal-conviction` and `fitness-to-practise` codes:* the code itself discloses Art. 10 or health data to readers of the redacted row, and it is a bigger change.
  - *A deny-list containing only `safeguarding`:* a restricted type a tenant adds would be exposed by default.
  - *A restricted flag in value-set metadata:* tenant extensions are created with null metadata, so it still needs a fail-closed rule, and it adds a setting nobody has asked for.
  - *`registry-administrator` holds `application:suitability`:* too wide for Art. 10 data (SME-36).
  - *Only `application:suitability` holders may record anything restricted:* the safeguarding gate could not be used at all until the role is assigned.
  - *Removing the restricted row for non-holders:* this hides why the offer is blocked.
  - *Auditing every application read:* this is noise. Only reads that disclose restricted detail are audited.
  - *Storing nothing in the Clearing payload:* the next-day reviewer (D-13) loses the explicit record that the officer confirmed the checks.
  - *Splitting UCAS and direct payloads inside BL-200:* this needs per-channel mapping work. The read-path fix should not wait for it.
- **Configuration point.** None new. Who holds `admissions-suitability-officer` is a role assignment in the identity provider. The allow-list and the redaction are fixed by the product.
- **Safe default and adoption checklist (new A-rows, numbered when added).**
  - (i) **Who holds `admissions-suitability-officer`** (the institution's convictions, safeguarding and fitness-to-practise panel or officer).
    - Supplied by: the head of admissions, with the DPO.
    - When: before applications open.
    - Safe default: nobody. Detail cannot be recorded, referrals block offers, and a referral cannot be cleared.
    - Enforcement: not enforced. A blocked application stays on the worklist.
  - (ii) **The Art. 10 condition** (DPA 2018 Sch. 1 Part 2 or Part 3, chosen by the controller), the appropriate policy document and the retention period for admissions conviction, safeguarding and fitness-to-practise processing. Read with A-45 and A-52.
    - Supplied by: the DPO.
    - When: before go-live.
    - Safe default: the product holds only the restricted assessment, which suitability officers can read and record.
    - Enforcement: not enforced.
  - (iii) **Keep these answers out of channel payloads.** Until the split-at-rest row below ships, the institution does not configure any channel or connector to send conviction, safeguarding, fitness-to-practise or disability answers in the application payload. It collects them through its own restricted process and records the result as a suitability assessment.
    - Supplied by: the head of admissions, with the DPO.
    - When: before applications open.
    - Safe default: the connectors in the repository send none.
    - Enforcement: not enforced.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-200 (refined, build): permission `application:suitability` and role `admissions-suitability-officer`; the allow-list constant; the referral rule and 403 and 422 on writes; outcomes limited to `clear` or `concern`; the latest-assessment rule for the offer block; redaction in the DTO mapper; read audit; the relabelled value-set member; the Clearing payload shape and migration; the admin UI; tests for the holder, non-holder, referral and Clearing cases. Defect, Identity & rights, P1, M.
  - New: "Split restricted answers out of received application payloads at rest". This needs four parts:
    - a per-channel list of restricted answer paths (conviction, safeguarding, fitness-to-practise, disability) in the channel mapping;
    - on receive, the listed answers are moved to a restricted store readable only with `application:suitability` (disability under the existing special-category rules), and the payload keeps a marker;
    - the dedupe hash is taken over the payload as received;
    - a "yes" to a conviction, safeguarding or fitness-to-practise question records a referral automatically and routes the application `restricted`.
    Closes BP-01-001 OQ-3. Defect, Identity & rights, P2, M.
  - New: security architecture permission table, current capabilities (admissions), and the BP-01-001 OQ-3 and BP-01-006 OQ-3 rows updated for SME-75. Documentation, Identity & rights, P2, XS.
  - Note for BL-201 (admissions-officer role): it must not give `application:suitability` to the new admissions role.
- **Ratification.** Work may proceed before ratification.

## Adoption checklist

No new items. A-24 (EC review procedure: name, web address and time limit) also covers notices for claims the wellbeing service does not uphold. SME-74 needs no organisation fact: `access.preRegistration.moduleSelection` is a product default the institution may change. SME-75 names three organisation facts (who holds `admissions-suitability-officer`, the Art. 10 condition and appropriate policy document, and keeping restricted answers out of channel payloads); they are added to the adoption checklist when BL-200 is built.
