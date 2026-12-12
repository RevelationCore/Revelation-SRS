# SME Delegate Decisions, 2026-11-28

> Status: Decided (2026-11-28); open to ratification
> Date: 2026-11-28
> Context: the product defaults that the [2026-11-28 AI delegate reviews](../business-processes/delegate-reviews/) passed to the sme-decision-maker, collected in backlog BL-507 and the [SME review register](../business-processes/sme-review-register.md). Two items for the data protection officer are decided in the DPO delegate role. Two architecture items are not decided here (see [Not decided here](#not-decided-here)).
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-16 to SME-47, continuing [SME-1 to SME-15](sme-delegate-decisions-2026-11-23.md). Not the D-numbers of the gap-closure records.

These are **product defaults**. Where an adopting institution may differ, the decision names the configuration point. Facts only an institution holds are not decided here. Each has a safe default and a row in the [institution adoption checklist](../product/institution-adoption-checklist.md) (A-75 onwards, or an existing row amended).

Work may proceed on every decision before ratification. Each decision is recorded as: decided by the AI SME delegate (role as stated) on 2026-11-28, under the product owner's delegation, and ratifiable by the role named.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| The 15 delegate reviews in [delegate-reviews/](../business-processes/delegate-reviews/) | 2026-11-28, code at 90956d9 | Every decision |
| Code | Branch `phase-1-security-isolation` at e13f7c5, read 2026-11-28 | Files cited in each decision |
| CMA, *UK higher education providers: advice on consumer protection law* (CMA182) | Updated 31 May 2023 (gov.uk publication page read 2026-11-28; PDF located but its text could not be extracted, so the section "Terms that prevent students from progressing if they owe non-tuition fee debts" is relied on as summarised by search results and by the CMA's Glasgow, Liverpool and UCL undertakings) | SME-22 |
| OIA, *Guidance on the Rules*, Rule 8 (12 months from the Completion of Procedures letter) | Page read 2026-11-28 (search summary) | SME-38, SME-46 |
| ICO, *Right to restrict processing* | Last updated 24 November 2026, read 2026-11-28 | SME-33 |
| UKVI, *Student sponsor guidance, Document 2: Sponsorship duties* | Version 10/2026, from 8 October 2026 (located 2026-11-28; record-keeping section not re-read; its retention rule as quoted by the BP-01 and BP-02 reviews) | SME-26, SME-29 |
| OfS regulatory framework, condition B5 guidance; QAA UK Quality Code (2024) | OfS B5 guidance page last updated 2022, located 2026-11-28; Quality Code from knowledge. The Quality Code is not a regulatory requirement in England; it is in Scotland, Wales and Northern Ireland | SME-20, SME-45 |
| HESA, student record fixed-database (amendment) mechanism | 2015 HESA page and 2026 REF notice, read in summary 2026-11-28: the amendment window runs months after the live collection closes | SME-24 |
| Jisc, *Records retention management* guide, and institutional schedules based on it (QUB, Westminster, Essex) | Read in summary 2026-11-28. Periods for EC evidence vary from "until graduation" to "end of relationship + 6 years" | SME-46 |
| UK GDPR Arts. 5(1)(e), 9, 18, 19, 22 (as amended by the Data (Use and Access) Act 2025); Limitation Act 1980 s.5; Prescription and Limitation (Scotland) Act 1973 s.6; Equality Act 2010 s.20, s.91, Sch. 13 | From knowledge, not re-read | SME-33, SME-35, SME-43, SME-46, SME-47 |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-16 | Second person for academic rule edits (BP-03 C5) | Yes: a rule version takes effect only when a different holder of a new `rule:approve` approves it; new role `rules-approver`, held by nobody until named | Product decision; organisation fact (holders) |
| SME-17 | Late module withdrawal when marks, submissions or entries exist (BP-03-005 OQ-2) | Refuse the direct withdrawal (409) and route it to a governed case decided by a second person; marks are never deleted; whether they count is the institution's rule | Product decision; organisation fact (the rule) |
| SME-18 | EC decision due date (BL-254) | The earlier of 14 calendar days from a complete claim and the pack generation of the next board that needs it; clock paused while waiting on the student | Product decision |
| SME-19 | D-36: `examBoard.pack.blockOnRuleDrift` | `true` for every non-demo tenant; switching it off is a governed change | Product decision |
| SME-20 | A governed switch for the external-examiner requirement (BP-05-008 OQ-2) | On for every board type by default. Off only per board type, for an English tenant, with a recorded reason and a second person, shown on every pack and ratification | Product decision |
| SME-21 | Default attempt limit and repeat cap when none is set (BP-06-002 OQ-2, D-12) | No silent limit: in production, with no limit configured, every reassessment plan is listed for the board rather than created. The starter rule set offers two attempts in total, deferrals not counted, one repeat with attendance | Product decision |
| SME-22 | Graduation hold for tuition debt (BP-06-005 OQ-2) | Off by default. If enabled: tuition debt only, ceremony and certificate only, with notice, a challenge route that suspends it, and a published policy reference | Product decision; organisation fact (policy) |
| SME-23 | `award:confer:research` for `pgr-director`; production `award:confer` (BP-06-006 OQ-1, N06-4) | Both conferment permissions are held by `conferment-authority` only, in every environment; `pgr-director` and `registry-administrator` lose them; demo personas gain the role | Product decision; organisation fact (holders, A-16) |
| SME-24 | Retention of statutory return artefacts (R07-13, L-10) | Full payload until the collection's amendment window closes plus one year, and while any issue or regulator query on it is open; then hash, receipt, counts and quality report until 6 years after the reference year | Product decision |
| SME-25 | Admissions assessor also barred from deciding (BP-01 F12) | Off by default, as a tenant setting; recommender never decides (built) | Product decision |
| SME-26 | May `cas.approverMustDiffer` be switched off (BP-01 F18)? | Only with the Authorising Officer's recorded reason; shown on every CAS case; each CAS assigned while off is listed for review | Product decision; organisation fact (reason) |
| SME-27 | Identity-check scope at initial registration (BP-02 Q3) | Every new entrant; `sponsored-only` needs a recorded reason; no `none` in production | Product decision |
| SME-28 | Core-ready default (BP-02 Q6) | IAM `full`, portal, base VLE presence and library borrower, each acknowledged by its target; module rosters excluded | Product decision; organisation fact (systems) |
| SME-29 | Unsponsored right-to-study document retention (BP-02 Q2) | Keep the outcome record; delete document images 6 months after the check, unless a fraud flag or open case holds them | Product decision |
| SME-30 | Retrospective effective-date limit (BP-02 Q7) | 30 days, configurable; beyond it a reason code and a second decider, with the funding effect shown | Product decision; organisation fact (its regulation) |
| SME-31 | Who sees status-case reasons (BP-02 Q4) | Category: registry, decider and assessors on the case. Notes: registry, decider and the academic assessor. Finance: status, dates, last attendance. Tutors: own tutees' status and dates. Reads audited | Product decision |
| SME-32 | Must one contact attempt be off-portal (BP-02-011 Q7)? | Yes: at least one counted attempt by personal email or post, with the endpoint category recorded, and a dated final notice | Product decision |
| SME-33 | Restriction-type effects (BP-08 P-1) | As proposed, with outbound flows blocked by default and released per flow only by a DPO-recorded Art. 18(2) ground | Product decision |
| SME-34 | Records-manager approval role (BP-08 P-2) | New `records-manager` role holds `retention:approve`; `dpo` keeps `retention:enforce` and `retention:approve`; preparer never approves (built) | Product decision |
| SME-35 | Rights-request case retention (BP-08 P-3) | 6 years after closure, then delete case, manifest and decision | Product decision |
| SME-36 | D-6: who may mark a check fraud-flagged | New `identity-verification:flag-fraud`, held by nobody until assigned | Product decision |
| SME-37 | D-15: bulk-confirm | Its own permission, held by nobody until assigned; only fully matched, met-condition applicants; preview and count | Product decision |
| SME-38 | D-19: grace periods and open cases | 90 days for withdrawn and graduated; a `limited` account kept while an appeal, complaint or ombudsman case is open | Product decision |
| SME-39 | D-22: curriculum master per object type | Fail closed both ways: inbound publication items are refused for any type not set to `curriculum-system` | Product decision |
| SME-40 | D-24: timetable staleness | 24 hours while a selection window for the period is open; 168 otherwise | Product decision |
| SME-41 | D-29: selection window enforcement | New default `required-once-configured`: once a period has any window, a student with no applicable window cannot submit | Product decision |
| SME-42 | D-33: exception approval | One permission per rule family, initially held by `programme-approver` only; joint-honours balance needs both subjects' approvers | Product decision |
| SME-43 | Adjustments P-10: does the hand-off wait for acceptance? | Yes for assessment-affecting types; others accepted unless declined within 5 working days | Product decision |
| SME-44 | Adjustments P-11: interim expiry | 8 weeks, renewable once by the adviser; the student is told 10 working days before it ends | Product decision |
| SME-45 | Beta scope (four-nation Q-1) | English providers registered with the OfS (Approved or Approved (fee cap)), excluding franchised or subcontracted provision, FE colleges and apprenticeships | Product decision |
| SME-46 | DPO: EC evidence and narrative retention (and adjustments P-3) | EC: narrative and evidence 1 year after the decision is final; case record 6 years after last enrolment. Adjustments: as P-3. All through the two-person disposal plan | Product decision (DPO delegate); organisation fact (its schedule) |
| SME-47 | DPO: EC and misconduct indicators for external examiners | Indicators only, only for boards in the examiner's appointment, against candidate number; no open misconduct cases | Product decision (DPO delegate) |

## SME-16: Second person for academic rule edits

**Question.** BP-03 review C5: should academic rule edits need a second person until curriculum publications carry rules? (BL-467.)

**Role.** Academic registrar (academic standards and regulations).

**Kind.** Product decision; organisation fact (who holds the role).

**Decision.**
- A new or changed academic rule version is `proposed` until a holder of a new permission `rule:approve` who did not author it approves it. Calculations, packs and the D-35 citations use only approved versions. This also applies to applying the SME-10 starter rule set.
- `rule:approve` is held by a new role `rules-approver`, held by nobody by default. `rule:write` stays with `tenant-administrator`, who enters the rule; the academic control is the approval.
- The control stays after BL-052: a rule arriving in a curriculum publication is approved through the publication's own D-7 separation.

**Rationale and evidence.**
- `rule:write` is held by `tenant-administrator` alone (`packages/domain/src/permissions.ts` line 164), an IT role with no academic authority, and `POST /academic-rules` takes effect at once (`apps/api/src/routes/tenant-admin.ts` around line 231). One person can change a pass mark for every student.
- The same reasoning removed `award:confer` from `tenant-administrator` (BL-279). A rule change has more reach than a single award.
- Fail closed fits SME-9: a production tenant cannot calculate without rules it has chosen, so it cannot calculate without rules a second person has approved.

**Options rejected.** Approval by `programme-approver`: rules are mostly institution-wide, beyond one programme. Approval by `registry-administrator`: puts authoring support and approval in one team. No control until BL-052: leaves the largest single-person change open.

**Configuration point.** `rules.changeApproval`: `second-person` (default); `none` is accepted only for demo, development and test tenants.

**Safe default and checklist item.** A-75: the institution names at least two `rules-approver` holders. Until then no rule version is approved, so no result is calculated.

**Consequences (engineering).** BL-467 (detail updated).

**Ratifiable by.** The academic registrar, with the academic standards committee.

## SME-17: Late module withdrawal when assessment activity exists

**Question.** BP-03-005 OQ-2: the default when a module withdrawal is asked for and marks, submissions or exam entries exist. (BL-261.)

**Role.** Academic registrar.

**Kind.** Product decision (the default); organisation fact (whether marks count, A-28).

**Decision.**
- The direct withdrawal (`POST /module-registrations/:id/withdrawal`, student or staff) is refused with 409 `assessment-activity-exists`, listing what exists.
- The request becomes a records-governance case. A different person decides it: a `status-case:decide` holder, or a `curriculum-binding:approve` holder for a substitution.
- Marks, submissions and entries are never deleted. The registration ends in valid time with the reason, and the marks stay visible as "withdrawn after assessment".
- Whether those marks count as an attempt, and whether the module appears on the transcript, follows the institution's rule (A-28). Until A-28 is supplied, the case cannot be decided.

**Rationale and evidence.** `withdrawRegistration` in `apps/api/src/platform/registration/service.ts` (line 709) transitions the registration with no check of marks or entries, and students can call it on their own registrations (`apps/api/src/routes/module-registrations.ts` line 241). A withdrawal after assessment can erase a fail or an attempt, which is the academic-integrity risk. Deleting marks would breach the audit principle.

**Options rejected.** Allow, and void the marks: this destroys evidence, and the institution's rule may say they count. Allow, and keep the marks silently: the student believes the module is gone.

**Configuration point.** The institution's rule (A-28), as a value on the case decision; none for the refusal itself.

**Consequences (engineering).** BL-261 (detail updated).

**Ratifiable by.** The academic registrar.

## SME-18: EC decision due date

**Question.** BP-04 review: is 14 calendar days the default EC decision due date? (BL-254.)

**Role.** Academic registrar, with the EC process owner.

**Kind.** Product decision.

**Decision.**
- Due date: the earlier of (a) 14 calendar days after the claim is complete (submitted, with the evidence it says will follow), and (b) the pack generation date of the next board covering an affected module.
- The clock pauses while the case officer has asked the student for more information, and restarts when it arrives.
- An overdue view lists open claims past due, or due before the next relevant board.

**Rationale and evidence.** A claim decided after its board has met forces a reconvened board or a correction, which is the harm. The 14-day ceiling matches the reviewer's recommendation and sector practice. The board term ties the date to the decision it serves. Nothing is built: no due-date field in core or `apps/api/src/routes/circumstances.ts`.

**Options rejected.** Working days: sector EC policies use calendar days and term breaks distort working-day counts. No default: then nothing is ever overdue.

**Configuration point.** `ec.decisionDueDays` (calendar days, default 14, minimum 1). The board term cannot be turned off.

**Safe default and checklist item.** A-76: the institution's own EC decision period, if different.

**Consequences (engineering).** BL-254 (detail updated).

**Ratifiable by.** The academic registrar.

## SME-19: Re-deciding after rule drift (D-36)

**Question.** D-36 and BL-189: must a board pack whose rule versions changed after generation block ratification by default?

**Role.** Academic registrar.

**Kind.** Product decision.

**Decision.** `examBoard.pack.blockOnRuleDrift` is `true` for every tenant that is not a demo tenant. Setting it `false` on a production tenant needs a recorded reason and is shown on every pack. Demo tenants keep `false`, so scenarios can move rules mid-demo.

**Rationale and evidence.** Today it blocks only when set `true` (`apps/api/src/platform/governance/board-authority-service.ts` line 315), so the default is to ratify a pack computed under rules that no longer apply. That defeats D-35's purpose of recording the rule versions behind each decision. Re-deciding after regeneration is already enforced (institution-confirmations review, D-36 row).

**Options rejected.** Warn only: a warning on a 300-candidate pack is not read.

**Configuration point.** `examBoard.pack.blockOnRuleDrift`, with a reason when `false` outside demo.

**Consequences (engineering).** BL-189, retyped from Decision to Improvement (detail updated).

**Ratifiable by.** The academic registrar, with the academic standards committee.

## SME-20: Switching off the external-examiner requirement

**Question.** BP-05-008 OQ-2: a governed switch for turning off `exam-board.external-examiner.required`.

**Role.** Head of academic quality (academic standards and external examining).

**Kind.** Product decision.

**Decision.**
- The requirement stays on by default for every board type in every nation.
- It may be turned off **per board type** only (for example, a first-year progression board), never tenant-wide in one step, and only for a tenant whose jurisdiction is England (once BL-303 exists; until then, only with an explicit England declaration on the change).
- The change records a reason and a reference to the academic standards committee's minute, and needs a second person: the `feature-flag:write` holder makes it and a different holder of `rules-approver` (SME-16) confirms it.
- While off, each pack and each ratification record says "ratified without external examiner sign-off" with the date and reason of the change.

**Rationale and evidence.** The flag defaults on (`apps/api/src/platform/governance/board-service.ts` lines 508 to 515) but any `tenant-administrator` or `system-administrator` can turn it off (`feature-flag:write`, `permissions.ts` line 214), with no academic authority. In England the OfS does not require the Quality Code or external examiners by name, but condition B5 still expects awards to meet sector-recognised standards, and external examining is how most providers show it. In Scotland, Wales and Northern Ireland the Quality Code is the reference point, so the switch is refused there. Per board type matches practice: externals commonly attend award boards but not every progression board.

**Options rejected.** No switch at all: blocks legitimate English practice for low-stakes boards. A tenant-wide flag with only a reason: one IT administrator could still remove external scrutiny from every award.

**Configuration point.** `exam-board.external-examiner.required` per board type, through the governed change.

**Safe default and checklist item.** A-77: any board type the institution wants exempted, with its committee reference. Until then, every board type requires sign-off.

**Consequences (engineering).** BL-543: per-board-type requirement, governed change, pack and ratification marking.

**Ratifiable by.** The academic standards committee.

## SME-21: The attempt limit and repeat cap when none is set

**Question.** BP-06-002 OQ-2 and D-12: the default attempt limit and repeat-stage cap when the institution has configured none.

**Role.** Academic registrar.

**Kind.** Product decision; the values are the institution's (A-2, A-33).

**Decision.**
- **No silent limit in production.** With no attempt-limit rule configured for the programme, ratification creates no reassessment plan. Each would-be plan is listed for the board as "attempt limit not configured", for the board to decide or for the rule to be set. This follows SME-9: built-in defaults are refused outside demo.
- **Starter rule set** (SME-10) gains: two attempts in total per module (first attempt plus one reassessment); deferred sittings do not count as attempts; one repeat of a stage with attendance; no mark cap on a repeat with attendance. An administrator applies it like the rest of the starter set, and it still needs approval (SME-16).
- Demo and test tenants use the starter values as their `builtInDefault`.
- With a limit configured, a plan beyond it is refused and the student listed for the board (D-12, built intent).

**Rationale and evidence.** No attempt-limit rule type or check exists (`apps/api/src/platform/progression/reassessment-at-ratification.ts`; BL-181). The two reviews agree on the values (two attempts, deferrals uncounted). The institution-confirmations review adds that an unset value must not be guessed. Counting deferrals as attempts would penalise students with approved EC. BL-442 separates the sitting number from the attempt counted.

**Options rejected.** A product limit of two that applies silently: it contradicts SME-9 and differs from many regulations (some allow a third attempt). Unlimited attempts: it lets a plan be created that the regulations forbid.

**Configuration point.** The attempt-limit and repeat-cap rule types (D-35), per programme.

**Consequences (engineering).** BL-181 and BL-180 (details updated).

**Ratifiable by.** The academic standards committee.

## SME-22: A graduation hold for tuition debt

**Question.** BP-06-005 OQ-2: may a tenant hold graduation for tuition debt, and how?

**Role.** Academic registrar, with a consumer-law adviser's view of CMA182.

**Kind.** Product decision; organisation fact (whether it has such a policy, A-34 and A-53).

**Decision.**
- **Off by default.** `graduation.debtHold = none`.
- If a tenant sets `tuition-only`:
  - it must record a reference to its published debt policy (A-53);
  - only unpaid **tuition fees for the student's own course** count, never accommodation, library, childcare or other non-tuition debt;
  - the hold stops the ceremony invitation and the issue of the certificate and HEAR only. It never stops conferment, the publication of results, the HESA record or a letter confirming the award that the student requests for a stated purpose (employment, further study or immigration);
  - the student is told at least 28 days before the booking deadline: the amount, how to pay, the hardship contact and how to challenge it;
  - an open challenge suspends the hold until it is decided.

**Rationale and evidence.** The product has no hold (`apps/api/src/platform/progression/graduation-service.ts` invites every eligible award). The CMA's advice (CMA182) treats blanket academic sanctions for non-tuition debt as open to challenge, and the CMA obtained undertakings from Glasgow, Liverpool and UCL to stop them. A proportionate, published sanction for unpaid tuition is common and not ruled out. Limiting the hold to the ceremony and documents keeps it proportionate, and the letter route avoids harm to the student's employment or immigration status.

**Options rejected.** Never allow a hold: removes a lawful policy institutions use. Allow any debt: contrary to CMA advice. Withhold conferment: affects statutory data and the student's legal standing, out of proportion to a debt.

**Configuration point.** `graduation.debtHold`: `none` (default) or `tuition-only`, with the policy reference.

**Safe default and checklist item.** A-34 (amended): no hold until the institution chooses one.

**Consequences (engineering).** BL-544: the tuition-only hold, notice and challenge.

**Ratifiable by.** The academic registrar, with the director of finance.

## SME-23: Who confers awards

**Question.** BP-06-006 OQ-1: should `pgr-director` keep `award:confer:research`? And N06-4: should production leave `award:confer` with `conferment-authority` only?

**Role.** Academic registrar (degree-awarding authority).

**Kind.** Product decision (the mapping); organisation fact (who holds `conferment-authority`, A-16).

**Decision.**
- `award:confer` and `award:confer:research` are held by `conferment-authority` only, in every environment.
- `pgr-director` loses `award:confer:research`, and keeps approving the examination outcome (`pgr-case:decide`).
- `registry-administrator` loses both conferment permissions and keeps `award:recommend` support, document issue and revocation.
- Demo personas who confer gain `conferment-authority` as an extra role. Nothing is environment-specific in `permissions.ts`.
- The taught rules apply to both: the conferrer is not the recorder of completion, not the ratifier, and gives a conferment reference (BL-436, BL-281).

**Rationale and evidence.** Today `award:confer:research` is held by `pgr-director` and `registry-administrator`, and `award:confer` by `registry-administrator` and `conferment-authority` (`permissions.ts` lines 304 and 309). ADR-023 requires "the same award-conferral authority used for taught awards". The person-level separation holds, but it lets one team recommend and confer. Conferment is an act of the degree-awarding body's delegated authority, which A-16 asks the institution to name. **This departs from the BL-279 position**, which kept `registry-administrator` on `award:confer`. BL-279 removed an IT role; this decision goes further because the reviewers found the research path unequal and N06-4 found the team concentration.

**Options rejected.** Keep `pgr-director`: two conferment authorities for one institution. A production-only mapping: a permission matrix that differs by environment hides failures until go-live.

**Configuration point.** None. The institution names holders (A-16).

**Safe default and checklist item.** A-16 (amended): until named, nobody can confer an award.

**Consequences (engineering).** BL-545: remove the two permissions from `registry-administrator` and `pgr-director`, and update the demo personas and realm. BL-436 (detail updated).

**Ratifiable by.** The academic registrar, with the PGR director for the research path.

## SME-24: Retention of statutory return artefacts

**Question.** BP-07 review R07-13: how long to keep return payloads. The evidence-boundary review (L-10, A-47) proposed 6 years then hash and receipt; the BP-07 review proposed the amendment window plus one year.

**Role.** Records manager, with the DPO.

**Kind.** Product decision; the institution may set a longer period (A-47).

**Decision.**
- The **full payload** (`regulatory_record`, `hesa_student_return_record` and their equivalents) is kept until the collection's amendment window closes, plus one year. It is held longer while any data-quality issue (BP-07-008), regulator query or funding audit on that return is open.
- Then the payload is deleted and the **hash, receipt, record counts, quality report and the specification version** are kept until 6 years after the reference year closes. After that they follow the institution's schedule.
- Deletion goes through the two-person disposal plan (BL-284).

**Rationale and evidence.** A payload holds every student's statutory and sensitive fields. Once it cannot be amended, the integrity question (what was sent) is answered by the hash and receipt (ADR-018 allows "exact payload or content hash"). The SRS's bitemporal source data can show what was known at submission. 6 years for the summary covers funding recovery and contract limitation. HESA's amendment window runs months after a collection closes, so "window plus a year" keeps the payload through every realistic correction. No retention class exists today (BL-448).

**Options rejected.** 6 years of full payload: keeps sensitive data years after it is useful (Art. 5(1)(e)). Hash only from submission: leaves corrections during the amendment window without the payload.

**Configuration point.** The retention class for return payloads (BL-448): the payload period after the amendment window (default 12 months) and the summary period (default 6 years).

**Safe default and checklist item.** A-47 (amended to this default).

**Consequences (engineering).** BL-448 (detail updated).

**Ratifiable by.** The records manager and the DPO.

## SME-25: The admissions assessor bar

**Question.** BP-01-002 OQ-2 (F12): should the person who assessed an application also be barred from deciding it?

**Role.** Head of admissions.

**Kind.** Product decision.

**Decision.** Off by default. A tenant setting `admissions.decision.barAssessor` (default `false`) refuses a decision by anyone who recorded an assessment on the application. The built rule that the recommender never decides stays on.

**Rationale and evidence.** The pre-review and the delegate review both recommend off. In many departments the academic selector who assesses is the delegated decider. The separation that protects against one person controlling the outcome is recommender versus decider, which is built (`offer:decide` versus recommendation, `permissions.ts` lines 333 and 334). Institutions with central admissions can turn the bar on.

**Options rejected.** On by default: small programmes would need three people per application.

**Configuration point.** `admissions.decision.barAssessor`.

**Consequences (engineering).** BL-546.

**Ratifiable by.** The head of admissions.

## SME-26: Switching off the CAS approver-must-differ rule

**Question.** BP-01-005 OQ-2 (F18): may `cas.approverMustDiffer` be switched off, and if so how is it recorded?

**Role.** Head of UKVI compliance (Authorising Officer's adviser).

**Kind.** Product decision; organisation fact (the reason and the Authorising Officer).

**Decision.**
- It stays on by default and should stay on.
- It may be switched off only with a recorded reason and the name of the Authorising Officer's decision (a reference, not a person in the code), for a sponsor with fewer than two CAS users.
- While off, every CAS case shows "prepared and approved by one person", and each CAS assigned while off appears on a compliance list for the Authorising Officer or another Level 1 user to review within 10 working days.

**Rationale and evidence.** The check reads `cas['approverMustDiffer'] !== false` (`apps/api/src/platform/regulatory/cas-case-service.ts` line 418), so any tenant configuration can silently turn it off. UKVI holds the sponsor responsible for every CAS, and a single person both preparing and assigning is the weakest point in a compliance audit. A very small sponsor may have one CAS user, so a flat ban would stop it working.

**Options rejected.** No switch: unworkable for one-person sponsors. A silent switch, as now.

**Configuration point.** `cas.approverMustDiffer`, with the reason and reference when `false`.

**Safe default and checklist item.** A-78: the reason and Authorising Officer reference, only if the institution switches it off. Until then it is on.

**Consequences (engineering).** BL-454 (detail updated; raised to P2).

**Ratifiable by.** The Authorising Officer.

## SME-27: Identity-check scope at initial registration

**Question.** BP-02 review Q3 (F1): who must pass identity verification before initial registration?

**Role.** Academic registrar, with the head of UKVI compliance.

**Kind.** Product decision; organisation fact (methods, A-37).

**Decision.** `registration.identityVerification.scope` defaults to `all-new-entrants`. A verified identity check or a passport-based right-to-study check satisfies it. `sponsored-only` is allowed with a recorded reason. `none` is refused in production; an institution that checks identity in another system records the outcome through the inbound flow (`F-OIV-SIS-01`, `apps/api/src/platform/delivery/inbound.ts` line 115).

**Rationale and evidence.** Sector practice is to see photo identity at registration for every student. Student-finance and impersonation fraud make it a provider control, not only a visa one. The registration blocker does not exist yet (BL-206).

**Options rejected.** Sponsored students only by default: leaves the main fraud route open. `none` allowed: a silent gap.

**Configuration point.** `registration.identityVerification.scope`.

**Consequences (engineering).** BL-206 (detail updated).

**Ratifiable by.** The academic registrar.

## SME-28: The core-ready default

**Question.** BP-02 review Q6: which systems make a new student "core-ready"?

**Role.** IT services and integration owner.

**Kind.** Product decision; organisation fact (which systems the institution runs, A-79).

**Decision.** Core-ready means four targets have each acknowledged applying the entitlement: IAM account at `full`, portal access, a base VLE presence, and a library borrower record. Module rosters (BP-03-006) do not count. The student is told once, when the last arrives. A tenant may remove a target only by recording that it does not run that system.

**Rationale and evidence.** These are what a student needs on day one. A roster depends on module registration, which may legitimately come later. Today there is no per-target acknowledgement (BL-209).

**Options rejected.** IAM alone: a student with an account but no VLE cannot start. Including rosters: core-ready would wait on module choices.

**Configuration point.** `entitlements.coreReady.targets`, with a reason for each removed.

**Safe default and checklist item.** A-79: the systems and acknowledgement owners. Until then no core-ready notice is sent and each item stays a staff task.

**Consequences (engineering).** BL-209 (detail updated).

**Ratifiable by.** The IT services or integration owner.

## SME-29: Unsponsored right-to-study evidence

**Question.** BP-02 review Q2: how long to keep document images from a right-to-study or identity check for a student who is not sponsored.

**Role.** Data protection officer.

**Kind.** Product decision.

**Decision.** Keep the outcome record for the life of the student record: outcome, basis, method, checker, date and guidance version. Delete any document image 6 months after the check is recorded, unless a fraud flag, an open referral or an open case holds it. If the student becomes sponsored while the check is still current, the sponsored rule (sponsorship plus one year, Doc 2) applies instead.

**Rationale and evidence.** UKVI mandates retention only for sponsored students. For others, the outcome proves the check was done; the image is identity data with no continuing use. 6 months covers the registration period and any challenge to it.

**Options rejected.** Keep images with the student record: excessive. Delete on registration: no time to deal with a challenge or query.

**Configuration point.** The retention class for unsponsored check images (default 6 months).

**Safe default and checklist item.** A-80: a DPIA and Art. 9 condition before any biometric verification provider is enabled (BP-02 review L2).

**Consequences (engineering).** BL-547: the retention class and sweep for unsponsored check images.

**Ratifiable by.** The DPO.

## SME-30: The retrospective-date limit

**Question.** BP-02-006 to 009 review Q7: the default limit on retrospective effective dates for status changes.

**Role.** Academic registrar, with the head of student finance.

**Kind.** Product decision; organisation fact (its own regulation, A-81).

**Decision.** 30 calendar days before the decision date. Beyond it, the decision needs a reason code from a value set and a second `status-case:decide` holder, and the screen shows the funding effect (SLC change of circumstances, fee liability) before it is confirmed. The last attendance date stays a separate, required field and is not limited.

**Rationale and evidence.** Back-dating moves fee liability and SLC entitlement, and can create overpayments, so a long back-date needs scrutiny. 30 days covers normal late paperwork. Not built (BL-216).

**Options rejected.** No limit: a silent route to change liability. Refusing beyond the limit: some back-dates are right (for example, a student who stopped attending months ago).

**Configuration point.** `statusCase.retrospectiveLimitDays` (default 30).

**Safe default and checklist item.** A-81: the limit from the institution's regulations, with transfer windows and maximum interruption length (BP-02 review L2).

**Consequences (engineering).** BL-216 (detail updated).

**Ratifiable by.** The academic registrar.

## SME-31: Who sees status-case reasons

**Question.** BP-02-009 OQ-1 (Q4): who may see the reason for a withdrawal, interruption or suspension?

**Role.** Data protection officer, with the academic registrar.

**Kind.** Product decision.

**Decision.**
- **Reason category:** registry staff, the decider and the assessors on that case.
- **Free-text notes:** registry staff, the decider and the academic assessor on that case. Finance and compliance assessors do not see them.
- **Finance:** status, dates and last attendance.
- **Compliance (`regulatory-officer`):** status, dates, reason category and the UKVI report row.
- **Personal tutors:** status and dates for their own tutees only.
- Every read of a case is audited.

**Rationale and evidence.** A reason category such as "health" is special-category data (Art. 9). `status-case:read` is held by six roles including `personal-tutor`, with no tutee scoping (`permissions.ts` line 113; BL-221). This is the reviewer's proposal, narrowed for notes because finance needs dates, not reasons.

**Options rejected.** The proposal as written (notes to every assessor): it gives finance health detail it does not need.

**Configuration point.** None; tutor relationships come from the tutee assignment.

**Consequences (engineering).** BL-221 (detail updated).

**Ratifiable by.** The DPO.

## SME-32: An off-portal contact attempt before non-registration

**Question.** BP-02-011 review Q7 (F6): must one contact attempt be off the portal?

**Role.** Academic registrar.

**Kind.** Product decision.

**Decision.** Yes. Of the attempts counted (D-9: at least two, over at least 14 days), at least one goes by personal email or post to the home or term address, with its endpoint category recorded. The final notice states the date after which the withdrawal will be decided. A case cannot reach decision without both.

**Rationale and evidence.** A student who has not registered may no longer use the portal or institutional email, so portal-only contact can fail to reach them. The review's evidence set (BP-02-011 Q3) already records the endpoint category, not the address. Today the floor is 0 attempts (BL-185).

**Options rejected.** Any channel: portal-only notices to a lapsed student are not fair notice.

**Configuration point.** None for the rule; the number of attempts and notice days are configurable above the floor.

**Consequences (engineering).** BL-548, building on BL-185.

**Ratifiable by.** The academic registrar.

## SME-33: What each restriction type stops

**Question.** BP-08 review P-1 (BL-482).

**Role.** Data protection officer.

**Kind.** Product decision.

**Decision.**
- **`processing-paused`** (Art. 18): the data is stored; no outbound flow, communication or rule run uses it. Outbound flows are **blocked by default** and released one flow at a time only when the DPO records an Art. 18(2) ground on the restriction (consent, legal claims, protection of another's rights, or important public interest, for example a statutory duty to report to UKVI). Always allowed: storage, the rights case, communications about the request itself, security and audit processing, and the student's own portal access. Recipients are told (Art. 19), and the student is told before it is lifted.
- **`no-marketing`:** stops communications whose template purpose is `marketing`. Templates must carry a purpose.
- **`no-automated-decision`:** any rule outcome that would take effect without a person becomes a task for a person to decide.

**Rationale and evidence.** The ICO's guidance (updated 24 November 2026) says a restricted record may be stored, other processing needs consent or an Art. 18(2) exception, systems must stop further processing and show the restriction, and the individual must be told before it is lifted. The codes exist (`packages/db/src/schema/rights.ts` line 70) but nothing enforces them (BL-285). Blocking by default with DPO-released flows is fail-closed and keeps statutory duties possible.

**Options rejected.** Allow statutory flows by default: the DPO, not the product, must judge the Art. 18(2) ground.

**Configuration point.** The released flows, per restriction, by the DPO.

**Consequences (engineering).** BL-285 (detail updated); BL-549 for the template purpose. BL-482 closes as decided.

**Ratifiable by.** The DPO.

## SME-34: A records-manager role for disposal approval

**Question.** BP-08 review P-2.

**Role.** Data protection officer, with the records manager.

**Kind.** Product decision; organisation fact (holders, A-41).

**Decision.** Add a role `records-manager` that holds `retention:approve`. `dpo` keeps `retention:enforce` (prepare, execute) and `retention:approve`. The built rule that the preparer never approves stands.

**Rationale and evidence.** Today both are `dpo` only (`permissions.ts` lines 233 and 235), so an institution with one DPO cannot dispose lawfully with two people. The records manager owns the retention schedule (BP-08-005).

**Options rejected.** Remove `retention:approve` from `dpo`: forces every institution to have a records manager.

**Consequences (engineering).** BL-550: the role, the permission, realm and role-matrix test.

**Ratifiable by.** The DPO and the records manager.

## SME-35: How long a rights-request case is kept

**Question.** BP-08 review P-3.

**Role.** Data protection officer.

**Kind.** Product decision; the institution may vary it (A-40).

**Decision.** The case, its search manifest, decision and dates are kept for 6 years after closure, then deleted through the disposal plan. The disclosure bundle is not in the SRS and follows the casework store's schedule (A-39). An open complaint to the ICO or a claim holds the case.

**Rationale and evidence.** 6 years covers the limitation period for a claim (Limitation Act 1980 s.5) and Scotland's 5-year prescription. The case holds the evidence that the request was answered lawfully.

**Options rejected.** 1 year: too short to defend a claim.

**Configuration point.** The retention class for rights-request cases (default 72 months).

**Consequences (engineering).** BL-551: the record class and its sweep (with BL-478).

**Ratifiable by.** The DPO.

## SME-36: Who may flag an identity check as fraudulent (D-6)

**Question.** D-6: who may mark a check fraud-flagged?

**Role.** Head of admissions, with the DPO.

**Kind.** Product decision; organisation fact (holders and the Art. 10 condition, A-52).

**Decision.** A new permission `identity-verification:flag-fraud`, held by no role by default. Flagging needs a reason code; clearing a flag needs a different holder. Inbound verification results that carry a fraud flag are stored as received but do not take effect until a holder confirms them.

**Rationale and evidence.** Today the flag is set through the `student:write` completion route (BL-188; `apps/api/src/platform/students/service.ts` line 1045). A fraud flag is close to criminal-offence data (Art. 10) and has serious effects, so it needs a narrow, named holder.

**Options rejected.** Give it to `registry-administrator`: too wide for Art. 10 data.

**Safe default and checklist item.** A-52 (existing).

**Consequences (engineering).** BL-188 (detail updated).

**Ratifiable by.** The head of admissions and the DPO.

## SME-37: Bulk UCAS confirmation (D-15)

**Question.** D-15: bulk-confirm.

**Role.** Head of admissions.

**Kind.** Product decision; organisation fact (holders, A-82).

**Decision.** A new permission `ucas-confirmation:bulk`, held by no role by default. A bulk run takes only applicants whose every condition the matcher found met, never near-misses or changed-course offers. It shows a preview with the count, and records the run. Single confirmations (`offer:decide`) are unaffected.

**Rationale and evidence.** One action that confirms hundreds of places on results day needs a narrow holder. Individual confirmation still works, so fail-closed does not stop Confirmation. BL-498 tracks it.

**Options rejected.** Allow every `offer:decide` holder to bulk-confirm: too wide for an irreversible step.

**Safe default and checklist item.** A-82: who holds it, before Confirmation.

**Consequences (engineering).** BL-498 (detail updated).

**Ratifiable by.** The head of admissions.

## SME-38: Account grace periods and open cases (D-19)

**Question.** D-19: grace periods after leaving, and whether open cases keep access.

**Role.** Academic registrar, with the IT services owner.

**Kind.** Product decision; organisation fact (alumni email, A-61).

**Decision.** 90 days after the closure decision for both withdrawn and graduated students. While an academic appeal, complaint or ombudsman case (OIA, SPSO or NIPSO) is open, the account is kept at `limited` (portal and email, no VLE or library) until 30 days after the case closes.

**Rationale and evidence.** Today 30 days withdrawn and 90 graduated, with no hold (`apps/api/src/platform/delivery/producers/access.ts` line 33; BL-186). A withdrawn student is the one most likely to appeal, and needs their documents and correspondence to do it. The OIA accepts complaints up to 12 months after the Completion of Procedures letter (Rule 8), so the hold follows the case, not a fixed period.

**Options rejected.** 30 days for withdrawn: shorter than most appeal routes.

**Configuration point.** `access.graceDays.withdrawn` and `access.graceDays.graduated` (default 90 each).

**Safe default and checklist item.** A-61 (amended).

**Consequences (engineering).** BL-186 (detail updated).

**Ratifiable by.** The academic registrar.

## SME-39: One master per curriculum object type (D-22)

**Question.** D-22: which system masters each curriculum object type, until the institution says.

**Role.** Head of quality.

**Kind.** Product decision; organisation fact (which system, A-64).

**Decision.** Every type defaults to `srs`. An inbound publication item for a type not set to `curriculum-system` is classified invalid ("mastered by the SRS") and not applied. Direct writes to a `curriculum-system` type are refused (built). So each type has exactly one writer.

**Rationale and evidence.** Today direct writes are refused for `curriculum-system` types (`apps/api/src/app.ts` line 355), but publications are applied for any type (`masteredBy` has no other caller; `apps/api/src/platform/curriculum/publication-service.ts` line 254). So by default both systems write, which is the two-master problem D-22 rule 5 meant to prevent.

**Options rejected.** Default `curriculum-system` once a feed exists: guessing which types the feed owns.

**Configuration point.** `curriculum.masteredBy.<type>`.

**Safe default and checklist item.** A-64 (amended).

**Consequences (engineering).** BL-552: refuse inbound items for SRS-mastered types.

**Ratifiable by.** The head of quality.

## SME-40: Timetable staleness (D-24)

**Question.** D-24: when is the applied timetable stale?

**Role.** Head of timetabling.

**Kind.** Product decision.

**Decision.** 24 hours while a module selection window for the period is open; 168 hours otherwise.

**Rationale and evidence.** Clash checks during selection depend on a current timetable; outside a window a weekly update is normal. Today a single 168-hour value (`apps/api/src/platform/timetabling/timetable-service.ts` line 216).

**Configuration point.** `timetabling.staleAfterHours` (168) and `timetabling.staleAfterHoursDuringSelection` (24).

**Safe default and checklist item.** A-65 (amended).

**Consequences (engineering).** BL-553.

**Ratifiable by.** The head of timetabling.

## SME-41: Module selection window enforcement (D-29)

**Question.** D-29: what happens when no window applies to a student?

**Role.** Academic registrar.

**Kind.** Product decision; organisation fact (dates, A-67).

**Decision.** New default `required-once-configured`: if the period has no window at all, submissions are open (as today); once the period has any window, a student with no applicable window cannot submit, and is told to contact the registry. `when-configured` and `required` stay available.

**Rationale and evidence.** Today `when-configured` is the default (`apps/api/src/platform/module-selection/window-service.ts` line 130): a student outside every configured scope can submit at any time while their peers are bound by dates. That is unfair between students, and usually means the registry forgot a scope.

**Configuration point.** `moduleSelection.windowEnforcement`.

**Consequences (engineering).** BL-554.

**Ratifiable by.** The academic registrar.

## SME-42: Who approves rule exceptions (D-33)

**Question.** D-33: who approves each rule's exceptions?

**Role.** Head of quality.

**Kind.** Product decision; organisation fact (holders, A-83).

**Decision.** One approval permission per rule family (credit, level, diet, joint-honours balance, prerequisite, RPL), each initially held by `programme-approver` only. `registry-administrator` keeps `academic-exception:propose` but no longer approves. A joint-honours balance exception needs both subjects' approvers. The proposer never approves.

**Rationale and evidence.** Today one permission, held by `programme-approver` and `registry-administrator` (`permissions.ts` line 127). An exception to an academic rule is an academic judgement. BL-501 tracks it.

**Options rejected.** One permission for all: an RPL exception and a prerequisite waiver need different expertise.

**Safe default and checklist item.** A-83: which staff hold each family.

**Consequences (engineering).** BL-501 (detail updated).

**Ratifiable by.** The head of quality.

## SME-43: Student acceptance before the adjustment hand-off (P-10)

**Question.** Adjustments review P-10 (C3, BL-241).

**Role.** Head of disability services.

**Kind.** Product decision; organisation fact (which local types are assessment-affecting, A-84).

**Decision.**
- Adjustment types carry a value-set attribute `assessmentAffecting`. For those (exam arrangements, alternative assessment), the hand-off to targets waits for the student's acceptance.
- For other types, the hand-off proceeds unless the student declines within 5 working days.
- A reminder goes at 3 working days. If an assessment-affecting adjustment is not accepted 10 working days before the relevant exam-entry deadline, the adviser gets a task to contact the student.
- Acceptance also records the student's agreement to share the type and scope with the named targets.

**Rationale and evidence.** The student must agree to arrangements that change how they are assessed. For other support, waiting would put the delay on the student, contrary to the anticipatory duty (Equality Act 2010 s.20, Sch. 13).

**Configuration point.** The 5-day period (`adjustments.acceptance.deemedAfterWorkingDays`) and the attribute per type.

**Safe default and checklist item.** A-84: the institution confirms the attribute on its local types. Until then the seeded types carry the product's classification.

**Consequences (engineering).** BL-241 (detail updated).

**Ratifiable by.** The head of disability services.

## SME-44: Interim adjustment expiry (P-11)

**Question.** Adjustments review P-11 (C4, BL-245).

**Role.** Head of disability services.

**Kind.** Product decision.

**Decision.** An interim adjustment expires 8 weeks after approval. The adviser may renew it once for another 8 weeks. The student and adviser are told 10 working days before it ends. It never ends during a scheduled assessment period it covers; it ends the day after.

**Rationale and evidence.** 8 weeks covers a typical wait for a needs assessment. A single renewal stops interim becoming permanent without full assessment. No interim type exists yet.

**Configuration point.** `adjustments.interim.weeks` (8) and renewals (1).

**Consequences (engineering).** BL-245 (detail updated).

**Ratifiable by.** The head of disability services.

## SME-45: Beta scope

**Question.** Four-nation review Q-1: which nations and provider types the product serves at Beta.

**Role.** Product owner's regulatory adviser (England, Scotland, Wales and Northern Ireland regulation).

**Kind.** Product decision; organisation fact (each tenant's jurisdiction, A-85).

**Decision.** At Beta, a production tenant must be an English provider registered with the OfS in the Approved or Approved (fee cap) category: universities and alternative providers. Out of scope until the review's conditions are met for each: Scottish (C2), Welsh (C3) and Northern Irish providers; lead providers with franchised or subcontracted provision (C4, E10); FE colleges with HE (ILR); apprenticeships. Demo tenants are not limited.

**Rationale and evidence.** The review's C1 to C4: only `calendar.division` is nation-aware, there are no SCQF levels, no Welsh-language service, no delivery-partner model, and OfS pages show to every tenant. Serving outside the scope would produce wrong statutory data or breach statutory language duties.

**Configuration point.** The tenant's jurisdiction (BL-303). An out-of-scope production tenant needs a recorded product-owner decision.

**Safe default and checklist item.** A-85: nation, regulators, provider type and OfS category. Until BL-303 is built, provisioning a production tenant requires an England-and-OfS declaration.

**Consequences (engineering).** BL-555: the provisioning guard, until BL-303.

**Ratifiable by.** The product owner.

## SME-46: EC and adjustment evidence retention (DPO)

**Question.** BP-04 review: how long EC evidence and narrative are kept (A-25). With it, the adjustments review P-3.

**Role.** Data protection officer (delegate).

**Kind.** Product decision (the default periods); organisation fact (its schedule, A-25, A-86).

**Decision.**
- **EC claims:** the narrative and supporting evidence are erased 1 year after the decision is final. "Final" means the decision, any review and the board that applied it are all complete. They are held while an appeal, complaint, ombudsman case or claim is open. The case record (outcome, scope, dates, decider, reason codes and the student-facing reason) is kept until 6 years after the end of the student's last enrolment. Core keeps the outcome with the student record.
- **Adjustment cases (P-3):** third-party medical evidence is erased 1 year after the case decision, unless the student asks for it to be kept for future applications. The case narrative and needs assessment are erased 6 years after the end of the student's last enrolment. A tombstone (outcome, dates, case id) stays for the life of the core adjustment.
- **The process:** these periods make records eligible for a disposal plan. Nothing is erased until two people approve the plan (BL-284, BL-327). The institution's schedule overrides them.

**Rationale and evidence.**
- This is health data (Art. 9). Keeping it with no disposal, the current safe default in A-25, breaches storage limitation (Art. 5(1)(e)).
- An EC claim is about a past event that has been decided and applied. After a year, every internal route has closed. A later OIA complaint (Rule 8: 12 months from the Completion of Procedures letter) opens a hold, and the decision record is enough to defend a claim.
- Adjustments support continuing entitlement and returning students, so the narrative is kept longer.
- Institutional schedules based on Jisc vary from "until graduation" to "end of relationship plus 6 years". This applies the shorter period to the most sensitive content and the longer to the decision record.
- BL-242 builds the erasure.

**Options rejected.** End of relationship plus 6 years for everything: keeps clinical letters for a decade. Keeping it until the institution sets a period: indefinite by default.

**Configuration point.** The retention classes for EC narrative and evidence, the EC case record, adjustment evidence and the adjustment narrative.

**Safe default and checklist item.** A-25 (amended) and A-86 (adjustment evidence periods).

**Consequences (engineering).** BL-242 (detail updated).

**Ratifiable by.** The DPO, with the records manager and the head of disability services.

## SME-47: EC and misconduct indicators for external examiners (DPO)

**Question.** BP-05-007 OQ-3: should `exam-board:read` show EC and misconduct indicators to external examiners?

**Role.** Data protection officer (delegate).

**Kind.** Product decision (DPO delegate); organisation fact (whether to show names, A-87).

**Decision.** External examiners see indicators only, and only for candidates on boards in their appointment (BL-267):
- **EC:** that approved EC applies, with its outcome code and the modules affected.
- **Misconduct:** that a finding exists, with its penalty code and effect.
- **Never shown:** narrative, evidence, allegation, case reference, decider, or a misconduct case that is open or not upheld.
- Candidates are shown by student number. Names are hidden unless the tenant sets `examBoard.externalView.showNames`.

**Rationale and evidence.**
- An external examiner must see why a mark or classification differs from the raw calculation to judge whether standards and fairness hold, so the indicator is necessary. The detail is not (ADR-017).
- An open allegation is not a finding, and showing it to someone outside the institution is unfair.
- Today `external-examiner` holds `exam-board:read` with tenant-wide student, enrolment and mark reads (`permissions.ts` lines 62, 66, 69 and 71). The pack holds EC `outcomeCode` and `determinationDate` and misconduct `caseReference`, `caseStatusCode` and `penaltyCode`, with legal names (`apps/api/src/platform/governance/board-service.ts` lines 671 to 711 and 968 to 995).

**Options rejected.** No indicators: the examiner cannot judge the board's decisions. Internal members' view: discloses case references and open cases.

**Configuration point.** `examBoard.externalView.showNames` (default `false`).

**Safe default and checklist item.** A-87: whether the institution's external examining policy shows names to externals.

**Consequences (engineering).** BL-556: the external-examiner pack view. BL-267 (detail updated).

**Ratifiable by.** The DPO, with the academic standards committee.

## Backlog

- **New rows:** BL-543 to BL-556 (implementation) and BL-557 (the architecture decisions).
- **Rows whose detail now carries the decision:** BL-180, BL-181, BL-185, BL-186, BL-188, BL-206, BL-209, BL-216, BL-221, BL-241, BL-242, BL-245, BL-254, BL-261, BL-267, BL-285, BL-303, BL-436, BL-448, BL-454 (raised to P2), BL-467, BL-498 and BL-501.
- **BL-189** is retyped from Decision to Improvement and reopened for engineering.
- **BL-482** (P-1 to P-3) and **BL-507** are closed as decided.

## Not decided here

- **BL-212, how future-dated and retrospective changes are stored and read** (BP-02-006 to 009 review Q8). This is an architectural position on the bitemporal model (ADR-013): refuse future dates and apply them on the day, or keep valid-time-split current rows and read as at today. It is for the enterprise solutions architect. SME-30 sets the limit on how far back, which does not depend on it.
- **BL-009, a transactional outbox for domain events** (BP-02-010 OQ-7, F8). This is an architectural position on event delivery guarantees. It is for the enterprise solutions architect. Until it is decided, no adapter may depend on `srs.student.re-enrolled` alone (the review's interim rule). *Decided by ADR-038. The interim rule lifted on 2026-11-30 (BL-572): `srs.student.re-enrolled` is saved in the confirmation's transaction through the event outbox, and the outbox guards pass.*
- Both are tracked in BL-557, a Decision row assigned to Architecture and awaiting the enterprise solutions architect. BL-507 is closed as Done.
- **Each institution's facts:** in the adoption checklist (A-75 to A-87, and the amended A-16, A-25, A-34, A-47, A-61, A-64, A-65).
- **No decision here needs a professional's judgement on an individual case.** An `ec-decision-maker` still decides each claim, a board each candidate, and the DPO each restriction's released flows (SME-33).

## Reversibility

All cheap. Each is a default, a permission row, a value-set attribute, a retention class or a guard. The two that remove holders (SME-23 and SME-42) stop work until the institution names people; that is intended, and adding a role back is a one-line change.
