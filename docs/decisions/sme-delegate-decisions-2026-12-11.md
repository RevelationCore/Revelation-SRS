# SME Delegate Decisions, 2026-12-11

> Status: Decided (2026-12-11; SME-71 added 2026-12-12); open to ratification
> Date: 2026-12-11
> Context: SME-69: BL-281, from the BP-06 pre-review (G7) and delegate review (G7, N06-2, condition C6: "Its qualification must be valid for the programme and the outcome"): which qualification may be conferred on a research completion. Separation of duties and the conferment authority are already decided ([SME-23](sme-delegate-decisions-2026-11-28.md#sme-23-who-confers-awards)) and are not revisited. SME-70: BL-468, from the BP-04 delegate review (N1, condition C2: "An engagement policy cannot be approved by its author"): which roles approve an engagement policy. SME-71 (added 2026-12-12): BL-250, from the BP-04 pre-review (F3) and delegate review (C1): the Student-route limit on an engagement policy's intervention period.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-69 to SME-71, continuing [SME-68](sme-delegate-decisions-2026-12-05.md).

Roles taken: UK HE academic registrar; head of a doctoral college (research degree regulations and quality) for SME-69; UKVI Student-route compliance lead, with the information security lead, for SME-70; UKVI Student-route compliance lead for SME-71.

Work may proceed before ratification. New checklist items: A-101, A-102, A-103; A-31 amended.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation`, working tree, 2026-12-11: `apps/api/src/platform/pgr/completion-service.ts` (`COMPLETABLE_OUTCOMES` line 24; `openCompletionCase` checks the outcome and corrections; `conferAward` passes `input.qualificationCode` through unchecked); `apps/api/src/platform/progression/award-service.ts` (`conferResearchAward` from line 299 writes `qualificationCode` as given, `classificationCode: 'pass'`); `packages/db/src/schema/catalogue.ts` (`programme.qualificationTypeCode`, `programme.fheqLevel`, no award mapping); `packages/db/src/schema/value-sets.ts` (`value_set_member.source_metadata` jsonb, already used for member attributes by `case-deadline-service.ts` and `right-to-study-service.ts`); `apps/api/src/platform/value-sets/service.ts` (tenant extension members are written with no `source_metadata`); `packages/db/migrations/0000_baseline.sql` (`hesa-qualification-type` "key subset": `100` covers every research doctorate; no research master's code); `packages/demo-data/src/scenarios/pgr-lifecycle.ts` (PGR programme at `fheqLevel: 8`, award `'PhD'`) | All |
| QAA, [Characteristics Statement: Doctoral Degree](https://www.qaa.ac.uk/docs/qaa/quality-code/doctoral-degree-characteristics-statement-2020.pdf) | September 2020 edition (search summary read 2026-12-11): doctorates, including professional and practice-based doctorates, at FHEQ level 8 / SCQF 12; research master's (MPhil, MRes) out of scope except within a doctoral programme | Members and levels |
| OfS, [Sector-recognised standards](https://www.officeforstudents.org.uk/media/6813/sector-recognised-standards.pdf) | Current version (search summary read 2026-12-11): research master's degrees (MRes, MPhil) at level 7, not typically credit rated | Members and levels |
| QAA, Frameworks for Higher Education Qualifications of UK Degree-Awarding Bodies, second edition | February 2024 (as read for SME-55): FHEQ levels 4 to 8; FQHEIS tied to SCQF 7 to 12 | `scqfLevel` attribute |
| University regulations naming an MPhil as an outcome of a PhD examination (for example [Nottingham Trent](https://www.ntu.ac.uk/about-us/teaching/academic-development-and-quality/quality-management/quality-handbook/section-4-postgraduate-taught-and-research-awards-requirements)) | Search summary read 2026-12-11 | Lower award |
| Code (SME-70) | Same working tree, 2026-12-11: `packages/domain/src/permissions.ts` lines 264-265 (`engagement:policy:read`: engagement-officer, registry-administrator, tenant-administrator; `engagement:policy:manage`: tenant-administrator) and line 209 (`cas:approve`: regulatory-officer); `modules/attendance/src/services/engagement-policy-service.ts` lines 64-95 (`createPolicy` accepts `statusCode: 'approved'` and sets `approvedBy` to the creating actor) and 225-229 (only `approved` versions are evaluated); `modules/attendance/src/routes/engagement.ts` lines 300-313; `apps/admin/src/pages/EngagementPage.tsx` (policy tab gated on `engagement:policy:read` / `:manage`); `packages/demo-data/src/generators/engagement.ts` line 179 (demo inserts its policy directly) | SME-70 |
| [BP-04 delegate review](../business-processes/delegate-reviews/review-bp-04-001-006.md) | 2026-11-28: N1, C1, C2, F3; names the UKVI compliance lead as checker for C1 and C2 | SME-70 |
| Home Office, [Student sponsor guidance](https://www.gov.uk/government/publications/student-sponsor-guidance), Document 2: Sponsorship duties | Collection page checked 2026-12-11; content as read by the delegate review and A-31 (10/2026), including the academic engagement policy duty and s.7.27 (intervention within 60 days, 30 for remote study) | SME-70 |
| Code (SME-71) | Working tree, 2026-12-12: `modules/attendance/src/services/engagement-policy-service.ts` (`createPolicy` lines 66-101 checks only positive integers and the rate; `approvePolicy` lines 109-135 checks status and author only; `evidenceWindow.durationDays`, `reviewDeadline.durationDays`, `applicability` stored as given); `modules/attendance/src/db/schema/policy.ts` (`applicability` jsonb, no keys); `modules/attendance/src/routes/engagement.ts` lines 294-310 (`applicability: Type.Optional(JsonObjectSchema)`); evaluation takes an explicit `policyVersionId` and never reads `applicability`; `packages/demo-data/src/generators/engagement.ts` line 184 (demo policy 14 + 5 days, `{ scope, ukWide }`); `apps/admin/src/pages/EngagementPage.tsx` line 157 (admin form drafts 14 + 5 days, no applicability); existing guidance-version strings in `apps/api/src/platform/regulatory/cas-case-service.ts` tests (`'Student sponsor guidance 10/2026'`) | SME-71 |
| [BP-04 pre-review](../business-processes/pre-reviews/pre-review-bp-04-001-006.md) | 2026-11-21: F3 and the variants table (Student route HEP: 60 days, 30 remote, PGR excluded, s.7.24-7.28) | SME-71 |
| Home Office, [Student Sponsor Guidance, Document 2: Sponsorship duties](https://assets.publishing.service.gov.uk/media/6ac8b9a9ab368efeb4c9342e/Student_Sponsor_Guidance_Doc_2_Final.pdf) | Version 10/2026 PDF downloaded 2026-12-12; its text could not be extracted in the delegate's environment, so the paragraph content (s.7.19-7.20, s.7.27: intervention within 60 calendar days, 30 for remote delivery, recognised vacations and PGR excluded) is as quoted by the pre-review and delegate review, and corroborated by institutional policies that quote the same rule ([Leicester](https://le.ac.uk/-/media/uol/docs/policies/regulations/engagement-monitoring/international-sponsored-students.pdf): "must not exceed 60 calendar days ... excluding postgraduate research and doctoral students"; [Bath](https://www.bath.ac.uk/guides/academic-engagement-monitoring-for-student-visa-holders/)). The ratifier should check the figures against the current Document 2 | SME-71 |
| `docs/business-processes/terminology-and-conventions.md` | Working tree, line 40: "UKVI Compliance Officer" is a human institutional role | SME-70: mapping it to `regulatory-officer`, the role that alone holds `cas:prepare` and `cas:approve` |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-69 | Which qualification may be conferred on a research completion | The qualification is the programme's configured research award, from a new platform value set `award-qualification-code` whose members carry FHEQ level and route. It must be active, of route `research`, and at the programme's FHEQ level; the outcome must still be a completable pass. Anything missing refuses. A lower award (for example MPhil on a PhD) is refused until a new outcome is built (backlog) | Product decision; organisation fact (A-101) |
| SME-70 | Who approves an engagement policy version, and who drafts it | `engagement:policy:approve` is held by `regulatory-officer` only; `engagement:policy:manage` (draft) by `registry-administrator` and `tenant-administrator`; `regulatory-officer` gains `engagement:policy:read`. The approver may never be the draft's author | Product decision; organisation fact (A-102) |
| SME-71 | The Student-route limit on an engagement policy | `evidenceWindowDays + reviewDeadlineDays` may not exceed 60 (30 where delivery is remote, mixed or undeclared) unless the policy declares `studentRoute: 'excluded'` or `studyType: 'research'`. Three structured `applicability` keys; limits and guidance version fixed in code; the check result stamped as `applicability.sponsorGuidanceCheck`; refused (422) at create and at approve, no override | Product decision; organisation fact (A-103) |

## SME-69: Which qualification may be conferred on a research completion

Decided by the AI SME delegate (role: UK HE academic registrar, with the head of a doctoral college) on 2026-12-11, under the product owner's delegation. Ratifiable by: PGR Director (the delegate review's named checker for C6), or the Academic Registrar.

- **Question.** BL-281; pre-review G7 ("derive or validate the qualification from the programme and the outcome"); delegate review C6 and N06-2. Today `CompletionService.conferAward` accepts any text as `qualificationCode`, so a PhD candidate could be given an EdD, or an MPhil candidate a PhD.
- **Kind.** Product decision. Which research awards an institution makes, and which programme leads to which award, is an organisation fact (A-101).
- **Decision.**
  1. **Value set.** Add platform value set `award-qualification-code` (source `srs-internal`, `isExtensible: true`, `allowsTenantHide: true`), with field mappings `award.qualification_code` and `programme.research_award_qualification_code`. Each member's `source_metadata` carries `fheqLevel` (7 or 8), `scqfLevel` (11 or 12) and `route` (`research`; `taught` reserved for the taught follow-up). Seeded members (code, label, FHEQ, SCQF):
     - `phd` PhD, 8, 12; `dphil` DPhil, 8, 12; `md-res` MD (Res), 8, 12; `edd` EdD, 8, 12; `dba` DBA, 8, 12; `dclinpsy` DClinPsy, 8, 12; `engd` EngD, 8, 12; `dprof` DProf, 8, 12;
     - `mphil` MPhil, 7, 11; `mres` MRes, 7, 11; `msc-res` MSc by Research, 7, 11; `ma-res` MA by Research, 7, 11.
     - Higher doctorates (DSc, DLitt, LLD) are not seeded: they are not conferred on a candidature completion.
  2. **Programme mapping.** The programme (bitemporal, so each cohort keeps its regulations) gains a nullable `researchAwardQualificationCode`. Saving a value is refused unless it is a selectable member of route `research` and the programme's `fheqLevel` equals the member's `fheqLevel`. How it is stored (column or programme rule) is for engineering; the policy is one named research award per programme version.
  3. **Conferral.** The conferred qualification is taken from the programme version in effect for the enrolment at conferral. `qualificationCode` in the request becomes optional; if supplied, it must equal the programme's. `conferResearchAward` refuses (422, `ValidationError`, with a reason code) when:
     - the enrolment has no programme (`research-award-no-programme`);
     - the programme has no `researchAwardQualificationCode` (`research-award-not-configured`);
     - the code is not a currently selectable member for the tenant (inactive, retired or hidden), or its `route` is not `research` (`research-award-invalid-qualification`);
     - the member has no `fheqLevel`, the programme has no `fheqLevel`, or the two differ (`research-award-level-mismatch`);
     - a supplied `qualificationCode` differs from the programme's (`research-award-qualification-mismatch`);
     - the examination case's latest ratified outcome is not `pass`, `pass-minor-corrections` or `pass-major-corrections` (`research-award-outcome-not-completable`). This repeats the check `openCompletionCase` makes, because a later outcome can be recorded after the case opens.
  4. **Tenant extension.** An institution may add its own research qualifications (for example a named professional doctorate) to the set. A tenant member is usable for conferral only if it carries `fheqLevel` and `route`; until the value-set service lets tenants set those attributes, tenant members have none and are refused by rule 3.
  5. **Lower award.** Not added now. A lower award (MPhil or a research master's on a doctoral candidature) is refused by the level rule until a new examination outcome is built (backlog line below). The SRS cannot record that award until then; the case waits at its ratified outcome.
- **Rationale and evidence.**
  - A programme is approved to lead to a named award; its programme specification names it. So the programme, not the person conferring, is the source of the qualification. This closes G7 without relying on the conferrer's care, and complements SME-23's separation of duties.
  - The level check is a second, cheap guard against a wrongly configured programme (an MPhil award on a level-8 programme). Levels follow the QAA doctoral statement and the OfS standards.
  - `hesa-qualification-type` cannot do the job: code `100` covers every doctorate and there is no research master's code.
  - `source_metadata` attributes are an established pattern in this codebase, so no schema change is needed for the value set itself.
  - Every missing fact refuses, because a wrong qualification on an append-only award and a signed certificate is costly to undo; a refused conferral costs a configuration step.
  - The lower-award outcome needs more than a code: the examiners' recommendation must name the lower qualification, the programme must list the lower awards it permits, and corrections may apply. That is examination design, larger than BL-281 (size S).
- **Options rejected.**
  - *Value set plus level match only, no programme mapping:* still lets an EdD be conferred on a PhD programme (both level 8).
  - *Free text with a warning:* does not meet C6.
  - *Derive from `qualificationTypeCode`:* the HESA code does not distinguish PhD from EdD or MPhil from MRes.
  - *Fall back to `phd` when the programme is not configured:* guesses an institution fact.
  - *Add the lower-award outcome now:* too large for BL-281; it should be designed with examiners' recommendations.
- **Configuration point.** The programme's research award (programme maintenance, audited, bitemporal); the institution's additions to and hiding of `award-qualification-code` members. Neither may bypass the level or route rules.
- **Safe default and adoption checklist.** No programme has a research award configured, so no research award can be conferred until A-101 is supplied. Demo data configures its own PGR programme (`phd`).
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-281 (refined): seed `award-qualification-code`; add `programme.researchAwardQualificationCode` with its save-time check; apply the six refusals in `conferResearchAward`; make `qualificationCode` optional in the conferral request; update `pgr-completion.int.test.ts` and the `pgr-lifecycle` demo scenario to `phd`. Defect, PGR, P1, S.
  - New: research award on the programme screen in admin (picker from the value set, filtered to `route = research` and the programme's level). Feature, Catalogue / admin UI, P2, S.
  - New: tenant value-set extensions may carry the attributes a set declares (here `fheqLevel`, `scqfLevel`, `route`), validated against a per-set attribute schema. Feature, Value sets, P2, S.
  - New: examination outcome "award of a lower degree", naming the lower qualification, checked against a programme list of permitted lower research awards at a lower FHEQ level, with corrections allowed. Feature, PGR, P2, M.
  - New: taught awards use `award-qualification-code` with `route = taught` (replaces free-text `BSc`, `MEng`), with the programme's named award checked at conferment. Feature, Progression, P3, M.
- **Ratification.** Work may proceed before ratification.

## SME-70: Who approves an engagement policy

Decided by the AI SME delegate (role: UKVI Student-route compliance lead, with the information security lead) on 2026-12-11, under the product owner's delegation. Ratifiable by: the Academic Registrar, with the institution's UKVI compliance lead (the delegate review's named checker for C2).

- **Question.** BL-468; BP-04 delegate review N1 and condition C2. Today the creator of a policy version may create it as `approved`, and is recorded as its approver. The policy's thresholds decide who is flagged at risk, which feeds Student-route reporting and withdrawal, so one person can set and approve them. Engineering will add `engagement:policy:approve` and `POST /engagement/policies/:policyVersionId/approve`, refusing (403, separation of duties) the draft's author. Which roles hold the new permission, and does `engagement:policy:manage` change?
- **Kind.** Product decision (default role mapping). Which named people hold the roles is an organisation fact (A-102).
- **Decision.**
  1. `engagement:policy:approve`: `regulatory-officer` only.
  2. `engagement:policy:manage` (create a draft version): `registry-administrator` and `tenant-administrator` (adds `registry-administrator`). Create always makes a `draft`; `statusCode` is no longer accepted on create, or a value other than `draft` is refused (422).
  3. `engagement:policy:read`: add `regulatory-officer`, so the approver can see what it approves.
  4. Approval is refused (403) when the approver is the draft's `actorId`, whatever roles that person holds, and (422) when the version is not `draft`. The C1 limits (BL-250: 60 days, 30 remote, guidance version recorded) are checked at approval, not only at drafting. An approved version is not edited; a change is a new draft.
  5. No role holds both `manage` and `approve` by default. The service check, not the role split, is the control: one person granted both roles still cannot approve their own draft.
- **Rationale and evidence.**
  - The policy is an academic policy owned by the registry, but its thresholds are where an institution most often fails its sponsor duty (Document 2, academic engagement policy; s.7.27). The independent check C2 asks for is a compliance check, and `regulatory-officer` is the product's compliance role: it alone prepares and approves CAS requests (`permissions.ts` lines 208-209), and A-31 already gives the UKVI compliance lead the threshold check.
  - `registry-administrator` drafts because the registry writes and maintains the attendance and engagement policy; today only `tenant-administrator`, an IT configuration role, can, which leaves an academic policy in IT hands. `tenant-administrator` keeps drafting for initial set-up.
  - `tenant-administrator` does not approve: it configures the platform and could otherwise approve thresholds it entered under another account.
  - `engagement-officer` does not approve: it works the alerts and cases the thresholds produce, and holds `engagement:evaluation:run`; approving the rules that set its own caseload is a conflict.
  - `registry-administrator` does not approve: it is a broad, many-holder role and now drafts; leaving approval with it would make the second person a colleague in the same team holding the same role, which meets the letter of C2 but not its purpose.
  - Institutions with no sponsor licence still need an independent approver; `regulatory-officer` (statutory returns, HESA) is a suitable second line there too.
- **Options rejected.**
  - *Approve held by `registry-administrator` and `regulatory-officer`:* most registry staff could approve each other's drafts; weak independence.
  - *Approve held by `tenant-administrator`:* an IT role approving academic and compliance thresholds.
  - *New role `engagement-policy-approver`:* not needed; `regulatory-officer` fits and a new role adds a set-up step for no added control.
  - *Keep `manage` with `tenant-administrator` only:* the policy owner cannot draft.
  - *Allow self-approval when only one holder exists:* defeats C2.
- **Configuration point.** The role-to-person mapping in the identity provider. The permission-to-role mapping is a product default, not tenant-configurable; the author check cannot be switched off.
- **Safe default and adoption checklist.** Until the institution assigns `regulatory-officer` to someone other than the policy authors, no engagement policy version can be approved and so none is evaluated (only approved versions are). That is fail-closed and visible: the institution cannot go live with engagement monitoring until A-102 is done, which A-31 already requires before go-live.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-468 (refined): add `engagement:policy:approve` (`regulatory-officer`); add `registry-administrator` to `engagement:policy:manage` and `regulatory-officer` to `engagement:policy:read`; create always `draft`; approve route with author refusal (403) and non-draft refusal (422); audit event for approval; tests for self-approval refused, a second person approving, and a person holding both roles refused on their own draft. Improvement, Engagement, P1, S.
  - New: admin Engagement page policy tab shows drafts with an Approve action for `engagement:policy:approve` holders, hidden on the user's own drafts. Feature, Engagement / admin UI, P2, S.
  - New: report of existing approved engagement policy versions whose `approvedBy` equals `actorId` (approved by their author before BL-468), so the institution can re-approve them as new versions. Improvement, Engagement, P2, XS.
  - BL-250 (note): apply the C1 limits at approval as well as drafting. No new row.
- **Ratification.** Work may proceed before ratification.

## SME-71: The Student-route limit on an engagement policy

Decided by the AI SME delegate (role: UKVI Student-route compliance lead) on 2026-12-12, under the product owner's delegation. Ratifiable by: the institution's head of UKVI compliance (the delegate review's named checker for C1), with the Academic Registrar.

- **Question.** BL-250; pre-review F3; delegate review C1; SME-70 item 4. Sponsorship duties (10/2026) s.7.27: the maximum period of non-engagement before the sponsor intervenes is 60 calendar days, 30 for remote delivery, excluding recognised vacations and postgraduate research. Nothing stops a policy version allowing longer. Four sub-questions: which configured period is limited; how a policy declares Student-route and remote coverage; whether the limits are configurable and how the guidance version is recorded; what happens when a policy is over the limit.
- **Kind.** Product decision. Which of an institution's policies cover sponsored students, which are delivered remotely, and its provider type are organisation facts (A-103).
- **Decision.**
  1. **Period limited: `evidenceWindowDays + reviewDeadlineDays`** (the "intervention period"). In the worst case a student stops engaging at the start of an evidence window, the alert is raised when the window closes, and staff have `reviewDeadlineDays` to open an intervention. Their sum is the longest non-engagement a correctly run policy allows before intervention.
  2. **Three structured `applicability` keys**, validated on create (unknown values refused, 422). Other keys (for example the demo's `scope`) stay free-form.

     | Key | Type and allowed values | When absent |
     |---|---|---|
     | `studentRoute` | `'included'` or `'excluded'`: whether students sponsored on the Student route are monitored under this policy | `'included'` |
     | `deliveryMode` | `'in-person'`, `'remote'` or `'mixed'` | Treated as `'remote'` |
     | `studyType` | `'taught'`, `'research'` or `'all'` | `'all'` |

     The limit is 60 days when `deliveryMode` is `'in-person'`, and 30 days when it is `'remote'`, `'mixed'` or absent. A policy covering any remote students must meet the remote limit. No limit applies when `studentRoute` is `'excluded'`, or when `studyType` is `'research'` (the guidance excludes PGR; their engagement is evidenced through supervision contact points). The check is still run and recorded for these policies. A `'taught'` or `'all'` policy is never exempt.
  3. **Limits fixed in code, not per tenant.** They are a regulatory maximum, not a choice: an institution can already be stricter by choosing smaller numbers. The attendance module holds one constant, `STUDENT_ROUTE_ENGAGEMENT_LIMITS = { guidanceVersion: 'Student sponsor guidance 10/2026', maxInterventionDays: 60, maxRemoteInterventionDays: 30 }`. A new guidance version is a code change and a release. The guidance-version string matches the one the CAS eligibility checks already record.
  4. **The check result is recorded on the version** as a server-written key, `applicability.sponsorGuidanceCheck`: `{ guidanceVersion: string, result: 'within-limit' | 'exempt-research' | 'not-student-route', limitDays: number | null, interventionPeriodDays: number, checkedAt: ISO 8601 string }`. A client that supplies `sponsorGuidanceCheck` on create is refused (422). The key is written at create and rewritten at approve, so the approved version records the guidance it was approved against. There is no migration: it sits in the existing jsonb column.
  5. **Over the limit is refused (422), on create and on approve, with no override.** The message gives the intervention period, the limit, which rule set it (remote, mixed, undeclared or in-person) and the guidance version. Approval re-runs the check on the stored values, so a draft created before this change, or under an earlier guidance version, cannot be approved over the limit. Vacations are not deducted: the window is counted in calendar days including vacations, so the check is stricter than the guidance and never more lenient.
- **Rationale and evidence.**
  - Limiting only `evidenceWindowDays` would let a 55-day window with a 20-day review deadline pass, but intervention could come 75 days after the student stopped engaging, which breaches s.7.27. The sum is the measurable bound the policy controls.
  - Treating undeclared coverage as Student route and remote is fail-closed. An in-person policy needs only `deliveryMode: 'in-person'` to get 60 days. The admin form's 14 + 5 days and the demo's 14 + 5 days already pass under the 30-day limit, so nothing in the product breaks (`EngagementPage.tsx` line 157; `engagement.ts` demo line 184).
  - `'mixed'` gets the remote limit because a policy applies one window to everyone it covers. An institution wanting 60 days for its in-person students drafts a separate in-person policy.
  - Exempting only an explicit `'research'` policy follows the guidance's PGR exclusion without letting a taught cohort slip through by omission.
  - A tenant setting for the figures would allow a tenant to relax a legal maximum, with nothing gained, since stricter values are already possible.
  - No override: the duty has no discretion at policy level. Individual circumstances (authorised absence, interruption) are handled on the student's record and intervention case, not by a longer policy.
  - The `excluded` and `research` declarations are a way round the limit. SME-70 is the control: an independent `regulatory-officer` approves the version and sees its declarations and check result. Enforcing coverage at evaluation needs sponsorship and study-type facts the attendance module does not hold (backlog line below).
- **Options rejected.**
  - *Limit `evidenceWindowDays` alone:* lets the review deadline push intervention past 60 days.
  - *Undeclared coverage treated as not Student route / in-person:* fail-open; a policy that forgets to declare gets the laxer rule.
  - *A boolean `studentRoute`, or a combined `cohort` key:* booleans give no explicit way to mark "not declared", and one combined key cannot express remote research students.
  - *Per-tenant setting for 60/30:* lets a tenant relax a regulatory maximum.
  - *A new column for the guidance version:* a migration and wider change for no added control. The jsonb key is enough at size S.
  - *Override with a recorded reason:* no lawful basis for the sponsor to exceed the maximum.
  - *Warn rather than refuse at draft:* the pre-review and SME-70 already say refuse; a draft that can never be approved is only clutter.
- **Configuration point.** None for the figures. The institution configures coverage per policy through the three keys, and can always choose shorter periods.
- **Safe default and adoption checklist.** Until the institution declares coverage (A-103), every policy is treated as covering Student-route students on remote delivery, with no PGR exemption: the 30-day limit.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-250 (refined): `STUDENT_ROUTE_ENGAGEMENT_LIMITS` constant; route schema and service validation of `studentRoute`, `deliveryMode` and `studyType`; refuse a client-supplied `sponsorGuidanceCheck`; compute `evidenceWindowDays + reviewDeadlineDays` and refuse (422) over 60, or over 30 for remote, mixed or undeclared delivery, at `createPolicy` and again at `approvePolicy` (from the stored `evidenceWindow.durationDays` and `reviewDeadline.durationDays`); write `applicability.sponsorGuidanceCheck` on both. Tests: 31 days undeclared refused; 31 days in-person accepted; 61 days in-person refused; 61 days research-only accepted and stamped `exempt-research`; a legacy over-limit draft refused at approval; an unknown key value refused. Improvement, Engagement, P1, S.
  - New: admin Engagement page policy form asks for Student-route coverage, delivery mode and study type (pickers from platform value sets, per the coded-values check), and shows `sponsorGuidanceCheck` on each version. Feature, Engagement / admin UI, P2, S.
  - New: at evaluation, refuse or flag an evaluation of a Student-route student under a policy declaring `studentRoute: 'excluded'`, or of a taught student under a `studyType: 'research'` policy. This needs sponsorship and study-type facts projected into the attendance module. Improvement, Engagement, P2, M.
  - New: intervention case limit for s.7.19-7.20: a case for a Student-route student whose first contact is recorded gets a case deadline (ADR-041) at 60 days (30 remote) for re-engagement or a withdrawal decision. Improvement, Engagement, P2, S.
  - New: report of approved policy versions whose `sponsorGuidanceCheck.guidanceVersion` differs from the current constant, or that have none, so the compliance lead can redraft them when the guidance changes. Improvement, Engagement, P3, XS.
- **Ratification.** Work may proceed before ratification.

## Adoption checklist

Added to the [institution adoption checklist](../product/institution-adoption-checklist.md) as A-101, A-102 and A-103, with A-31 amended.

| ID | Institution supplies | Safe default until then |
|---|---|---|
| A-101 | For each research programme (and each version in force for current candidates), the research award it leads to under its regulations; any research qualifications it awards that are not seeded, with their FHEQ level; the seeded ones it does not award, to hide | No programme has a research award, so no research award can be conferred |
| A-102 | The people who hold `regulatory-officer` and so approve engagement policy versions (at least one who does not draft policies), and the people who hold `registry-administrator` or `tenant-administrator` and draft them (SME-70) | No policy version can be approved, so none is evaluated and no student is flagged |
| A-103 | For each engagement policy, whether it covers Student-route students (`studentRoute`), how the students it covers are taught (`deliveryMode`), and whether it covers only research students (`studyType`) (SME-71) | Every policy is treated as covering Student-route students on remote delivery, with no PGR exemption: intervention period at most 30 days |
