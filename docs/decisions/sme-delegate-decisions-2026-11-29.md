# SME Delegate Decisions, 2026-11-29

> Status: Decided (2026-11-29); open to ratification
> Date: 2026-11-29
> Context: 27 backlog rows that were "Awaiting decision" and owned by Product, DPO, SME or Institution: BL-102, BL-106, BL-126 to BL-135, BL-137 to BL-140, BL-142, BL-144 to BL-146, BL-148, BL-150, BL-151, BL-153 to BL-155 and BL-174. Most are open questions on business-process pages. The [2026-11-28 AI delegate reviews](../business-processes/delegate-reviews/) or the [SME delegate decisions of 2026-11-28](sme-delegate-decisions-2026-11-28.md) had already answered most of them, but the answers had not been written on the pages.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-48 to SME-52, continuing [SME-16 to SME-47](sme-delegate-decisions-2026-11-28.md). Not the D-numbers of the gap-closure records.

This record does two things:

- **Adopted answers.** Where a review or an earlier decision had already settled a question, the answer was checked against the code and adopted, not decided again. The [adopted answers](#adopted-answers) table cites the source of each one and the file that confirms it.
- **New decisions.** Where nothing had settled the question, or where the code showed that the proposed default was wrong, the answer is decided here (SME-48 to SME-52).

Every answer is now written in the Status cell of its question on the process page. Facts only an institution holds are in the [institution adoption checklist](../product/institution-adoption-checklist.md): A-89 to A-91 are new, and A-72 is amended.

Work may proceed on every decision before ratification. Each decision is recorded as: decided by the AI SME delegate (role as stated) on 2026-11-29, under the product owner's delegation, and ratifiable by the role named.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Delegate reviews [BP-02-001 to 005](../business-processes/delegate-reviews/review-bp-02-001-005.md), [BP-02-006 to 009](../business-processes/delegate-reviews/review-bp-02-006-009.md), [BP-02-010](../business-processes/delegate-reviews/review-bp-02-010.md), [BP-02-011 and 012](../business-processes/delegate-reviews/review-bp-02-011-012.md), [BP-03](../business-processes/delegate-reviews/review-bp-03-001-007.md), [BP-04](../business-processes/delegate-reviews/review-bp-04-001-006.md), [four-nation variants](../business-processes/delegate-reviews/review-four-nation-variants.md) | 2026-11-28 | Adopted answers; SME-51, SME-52 |
| Pre-reviews [BP-02-010](../business-processes/pre-reviews/pre-review-bp-02-010.md), [BP-03](../business-processes/pre-reviews/pre-review-bp-03-001-007.md), [accessibility](../business-processes/pre-reviews/pre-review-accessibility.md) | 2026-11-21 | SME-49 to SME-52 |
| Code | Branch `phase-1-security-isolation` at 6a4c7ed, read 2026-11-29 | The files cited in each answer |
| GOV.UK, *Understanding accessibility requirements for public sector bodies* | Last updated 30 September 2024; read 2026-11-29. Public sector websites "must meet the Web Content Accessibility Guidelines (WCAG) 2.2 AA accessibility standard" | SME-49 |
| W3C, WCAG 2.2; Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 | WCAG 2.2 Recommendation (October 2023, updated December 2024) and the regulations, as cited by the accessibility pre-review; not re-read | SME-49 |
| [AI delegate accessibility audit](../product/accessibility/delegate-audit-2026-11-28.md) | 2026-11-28, against WCAG 2.2 AA | SME-49 |
| SLC, HE Provider Services guidance index ("Confirming ongoing attendance") | Found as a UK Government Web Archive snapshot of 3 August 2026, read 2026-11-29. The chapter itself is behind the provider login and could not be read | SME-50 |
| University of Glasgow Registry, *SLC registration* (staff page) | Read 2026-11-29. Each year's loan is released after the student completes academic registration for that year. The Registry processes SLC's attendance report daily from 1 August to the end of November, then weekly. One institution's procedure, used as corroboration only | SME-50 |
| UKRI, *Supervising UKRI-funded students* | Last updated 3 June 2026; read 2026-11-29. Training-grant holders supervise "in line with the statement of expectations for doctoral training"; the page sets no number of supervisors | SME-52 |
| QAA, *UK Quality Code, Advice and Guidance: Research Degrees* | Page located 2026-11-29 (2018 advice and guidance). The 2024 Quality Code is relied on from knowledge. It is UK-wide, and it is a regulatory reference point in Scotland, Wales and Northern Ireland but not in England | SME-52 |
| Welsh Language Standards (No. 6) Regulations 2017 | As cited by the four-nation pre-review (text up to date to 5 February 2026); not re-read | SME-52 |
| HESA Data Futures coding manual, `RSNSCSEND` and `RSNENGEND` | Not readable: DNS failure on 2026-11-29, as on 2026-11-21 and 2026-11-28. No code values are asserted | BL-580 |
| UK GDPR Arts. 5(1)(c), 5(1)(e) and 9 | From knowledge, not re-read | SME-48; adopted DPO answers |

## Summary

| Row | Question | Answer | How |
|---|---|---|---|
| BL-102 | BP-04-004 OQ-3 (remainder): an EDRMS behind the document storage interface? | The built-in PostgreSQL store is the product default. An EDRMS adapter is built only when an institution needs one (A-89) | New: SME-48 |
| BL-106 | Move the accessibility target to WCAG 2.2? | Yes: WCAG 2.2 Level AA, all 55 A and AA criteria (BL-314) | New: SME-49 |
| BL-126 | BP-02-001 OQ-1: a registration case or worklist entity? | No new entity. The blocker view is BL-456 | Adopted |
| BL-127 | BP-02-002 OQ-1: evidence retention and biometric governance | Sponsored students: the sponsorship period plus 1 year. Unsponsored: the outcome is kept and images are disposed of after 6 months (SME-29). No biometric provider without a DPIA (A-80) | Adopted |
| BL-128 | BP-02-003 OQ-1: terms version and channel on the registration entity | Built | Adopted |
| BL-129 | BP-02-004 OQ-1: academic and financial sub-statuses | Built (D-18) | Adopted |
| BL-130 | BP-02-005 OQ-1: entitlement matrix and core-ready threshold | D-19 (built) and SME-28 | Adopted |
| BL-131 | BP-02-006 OQ-1: transfer workflow and credit-mapping entity | The `transfer` case and `internal-transfer` credit (built) | Adopted |
| BL-132 | BP-02-007 OQ-1: separate interruption and suspension taxonomies | Separate case types (built). Reason codes partitioned by initiator (BL-460). The HESA crosswalk is BL-580 | Adopted |
| BL-133 | BP-02-008 OQ-1: return workflow and return-plan entity | The `return` case (built). BL-218 and BL-219 remain | Adopted |
| BL-134 | BP-02-009 OQ-1: withdrawal workflows and who sees the reason | One case type; who sees what is set by SME-31 | Adopted |
| BL-135 | BP-02-010 OQ-1: split W010 or configure it? | Configure, do not split | Adopted |
| BL-137 | BP-02-010 OQ-3: terms, channel and actor on `reenrolment_confirmation` | Built | Adopted |
| BL-138 | BP-02-010 OQ-4: SLC messages at re-registration and at later attendance points | One SLC attendance confirmation per student per year, raised by registration for that year (BL-576). Changes within the year go as change-of-circumstance notices | New: SME-50 (departs from the reviews) |
| BL-139 | BP-02-010 OQ-5: minimum evidence from partner providers | A per-student confirmation from a named partner contact by the period close (BL-579, A-91) | New: SME-51 |
| BL-140 | BP-02-010 OQ-6: does failure to re-register start W007 automatically? | Never | Adopted |
| BL-142 | BP-02-011 OQ-1: a durable non-registration workflow | Built as a governed case | Adopted |
| BL-144 | BP-02-011 OQ-3: which contact evidence to keep | The review's minimum set. The missing fields are BL-548 and BL-577 | Adopted |
| BL-145 | BP-02-012 OQ-1: closure workflow and entitlement matrix | The `leaver-closure` case and D-19. BL-230 and BL-186 remain | Adopted |
| BL-146 | BP-03-001 OQ-1: are curriculum imports complete? | No: assessment patterns, academic rules and module relationships are missing (BL-052) | Adopted, verified in code |
| BL-148 | BP-03-002 OQ-2: recognised credit and diet exceptions | Built (D-32, D-33). The RPL cap is BL-500 and approvers are BL-501 | Adopted |
| BL-150 | BP-03-005 OQ-2: atomic substitution and assessment-impact guard | Yes, build (BL-261), with the SME-17 default | Adopted |
| BL-151 | BP-03-006 OQ-2: complete VLE add and remove reconciliation? | No (BL-262) | Adopted, verified in code |
| BL-153 | BP-03-007 OQ-2: is HR authoritative for supervisor eligibility? | Only for employment facts. Eligibility is the graduate school's decision | Adopted |
| BL-154 | BP-03-007 OQ-3: working arrangements and what the student sees | A supervision agreement held as case evidence (BL-578) | Adopted (DPO delegate) |
| BL-155 | BP-03-007 OQ-4: team variants as configuration or extension | Configuration, with an extension only for joint, dual or cotutelle awards | New: SME-52 (adopts and extends the review) |
| BL-174 | Who holds `ec-decision-maker` (ADR-028) | The product positions were settled by the BP-04 review. The holders are the institution's (A-72, amended) | Adopted; organisation fact |

## Adopted answers

Each answer below comes from the source cited. It was checked against the code at 6a4c7ed, and the file that confirms it is given.

| Row | Answer, as written on the page | Source | Code checked | Ratifiable by |
|---|---|---|---|---|
| BL-126 | No new entity. The `pre-registration` enrolment, its `initial`-period confirmation and the computed blockers are the worklist. BL-456 adds the read-only blocker view | [BP-02-001 to 005 review](../business-processes/delegate-reviews/review-bp-02-001-005.md) Q1 | `#blockers` in `apps/api/src/platform/registration-periods/service.ts` | Academic Registrar |
| BL-127 | Sponsored students: the sponsorship period plus 1 year (Document 2, para 2.7). Unsponsored students: the outcome is kept and images are disposed of 6 months after the check. No biometric provider without a DPIA, an Art. 9 condition and an equal non-biometric route | Review Q2; [SME-29](sme-delegate-decisions-2026-11-28.md); A-80 | `identity_verification_check`; no provider integration exists | DPO, with the Head of UKVI compliance |
| BL-128, BL-137 | Built: `terms_version`, `channel_code`, `assisted_reason_code`, `confirmed_by` and `confirmed_at`. Declaration bundles are BL-210 | Review Q4; [BP-02-010 review](../business-processes/delegate-reviews/review-bp-02-010.md) OQ-3 | `packages/db/src/schema/enrolment.ts` lines 158 to 161 | Academic Registrar with the DPO; the DPO |
| BL-129 | Built (D-18): `financial_status_code` beside the enrolment status. A hold blocks only under `tuition-hold`. As-at history is BL-207 | Review Q5 | `packages/db/src/schema/enrolment.ts` line 87 | Head of Student Finance |
| BL-130 | The matrix is D-19. Core-ready is SME-28 (BL-209, A-79) | Review Q6; [SME-28](sme-delegate-decisions-2026-11-28.md) | `apps/api/src/platform/delivery/producers/access.ts` | IT services or integration owner |
| BL-131 | The `transfer` status case. Credit mapping is `recognised_credit` of type `internal-transfer`, approved by a second person (D-32). The event is BL-227 | [BP-02-006 to 009 review](../business-processes/delegate-reviews/review-bp-02-006-009.md) Q1 | `apps/api/src/platform/curriculum/academic-exception-service.ts` line 75 | Academic Registrar |
| BL-132 | Separate case types and statuses. One reason value set, partitioned by initiator (BL-460) | Review Q2 | `STARTS_FROM` and `TARGET_STATUS` in `apps/api/src/platform/status-cases/status-case-service.ts` | Academic Registrar |
| BL-133 | A `return` case linked to the break. BL-218 and BL-219 remain | Review Q3 | As above | Academic Registrar |
| BL-134 | One `withdrawal` case type with `initiated_by_code`. Who sees what is set by SME-31 (BL-221) | Review Q4; [SME-31](sme-delegate-decisions-2026-11-28.md) | `packages/db/src/schema/status-case.ts` line 17 | DPO |
| BL-135 | Configure, do not split | BP-02-010 review OQ-1 | `apps/api/src/platform/registration-periods/service.ts` | Academic Registrar |
| BL-140 | Never automatic. Closing a period only lapses confirmations. The BP-02-011 decision opens a withdrawal case for someone else to decide | BP-02-010 review OQ-6 | `closePeriod` in `registration-periods/service.ts`; `decideNonRegistration` in `registration-periods/non-registration-service.ts` | Academic Registrar |
| BL-142 | Built as a `business_case` with a `case_decision` and a second-person withdrawal; not a Temporal workflow (ADR-016) | [BP-02-011 and 012 review](../business-processes/delegate-reviews/review-bp-02-011-012.md) Q1 | `non-registration-service.ts` | Academic Registrar |
| BL-144 | For each attempt: the channel, the endpoint category (not the address), the date and time, the sender, the template and version or the text sent, and the delivery outcome. No call recordings. Kept under the student-record schedule (A-38) | Review Q3 | `recordContact` stores only the channel, a reference and the recorder, so the endpoint category (BL-548), the template or text and the delivery outcome (BL-577) are missing | DPO, with the Academic Registrar |
| BL-145 | The `leaver-closure` case and D-19. BL-230 and BL-186 remain | Review Q5 | `status-case-service.ts` | Academic Registrar, with the integration owner |
| BL-146 | Not complete. The published types are programme, module, route, rule set, module group and member, learning outcome and offering. Assessment patterns, academic rules and relationships are not published (BL-052) | [BP-03 review](../business-processes/delegate-reviews/review-bp-03-001-007.md) | `OBJECT_TYPES`, `apps/api/src/platform/curriculum/publication-service.ts` line 42 | Academic Registrar |
| BL-148 | Built. The credit types are `rpcl`, `rpel`, `transfer-in`, `internal-transfer` and `exemption`, with `waiver` and `variation` exceptions; each is proposed and approved by different people. BL-500 (cap) and BL-501 (approvers) remain | BP-03 review | `credit-recognition-type-code` in `packages/db/migrations/0000_baseline.sql`; `academic-exception-service.ts` | Academic Registrar |
| BL-150 | Yes, build (BL-261), with the default in SME-17 | BP-03 review; [SME-17](sme-delegate-decisions-2026-11-28.md) | `withdrawRegistration` has no assessment check | Academic Registrar |
| BL-151 | No. `reconcileRoster` only re-sends unsynced ledger rows and never compares with VLE membership (BL-262) | BP-03 review | `adapters/vle/src/reliability/reconciliation-service.ts` lines 41 to 68 | Integration owner |
| BL-153 | HR is authoritative for employment or affiliate status, contract end and HR-held training. Eligibility to supervise is the graduate school's decision (BL-259; A-27) | BP-03 review | `recordEligibilityCheck` in `apps/api/src/platform/pgr/supervision-service.ts` | PGR Director, with the HR owner |
| BL-154 | A versioned supervision agreement held as `sensitive-academic` case evidence, seen in full by the candidate and the team. HR, capacity and conflict data are never shown to the candidate | BP-03 review; pre-review OQ-3 | Not built: `supervision-service.ts` has no agreement, and `case_evidence_reference` exists. Build is BL-578 | DPO, with the PGR Director |

**DPO check on BL-154 (data protection officer, delegate).** The agreement is shared personal data about the candidate and the supervisors, and it is the parties' own agreement. Showing it to all the parties is necessary and proportionate. Conflict-of-interest declarations and HR facts about staff are not necessary for the candidate (Art. 5(1)(c)), so they are kept off the agreement and off the candidate's view. The `sensitive-academic` classification already exists (`case-evidence-classification-code`).

### BL-174: who decides exceptional circumstances

**Role.** Academic registrar, with the EC process owner.

**Kind.** The product positions were settled by the [BP-04 review](../business-processes/delegate-reviews/review-bp-04-001-006.md) (BL-174 section). Who holds the roles is an organisation fact.

**Adopted.**
- A delegated officer is the default (`ec.decisionAuthority`). Panel mode is BL-173.
- `ec-decision-maker` needs at least two holders, trained in the EC policy, with no prior involvement with the student. A review is heard by someone other than the original decider.
- `wellbeing-advisor` loses `ec-claim:read` and `ec-claim:manage` (BL-469).
- A panel has at least three voting members including the chair, one from outside the student's school, and nobody conflicted (BL-255).
- `exam-board-chair` and `registry-administrator` no longer hold `circumstances:decide`. This is built: `packages/domain/src/permissions.ts` gives it to `ec-decision-maker` only.

**Written to:** the actors table of [BP-04-005](../business-processes/04-learning-engagement-and-support/bp-04-005-manage-exceptional-circumstances.md), and checklist row A-72 (amended). A new checklist row would have duplicated A-72 (holders) and A-23 (officer or panel).

**Safe default.** Nobody holds either role, so no claim can be decided.

**Ratifiable by.** The academic registrar, with the EC process owner.

## SME-48: Document storage behind `DocumentStorageAdapter`

**Question.** BP-04-004 OQ-3 (remainder), BL-102: should a real institutional EDRMS sit behind the document storage interface in production, or is the built-in PostgreSQL store sufficient at scale?

**Role.** Records manager (records management), with the platform's information security lead.

**Kind.** Product decision (the default). Organisation fact: whether the institution's records policy requires an EDRMS (A-89).

**Decision.**
- The built-in PostgreSQL store (`packages/documents/src/postgres-adapter.ts`) is the supported production default. No EDRMS is required to go live.
- An EDRMS adapter is built only when an adopting institution requires one. It must keep everything the built-in store guarantees:
  - nothing is stored that has not passed the malware scan (ADR-030);
  - tenant isolation;
  - every retrieval is audited against the actor;
  - soft delete, and disposal only through the two-person disposal plan;
  - documents are found by owning service and reference (`listByOwner`).

**Rationale and evidence.**
- The interface already separates storage from the services that use it (`packages/documents/src/adapter.ts`, `DocumentStorageAdapter`). The question is about deployment, not about the process.
- The documents are bounded:
  - each upload is limited to 15 MB (`DEFAULT_MAX_BYTES`, `packages/documents/src/document-store.ts` line 57);
  - the content is case evidence (medical letters, assessor reports, DSA letters), not bulk files.

  PostgreSQL holds this in `bytea` with TOAST, and it is backed up with the rest of the record.
- Holding the evidence in the SRS keeps the ADR-030 scan, row-level security and the two-person disposal together. An EDRMS moves the special-category evidence to a second system whose access controls and disposal the SRS cannot see. That is a risk to accept knowingly, not a default.

**Options rejected.**
- Require an EDRMS: it adds an integration for every adopter, with no benefit shown.
- An EDRMS adapter now, on speculation: no adopter has asked for one, and no EDRMS API to build against has been chosen.

**Configuration point.** The storage adapter that the deployment binds. Only PostgreSQL exists. A new adapter is a code change and must pass the existing document-store tests.

**Safe default and checklist item.** A-89: whether the institution's records policy needs an EDRMS, and which one. Until then, the built-in store is used.

**Consequences (engineering).** None now. An EDRMS adapter becomes a backlog row when an institution supplies A-89.

**Ratifiable by.** The product owner, with the adopting institution's records manager.

## SME-49: Accessibility target WCAG 2.2 AA

**Question.** BL-106: should the accessibility target move from WCAG 2.1 AA to WCAG 2.2 AA?

**Role.** Digital accessibility lead (WCAG and the 2018 public sector accessibility regulations).

**Kind.** Product decision.

**Decision.** The product's accessibility target is WCAG 2.2 Level AA: all 55 Level A and AA success criteria. The axe scans add the `wcag22aa` tag, and the six new Level A and AA criteria are checked by hand as well (BL-314). Both accessibility statements say 2.2 once BL-314 is done and the statement is rewritten (BL-315). An institution may set a higher target, but not a lower one.

**Rationale and evidence.**
- GOV.UK (last updated 30 September 2024) says public sector websites "must meet the Web Content Accessibility Guidelines (WCAG) 2.2 AA accessibility standard". Most adopting universities are public sector bodies under the 2018 regulations, so their monitoring body tests against 2.2.
- The 2026-11-28 [delegate audit](../product/accessibility/delegate-audit-2026-11-28.md) already tests against 2.2 AA, and found 30 Pass, 15 Fail and 10 Not present. The statements claim 2.1, which is now neither the legal standard nor what is tested.
- WCAG 2.2 is backward-compatible with 2.1 (only 4.1.1 is removed), so this adds criteria and removes no safeguard.

**Options rejected.**
- Stay on 2.1 AA: below the standard that institutions are monitored against.
- Target AAA: not achievable as a whole, and not required.

**Configuration point.** None for the floor. An institution's statement may claim more.

**Consequences (engineering).** BL-314 (existing, P1 Tier 2) and BL-315 (existing). No new row.

**Ratifiable by.** The product owner, with the adopting institution's digital accessibility lead.

## SME-50: SLC confirmations at re-registration and later attendance points

**Question.** BP-02-010 OQ-4, BL-138: which SLC confirmation messages occur at annual re-registration, and which at later attendance points, for each scheme, course and mode?

**Role.** Head of Student Finance (SLC exchanges).

**Kind.** Product decision (the default exchange). Organisation fact: the institution's own scheme map and calendar (A-90).

**Decision.**
- **Annual re-registration.** When a continuing student who is funded by SLC confirms registration for the year, the SRS raises that year's SLC attendance confirmation. This is the same `slc-confirmation` trigger that initial registration raises, with confirmation type `enrolment` and the academic year. The test for SLC funding is the existing one: funding source `slc`, or an SLC reference.
  - The trigger is raised once per enrolment per year.
  - It is not sent before the year's start date.
  - It goes through the existing submission approval workflow, so a person approves each batch before it is sent.
- **Within the year.** Attendance is not confirmed again at each instalment. A change is sent as a change-of-circumstance notice when the status case is approved: withdrawal, interruption or suspension, and resumption (built). The notice carries the effective date and the last attendance date (BL-215).
- **Per scheme.** SFE, SFW and SFNI use this one pattern for full-time, part-time and distance learning. SAAS is a separate exchange (BL-308). The Lifelong Learning Entitlement, with credit-based attendance from January 2027, is separate work under the BP-07 review (R07-8).

**Rationale and evidence.**
- Both reviews proposed "annual re-registration sends nothing to SLC". The code bears that out: `confirm` in `apps/api/src/platform/registration-periods/service.ts` raises nothing for a non-initial period. But SLC releases each year's first payment only after the provider confirms the student is registered for that year, for continuing students as well as new ones. The University of Glasgow's procedure (read 2026-11-29) matches: the loan is released after the student completes registration for the year. So the proposed default would leave every continuing student's SLC confirmation off the SRS's hand-off list. This decision departs from the reviews for that reason.
- Initial registration already raises the trigger (`apps/api/src/platform/workflow/trigger-rule-service.ts` lines 118 to 127). Status changes raise change notices (lines 145 to 153). Only the continuing-year confirmation is missing.
- There is no live SLC link. The trigger puts the student on the approved hand-off list that finance staff use in SLC's provider portal. A wrong confirmation therefore passes a person first, and a missing one is the greater harm: the student is not paid.

**Options rejected.**
- Send nothing at re-registration (the reviews' default): continuing students' payments depend on a list the SRS does not produce.
- Confirm at every instalment: SLC does not ask for this outside the Lifelong Learning Entitlement, and it would double the hand-offs.

**Configuration point.** `slc.confirmOnReRegistration` (default `true`). The institution may set it `false` only if it confirms continuing students some other way, and must record that way (A-90).

**Safe default and checklist item.** A-90: the institution's scheme map, any SAAS students, and the payment calendar it works to.

**Consequences (engineering).** BL-576 (new).

**Ratifiable by.** The Head of Student Finance.

## SME-51: Minimum evidence from partner providers

**Question.** BP-02-010 OQ-5, BL-139: what minimum evidence should a partner provider supply where the tenant keeps registration responsibility?

**Role.** Collaborative provision lead (academic partnerships), with the academic registrar.

**Kind.** Product decision (the minimum). Organisation fact: each partnership's contact, format and timing (A-91).

**Decision.**
- **The minimum.** By the close of each registration period, the partner confirms for each student that they continue to be registered and attending. The confirmation comes from a named partner contact and is held as an evidence reference on the student's confirmation. A missing confirmation blocks the student's re-registration. A conflict, for example a student the partner reports as withdrawn, opens a data-quality task.
- **Until it is built.** Registry confirms partner students by hand as assisted confirmations, and only once the partner's confirmation has arrived. BL-579 adds a seeded assisted reason, `partner-confirmed`.
- **Scope.** Franchised and subcontracted provision is outside the Beta scope (SME-45). The blocker provider therefore follows the delivery-partner model (BL-309).

**Rationale and evidence.**
- A registration the tenant reports to HESA, SLC and (if sponsored) UKVI must rest on evidence that the tenant holds. A per-student confirmation is the least that supports it. A cohort-level statement does not let the tenant answer for an individual.
- Only two blocker providers exist, right to study and financial registration (`composeBlockers` in `apps/api/src/app.ts`).
- The assisted reasons are `in-person`, `phone`, `accessibility`, `provider-failure` and `late` (`registration-assisted-reason-code`, which tenants can extend). None of them says the partner confirmed.

**Options rejected.**
- A cohort list from the partner: it cannot evidence an individual registration.
- The partner confirming in the portal: partner staff are not one of the portal's audiences (ADR-025).

**Configuration point.** Per programme: whether partner confirmation is required (from BL-579). The evidence format is the partnership's.

**Safe default and checklist item.** A-91.

**Consequences (engineering).** BL-579 (new, P3, after BL-309).

**Ratifiable by.** The collaborative provision lead.

## SME-52: PGR supervisory team variants

**Question.** BP-03-007 OQ-4, BL-155: which national and provider variants of team and adviser must be configuration rather than extensions?

**Role.** Four-nation regulation reviewer (England, Scotland, Wales and Northern Ireland), with the PGR administration reviewer.

**Kind.** Product decision. Organisation fact: the institution's own team rules (A-26).

**Decision.** This adopts the BP-03 review's answer and confirms it for all four nations.
- **Configuration** covers:
  - role codes and labels, in English and Welsh;
  - the minimum team size and the required roles (for example, a principal supervisor and at least one other);
  - an independent adviser or reviewer role;
  - rules for external and co-supervisors;
  - the approval authority;
  - funder conditions, such as a training-grant holder's expectations.
- **Extension** only for joint, dual or cotutelle awards, where another awarding body also confers and has its own approval.
- **The value set.** `pgr-supervisor-role-code` becomes extensible, so that an institution can add an independent-adviser role (BL-263).

**Rationale and evidence.**
- No UK nation sets a statutory rule for the supervisory team. The QAA Quality Code is UK-wide. It expects an appropriately skilled team with a main supervisor, and leaves the composition to the provider. In Scotland, Wales and Northern Ireland it is the regulatory reference point; in England the OfS does not require it by name. So the composition varies by provider and by funder, not by nation, and that makes it configuration.
- UKRI's supervision page (updated 3 June 2026) binds training-grant holders to its Statement of Expectations for Doctoral Training, and sets no number of supervisors. That makes it a funder condition, and so also configuration.
- The one nation-specific duty is language. The Welsh Language Standards bind Welsh universities. The Welsh label is seeded (`principal`, "Prif oruchwyliwr", in `packages/db/migrations/0000_baseline.sql`). Correspondence in Welsh is the four-nation C3 work, not a variant of the team.
- `pgr-supervisor-role-code` is seeded with `is_extensible = false` (`0000_baseline.sql` line 10572), so an institution cannot add a role today.

**Options rejected.**
- Per-nation code paths: there is no nation-specific rule for them to encode.
- Joint awards as configuration: another body's conferment and approval need their own records and exchange.

**Configuration point.** The value set and the supervisory team rule (BL-263).

**Safe default and checklist item.** A-26 (existing): until the institution sets its rule, approval needs at least one principal supervisor.

**Consequences (engineering).** BL-263 (detail updated: extensible value set, team rules, approval authority, funder conditions).

**Ratifiable by.** The PGR Director (Dean of the Graduate School).

## Backlog

- **Closed as Done:** all 27 rows listed in the context line.
- **New rows:** BL-576 to BL-580.
  - BL-576: SLC attendance confirmation on annual re-registration (SME-50).
  - BL-577: non-registration contact evidence: template and version, or the text sent, and the delivery outcome (BL-144).
  - BL-578: supervision agreement as versioned evidence on the supervision case (BL-154).
  - BL-579: partner confirmation of continued registration (SME-51).
  - BL-580: HESA crosswalk for status and leaver reason codes. This is the remainder of BP-02-007 OQ-1, which the reviews passed to the statutory data reviewer because the coding manual could not be read.
- **Rows whose detail now carries a decision:** BL-263 (SME-52) and BL-255 (the panel minimum, BL-174).
- **Existing rows the answers depend on (unchanged):** BL-052, BL-186, BL-207, BL-209, BL-210, BL-218, BL-219, BL-221, BL-227, BL-230, BL-259, BL-261, BL-262, BL-314, BL-315, BL-456, BL-460, BL-469, BL-500, BL-501, BL-547, BL-548.

## Not decided here

- **The architect's questions** on the same pages stay open: BP-02-010 OQ-2 and OQ-7, BP-02-011 OQ-2, BP-03-001 OQ-2, BP-03-005 OQ-1 and BP-03-007 OQ-1 (BL-136, BL-141, BL-143, BL-147, BL-149, BL-152).
- **BL-049 and BL-050.** The BP-02-006 to 009 review says they can be closed as built. They were not among the delegated rows, so they are left for their owner.
- **No decision here needs a professional's judgement on an individual case.** An `ec-decision-maker` still decides each claim, and the graduate school each supervisor's eligibility.

## Reversibility

All of these are cheap to reverse. SME-48 and SME-49 are positions with no code. SME-50 and SME-51 add a trigger and a blocker behind settings. SME-52 changes a value-set flag.
