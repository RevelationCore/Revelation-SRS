# Delegate review: BL-650 content review of the institution settings explanations

> Date: 2026-12-05
> Backlog item: BL-650 (the content standard and review), which gates BL-633 (the Institution settings screen)
> Register row: none yet; the proposed row is given at the end of the hand-back, not added here
> Status: **AI delegate review.** Reviewed by the AI nominated reviewer (Academic Registrar; Head of Admissions; UKVI compliance and Authorising Officer; Data Protection Officer) under the product owner's nomination, 2026-12-05. In the register's terms these are the Registration and status, Academic governance, PGR administration, Admissions, Immigration compliance and Data protection/records review areas. Outcome: **Accepted with conditions**. Ratifiable by the Academic Registrar, with the Head of Admissions for the admissions section, the Authorising Officer for the immigration section and the Data Protection Officer for the privacy and documents sections. No named person has reviewed or signed anything.

## Header

**Item reviewed:** the explanation text of all 53 settings in 14 sections of the settings catalogue, [`packages/domain/src/settings-catalogue.ts`](../../../packages/domain/src/settings-catalogue.ts). For each setting: label, purpose, effect, consequence, defaultRationale, owner, checklistItem, reference, the type (range, unit, options and option labels) and the product default. The section titles and descriptions (lines 36–51) were read too.

**Standard applied:** BL-650 in `docs/product/backlog.csv`: the template (purpose, what it changes, default and why, consequence of change, who may change it, reference); plain English, with no internal keys or engine terms in the main text; consistency; understood by registry and compliance staff, not only developers.

**How the text is shown:** [`apps/admin/src/pages/InstitutionSettings.tsx`](../../../apps/admin/src/pages/InstitutionSettings.tsx). The label, purpose and "Product default: <value>. <defaultRationale>" are always shown (lines 268–277). Under "More about this setting" are "What it changes" (effect), "If you change it" (consequence), "Who decides" (owner, followed by "A tenant administrator records the decision here."), the checklist item, "Decided in" (reference) and the setting key (lines 296–310). So the purpose and the default rationale are the main text, and the reference is presented as the place the setting was decided.

**Versions reviewed**

- Catalogue: committed at `845646b` (BL-632) on branch `phase-1-security-isolation`; not modified in the working tree.
- Screen: `InstitutionSettings.tsx` as in the working tree on 2026-12-05 (uncommitted, BL-633).
- Readers: `apps/api/src` at `845646b`. Every key's reader was found by searching for the key's last segment and for `configuration` reads (the full list of `configuration[...]` reads in `apps/api/src` was checked against the catalogue: no key is read that the catalogue lacks).
- Adoption checklist: `docs/product/institution-adoption-checklist.md` as at 2026-12-05.

**Decided positions respected:**
- [ADR-037](../../decisions/ADR-037-effective-dated-changes-as-valid-time-split-versions.md) item 4 (day boundary), [ADR-040](../../decisions/ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) decisions 2.3 and 3.5, [ADR-043](../../decisions/ADR-043-process-variation-classes-and-pinned-process-versions.md) §3 (safeguards no configuration can relax);
- Phase 2 D-8 to D-10, Phase 3 D-13 to D-15, D-18, D-21 and D-22, Phase 4 D-24, D-29 and D-30, Phase 5 D-36, D-38 and D-39;
- delegate decisions SME-9, SME-19, SME-26, SME-30, SME-32, SME-38 to SME-41 and SME-54 to SME-57.

Where the catalogue disagrees with one of these, that is a finding (F-09, F-16, F-20, F-30, F-34).

**Sources consulted**

| Source | Version or date read |
|---|---|
| UKVI, [Student sponsor guidance, Document 2: Sponsorship duties](https://www.gov.uk/government/publications/student-sponsor-guidance/sponsorship-duties-accessible) | Version 10/2026, for use from 8 October 2026; page updated 6 November 2026. Read 2026-12-05: para 2.3 (take steps to ensure every student at the institution who is subject to immigration control has permission to study); paras 2.28–2.31 (EU and EEA right-to-study checks); para 7.5 row c (a student who does not enrol: report within 10 working days of the end of the enrolment period). |
| UK GDPR Article 19, [legislation.gov.uk](https://www.legislation.gov.uk/eur/2016/679/article/19) | Read 2026-12-05. It requires each recipient to be told of a rectification, erasure or restriction, unless that is impossible or involves disproportionate effort. It says nothing about telling recipients when a restriction is lifted. Article 18(3) (telling the data subject before a lift) was relied on as already cited in ADR-040, not re-read. |
| HESA, [Rounding and suppression to anonymise statistics](https://www.hesa.ac.uk/node/6205) | Direct fetch refused (HTTP 403) on 2026-12-05. The search summary read the same day: HESA's standard rounding methodology rounds counts to the nearest multiple of 5 and sets numbers below 2.5 to 0. It is a rounding method, not a fixed suppress-below-5 rule. The 22.5 threshold for percentages was confirmed only from the [NI Department for the Economy's adoption](https://www.economy-ni.gov.uk/articles/new-rounding-and-suppression-approach-further-education-and-essential-skills) of the method. |
| CMA, [UK higher education providers: advice on consumer protection law (CMA182)](https://www.gov.uk/government/publications/higher-education-consumer-law-advice-for-providers) | Published 31 May 2023, replacing CMA33 (2015). Edition confirmed 2026-12-05; text not re-read. Relied on for: terms given before acceptance, and sanctions for debt. |
| OfS, [condition C5 decision and ongoing condition C1](https://www.officeforstudents.org.uk/publications/regulatory-framework-for-higher-education-in-england/part-v-guidance-on-the-general-ongoing-conditions-of-registration/condition-c5-treating-students-fairly/) | Search summary read 2026-12-05. Decision published 21 August 2025: initial condition C5 replaces initial C1 for applications from 28 August 2025, and ongoing C1 continues for registered providers. A later proposal for C6 was not confirmed. |
| QAA, [Characteristics Statement: Doctoral Degree](https://www.qaa.ac.uk/docs/qaa/quality-code/doctoral-degree-characteristics-statement-2020.pdf) (2020) | Located 2026-12-05; the wording on examiners' reports was not confirmed. Independent preliminary reports were confirmed as institutional practice from examiner handbooks (for example [Ulster](https://www.ulster.ac.uk/doctoralcollege/current/handbooks-and-policies/examiners-handbook/handbook-for-examiners)), not from the Quality Code. |
| OIA Rules, Rule 8 (12 months from the Completion of Procedures letter) | Not re-read; relied on as cited in SME-38. |
| SLC provider guidance | Not re-read; nothing in the text depends on its detail. |

## Outcome

**Accepted with conditions.** The catalogue has the right shape. Every setting has the six template fields, the screen keeps keys out of the main text, and most labels and purposes are accurate. But 14 entries state an effect the code does not have, misstate what happens to existing records, contradict a decision record, or misstate the law. A registrar, admissions head, Authorising Officer or DPO reading them would make a wrong decision in at least these cases:
- believing the UKPRN goes on returns;
- believing that switching the applicant portal off hides applications;
- believing a CAS switch-off records the Authorising Officer's reason;
- believing small-number suppression covers every report.

Every required change is given below as exact text, so applying it is mechanical. The review need not be repeated once C1 to C5 are met.

**Conditions** (every open Major is covered by one):

| # | Condition | Testable by | Who acts | Backlog |
|---|---|---|---|---|
| C1 | Every replacement in [Required text changes](#required-text-changes) (R-01 to R-142) is applied verbatim to `settings-catalogue.ts`, including the option labels, owners, ranges, checklist items and references. | Diff of the catalogue against this record. A catalogue test asserting the changed `checklistItem` values (A-56, A-63, A-64, A-65, A-67, A-71; `null` for `ucas.reconciliation.workingDays`) and the two minimum values in C5. | Engineering | BL-633 |
| C2 | Until BL-454 builds the CAS small-sponsor exception policy, a write of `cas.approverMustDiffer = false` is refused with a 422 that says why, as `rules.builtInDefaults = 'allow'` is refused today. ADR-043 §3 says a separation-of-duties safeguard is never a free switch. | Integration test: PUT the immigration section with `false` gives 422; `true` and unset are accepted. | Engineering | New (B-1) |
| C3 | `ucas.outbound.transport = 'simulator'` is refused on a tenant that is not a demo tenant, and the reader treats a stored `simulator` as `manual-file` outside demo tenants and development or test. | Integration test, as for `rules.builtInDefaults`. | Engineering | New (B-2) |
| C4 | The text for the settings that have no reader or are duplicated (F-01, F-02) stays as R-01 to R-16 until the decision in P-1 is made and built. If the decision is to wire them, the text is re-derived from the new code. | Review of the catalogue text when P-1 is built. | Engineering; solutions architect for P-1 | New (B-3) |
| C5 | `nonRegistrationMinContactAttempts` has minimum 1 and `nonRegistrationNoticeDays` minimum 1, in the catalogue type and in the reader (`non-registration-service.ts` line 225 accepts 0). This follows SME-32 and BL-185, which set a floor of at least one attempt and one day's notice. | Catalogue test; a unit test that a stored 0 reads as the floor. | Engineering | BL-185 |

Once C1 to C5 are met, and the accessibility auditor's presentation review under BL-650 is recorded, BL-633 can be marked Done. Code work that the text now describes honestly (BL-189, BL-503, BL-552, BL-553, BL-554) does not block BL-633.

## Pre-review findings, verified

There is no pre-review for BL-650; the catalogue went straight to this review. Nothing to verify.

## Findings

Severity: **Major**, a statement a decision-maker would rely on that is false, or that contradicts a decision or the law; **Minor**, inaccurate, incomplete or not plain English, but unlikely to cause a wrong decision; **Observation**, for the record.

| ID | Severity | Setting key | Finding | Evidence | Replacement |
|---|---|---|---|---|---|
| F-01 | Major | `institutionName`, `academicYearStartMonth`, `ukprn`, `hesaSubscriberId`, `ucasProviderCode` | Nothing reads these five settings, so every stated effect is false. Award documents and the public checking page use the tenant's display name (`tenants.name`), not `institutionName`. The admin header does not show it. No return, extract or UCAS file uses the UKPRN, HESA identifier or UCAS code, and nothing suggests academic years. | A search of `apps/` and `packages/` finds these keys only in `packages/db/src/seed-dev.ts` lines 25–32, in tests and in the catalogue. `award-document-service.ts` lines 119–121 and 466–468 read `tenants.name`. `apps/api/src/platform/regulatory/*.ts` has no provider identifier. | R-01 to R-12 |
| F-02 | Major | `defaultLocale`, `defaultCurrencyCode` | Not read. The language of messages comes from `tenant_locale_config.default_locale`, and the currency from `tenant_currency_config`, both set on the Globalisation page ("Default locale", "Default currency code"). An institution that sets Welsh here sees no change, and the two screens can disagree. | `communication-service.ts` lines 202–203 read `localeService.getTenantLocaleConfig`. `locale-service.ts` lines 110–150 and `currency-service.ts` lines 94–144 have their own tables. `GlobalisationPage.tsx` lines 87 and 150. | R-13 to R-16; P-1 |
| F-03 | Minor | `defaultTimezone` | The effect claims deadlines, but working-day deadlines are counted on UTC dates (`working-days.ts` line 40, `isoDay`). The real readers are enrolment, status-case and date-of-birth checks. The Globalisation page also has a "Default timezone" (`tenant_locale_config.default_time_zone`) that nothing uses for days, a second setting with the same name. | `day-boundary.ts` lines 34–43, imported only by `students/service.ts` line 276, `enrolment/service.ts` line 286 and `status-case-service.ts` lines 470, 552 and 624. `GlobalisationPage.tsx` line 88. | R-17, R-18; P-1 |
| F-04 | Minor | `calendar.division` | The rationale names a decision code in the main text. The consequence says deadlines already set keep their dates, but several deadlines are worked out each time a page is shown, so they move at once: the UKVI report due date, and when a UCAS decision is overdue. Institutional deadlines also skip closure days, which is not stated. | `non-registration-service.ts` line 328 and `ucas-decision-outbox.ts` line 183 compute on read. `working-days.ts` lines 30–41. | R-19 to R-21 |
| F-05 | Minor | `registrationTermsVersion` | The effect omits that the system stores and shows only the version name, never the terms. Under CMA182 that matters: the terms must be given before acceptance. The CMA citation is attached to the wrong claim, which is that earlier acceptances keep their version. | `registration-periods/service.ts` lines 112–114 and 337–342; portal `RegistrationPage.tsx` line 84 shows only "(version X)". A-54 says "Not enforced". | R-22, R-23, R-130 |
| F-06 | Major | `registration.financialHoldBlocks` | The effect and the option label say a tuition hold blocks "registration". The code blocks only annual re-registration, and only for a tuition hold on an earlier year's liability. Initial registration is never blocked. "OfS condition C" is not a condition. A block on study for debt is an academic sanction, so the decision is the Registrar's as well as Finance's (compare A-34, owned by the Academic Registrar). | `financial-registration-service.ts` lines 239–248 (line 240: `if (periodTypeCode !== 'annual') return []`; line 245: earlier year only). D-8; CMA182; OfS ongoing C1. | R-24 to R-28, R-131 |
| F-07 | Minor | `financialRegistration.slcCountsAsArranged` | "Meets the financial part of registration" overstates it. An arranged status never blocks or unblocks registration; only a hold does, under F-06. The setting records the year's fees as arranged without a finance decision, unless the student has a processing restriction. | `financial-registration-service.ts` lines 135–157; BP-02-010 delegate review OQ-1. | R-29 to R-31, R-132 |
| F-08 | Major | `nonRegistrationNoticeDays` | There is no "notice". The days are counted from the first contact attempt, and the count is recomputed when a case is read, so a change applies at once to every undecided case. The text says it applies to "notices from the change". It also omits the exception for a written statement, and that the UKVI report runs on its own clock. | `non-registration-service.ts` lines 197–204 and 327; UKVI Document 2 para 7.5 row c, which line 328 implements. | R-32 to R-38, R-133 |
| F-09 | Major | `nonRegistrationMinContactAttempts`, `nonRegistrationNoticeDays` | The types allow 0 attempts and 0 days. SME-32 and BL-185 (open) set a floor of at least one counted attempt and one day's notice. A setting of 0 lets a student be put forward for withdrawal with no contact at all. | Catalogue lines 248 and 257; `non-registration-service.ts` line 225 (`v >= 0`); SME-32 ("Today the floor is 0 attempts (BL-185)"). | R-34a, R-38a; C5 |
| F-10 | Minor | `statusCase.retrospectiveLimitDays` | The rationale names SME-30 in the main text, and adds a reason ("funding returns already made") that SME-30 does not give. The consequence omits that a change already held for confirmation is checked against the limit in force when it is confirmed. | `status-case-service.ts` lines 483–486 and 584–593 (confirm re-runs `decide`, which re-runs `retrospectiveCheck`); SME-30. | R-39 to R-41 |
| F-11 | Minor | `statusCase.retrospectiveConfirmerRoles` | The rationale does not say what the default is or why. The effect omits that the person who opened the case can never confirm either. | `status-case-service.ts` line 425 (the opener cannot decide); `permissions.ts` line 374 (default registry administrator); A-81. | R-42, R-43 |
| F-12 | Minor | `statusCase.futureLimitDays` | The purpose omits transfers (programme, mode, intensity), which A-88 includes. The consequence says "pending changes stay"; the accurate statement is that changes already approved for a future date are not affected. | `status-case-service.ts` lines 466–476; A-88. | R-44 to R-46 |
| F-13 | Major | `access.graceDays.withdrawn`, `access.graceDays.graduated` | The text says the account ends N days "after withdrawal" or "after the award". The code counts from the approval of the leaver closure (SME-38: "after the closure decision"). The consequence says the change applies to accounts not yet ended. In fact the end date is worked out once, at closure, and sent to the account system. It is worked out again only when an appeal, complaint or ombudsman case opens or closes, so a change does not reach current leavers. | `access.ts` lines 129–160 (line 147: `input.decidedAt` of the leaver closure) and lines 196–207 (`reviewLeaverAccount`); SME-38. | R-47 to R-52 |
| F-14 | Minor | `access.afterCaseClosedDays` | "30 days to read the outcome and take it to the ombudsman" implies a 30-day limit for an OIA complaint. The OIA allows 12 months (Rule 8). A later ombudsman case keeps the account again. The effect says "until", but the code means "no sooner than" (whichever end is later). | `access.ts` lines 133–150; SME-38. | R-53 to R-55 |
| F-15 | Major | `access.applicantAccountEndDays`, `pgr.examinerAccess.graceDays` | The text says the account "ends" N days after the final decision, or after the examination. Nothing ends it: the role drops only when the account is next worked out, and there is no sweep (BL-503 open). An applicant whose offer is declined or lapses keeps an `offered` application, which is not terminal, so the period never starts. Phase 5 records the gap. | `access.ts` line 53 (`TERMINAL_APPLICATION = ['rejected', 'withdrawn']`), lines 86 and 89; `app.ts` lines 685 and 733 (recomputed only on a change); `application-service.ts` lines 309–313 (a declined or expired offer leaves the application `offered`); Phase 5 decisions line 272. | R-56 to R-61, R-134, R-135; P-4 |
| F-16 | Minor | `moduleSelection.windowEnforcement` | The purpose ("choose modules outside a selection window") is wrong. Where a window covers a student it is always enforced; the setting governs only students with no window. The rationale argues for the default that SME-41 rejected as unfair between students; SME-41 decided `required-once-configured` (BL-554 open). Checklist A-67 names this setting, but the entry has no checklist item. | `window-service.ts` lines 158–167; SME-41; A-67. | R-62 to R-65, R-136 |
| F-17 | Minor | `moduleSelection.allocation.priority` | The option "Later-stage students first" orders by the FHEQ level of the selection, not by stage or year. They differ, for example in integrated masters and foundation years. The random order is fixed by the window's seed, not drawn afresh each time, which the text does not say. | `allocation-service.ts` lines 84–86 and 139. | R-66 to R-68, R-137 |
| F-18 | Minor | `curriculum.masteredBy.*` | An unstated effect: with "This system", publications from the curriculum system are still applied (SME-39; BL-552 open), so both systems can write. Checklist A-64 is the item for this setting, but the entry has none. | `publication-service.ts` lines 254–259 (`masteredBy` called only from `app.ts` line 368); SME-39; A-64. | R-69 to R-71 |
| F-19 | Minor | `rules.builtInDefaults` | The effect uses option codes ("With refuse", "Allow") that do not match the option labels on screen, and says "tenant". On a demo tenant an unset value means allow, which the default line does not say. SME-9's role and A-2 name the Academic Registrar, not the Head of Examinations. | `engine.ts` lines 302–312 (line 312: `return !demo`); SME-9; A-2. | R-72 to R-74 |
| F-20 | Major | `examBoard.pack.blockOnRuleDrift` | The default (no) and its rationale ("stopping outright is a stricter local choice") contradict SME-19. That decision makes it yes for every tenant that is not a demo tenant, rejecting "warn only" because "a warning on a 300-candidate pack is not read". BL-189 (open) builds it. | Catalogue lines 383–390; `board-authority-service.ts` lines 184–185 and 324–329; SME-19. | R-75 to R-79; B-4 |
| F-21 | Minor | `pgr.examinerReports.exchange` | The rationale cites the "QAA Quality Code". The 2024 Code does not prescribe this. Independent preliminary reports are institutional practice in research degree regulations. | Sources table (QAA, examiner handbooks). `research-staff-service.ts` lines 210–211 match the options. | R-80 to R-82 |
| F-22 | Major | `admissions.applicantPortal.enabled` | "With no, applicants cannot sign in to see or reply" is false. With no, applicants still sign in and see their applications, and can upload condition evidence. Only replying and withdrawing are refused. A Head of Admissions switching to a CRM would expect applications to be hidden. Checklist A-71 is the item for this setting. | `applicant-portal-service.ts` lines 86–100 (list and get never check `enabled`), 103–107, 116–138 (upload does not check), 142 and 221–225; A-71. | R-83, R-84 |
| F-23 | Minor | `admissions.applicantPortal.readOnlyChannels` | Withdrawing is refused as well as replying, and evidence upload is still allowed (D-39), but the effect says only "reply". A code defect: for any listed route the refusal says "Reply to this offer in UCAS Hub", which is wrong for direct or agent routes. | `applicant-portal-service.ts` lines 106, 142 and 224; D-39. | R-85, R-86; B-5 |
| F-24 | Minor | `clearing.opensAt`, `clearing.closesAt`, `clearing.verbalOfferHours` | The window is closed while either date is unset, which is not stated. A verbal offer gets an expiry date (a calendar date), not an expiry time, and a reply is refused after the end of that date, so "lapses after this many hours" is approximate. | `clearing-service.ts` lines 92, 100–101 and 119–121; `application-service.ts` lines 308–311. | R-87 to R-89, R-138 |
| F-25 | Major | `ucas.outbound.transport` | Both choices produce the file for staff to upload. With the simulator, a stand-in replies and its replies mark decisions as reconciled with UCAS. Nothing stops a live tenant choosing it, in which case decisions would show as confirmed by UCAS when UCAS has not received them. "(testing only)" is advice the code does not enforce. The checklist item for the transfer operator is A-56. | `ucas-decision-outbox.ts` lines 101–145 (line 142); `routes/ucas-decisions.ts` lines 15–27; Phase 3 D-14 implementation note; A-56. | R-90 to R-93; C3 |
| F-26 | Minor | `ucas.reconciliation.workingDays` | It points to A-65, which is the timetabling item, so the link leads to the wrong decision. The purpose says staff "check a sent decision against UCAS", but matching is automatic from inbound UCAS statuses; the period is how long before an unmatched decision is flagged. The consequence says "decisions sent after the change", but the flag is computed on read for every decision still waiting. The reference BL-178 is the working-days item, not the decision, which is D-14. | `ucas-decision-outbox.ts` lines 148–187 (line 183); Phase 3 D-14 ("no reconciliation within 2 working days raises a reconciliation item"). | R-94 to R-100 |
| F-27 | Major | `rightToStudy.scope` | The option "Sponsored students only" is wrong. It checks sponsored students and every entrant not recorded as British or Irish, including those whose nationality is unknown (BL-182). An Authorising Officer would think unsponsored overseas entrants go unchecked. The rationale "a sponsor must check every entrant" overstates Document 2. Para 2.3 requires steps to ensure every student subject to immigration control has permission, so British and Irish citizens are outside the duty. The effect omits that only initial registration needs a passed check, that sponsored students also need a UK entry date and an assigned CAS, and that an expired permission blocks any registration. | `right-to-study-service.ts` lines 222–244 (line 231) and 297–306; UKVI Document 2 v10/2026 para 2.3; A-17. | R-101 to R-105, R-139 |
| F-28 | Minor | `ukvi.holdsSponsorLicence` | It omits the rule that ties the two settings: yes cannot be recorded while the right-to-study scope is "Nobody". | `tenant-admin/service.ts` lines 382–390 (working tree). | R-106, R-107 |
| F-29 | Minor | `rightToStudy.expiryWarningDays` | The purpose says staff are warned, but the student is warned (one portal message) and staff see the student on the right-to-study worklist. When a sponsored student's permission has expired, a UKVI alert is raised, which is not stated. | `right-to-study-service.ts` lines 158–176 and 185–218. | R-108 to R-110 |
| F-30 | Major | `cas.approverMustDiffer` | The consequence says switching it off "needs the Authorising Officer's recorded reason (BL-454)", but BL-454 is open and the code switches it off silently. The screen offers a free yes/no switch on a separation-of-duties safeguard, which ADR-043 §3 says configuration may never relax except through an exception policy. The rationale has a decision code in the main text. | `cas-case-service.ts` lines 245–247 and 442–446; SME-26; ADR-043 lines 20–22, 77 and 90–98; BL-454 Open. | R-111, R-112; C2 |
| F-31 | Major | `privacy.aggregate.minimumCellSize` | "Hidden in reports and dashboards" overstates the scope. Suppression applies only to the OfS B3 and participation outputs and the delivery extracts (estates occupancy, curriculum counts), not to staff screens or other reports; a DPO would believe more is protected than is. The rationale misattributes the threshold to HESA: HESA's method rounds to the nearest 5, it does not suppress below 5. | `aggregates.ts` lines 1–37, called only from `ofs-service.ts` lines 126 and 170 and `extracts.ts` line 77; ADR-040 2.3; HESA (sources). | R-113 to R-115 |
| F-32 | Major | `privacy.restriction.notifyRecipientsOnLift` | The rationale says Article 19 requires recipients to be told when a restriction is lifted. It does not: Article 19 covers telling them of the restriction. ADR-040 3.5 itself says "the ICO is silent on it" and makes the lift notice a product default. The effect says "each recipient", but only recipients that were sent the restriction notice are told. | UK GDPR Art. 19 (sources); ADR-040 line 94; `recipients.ts` lines 88–97. | R-116, R-117 |
| F-33 | Minor | `documents.publicVerification.enabled`, `documents.publicVerification.discloseFacts` | The facts disclosed are the holder's name, qualification, classification, award date, document type and issue date. "The award details" understates this for a DPO. A revoked document never shows them. Switching checking off makes codes on documents already issued stop working. A-63 (lawful basis, privacy notice) is the checklist item for both, and neither entry has one. The reference "ADR-022" is the CAS evidence-boundary ADR; public verification is Phase 3 D-21. | `award-document-service.ts` lines 244–252 and 340–351; `public-verification.ts` lines 40–58; D-21; A-63. | R-118 to R-123 |
| F-34 | Minor | `timetabling.staleAfterHours` | "Clash checks warn" is false: only the Timetables page flags the period, and clash checks are unchanged. The rationale ("a week ... usually means a broken feed") differs from SME-40 ("outside a window a weekly update is normal"). SME-40's 24-hour value during selection is not built (BL-553). A-65 is the checklist item and is missing; the reference is not a decision. | `timetable-service.ts` lines 212–222, called only from `routes/timetabling.ts` line 80; `TimetablesPage.tsx` line 101; SME-40; A-65. | R-124 to R-127 |
| F-35 | Minor | Several | Plain-English and consistency faults against BL-650:<br>(a) decision codes in the always-shown default line: "SME-30:", "SME-38:" (three entries), "SME-9:", "SME-26:", "(SME-54)";<br>(b) "tenant" in user text;<br>(c) effects phrased inconsistently: "With refuse", "With always", "With a block", "With GOV.UK chosen", "With yes";<br>(d) consequences mixing "from the change", "Takes effect at once" and "Applies to … after the change" with no rule.<br>Because the default line reads "Product default: 90 days. SME-38: 90 days; …", the value is also said twice. | `InstitutionSettings.tsx` line 276; catalogue lines 269, 299, 308, 317, 376, 534, 196. | The replacements use one pattern: "If set to ‘<option label>’, …" (yes/no for booleans); consequences start "Takes effect at once" or "Applies to …", then say what happens to records already held. No decision codes outside the reference. |
| F-36 | Minor | Several | The screen labels the reference "Decided in". Several references are not decisions, or name the wrong one: "Tenant configuration (Phase 10)"; "Globalisation (ADR-012)" (ADR-012 is the architectural-style ADR and does not mention globalisation); "Award documents (ADR-022)"; "Module selection rules (2026-08-02)"; "Ranked allocation (rsd-1)"; "UCAS decision outbox"; "Timetable clash checks"; "BL-186" for the applicant and examiner periods (decided in D-38 and D-39); "BP-02 non-registration"; "BP-02 financial registration". | `docs/decisions/` as listed in the Header. | R-128 to R-142 |
| F-37 | Minor | `ukprn`, `hesaSubscriberId` | Owner is the Academic Registrar. In UK practice statutory returns are owned by Planning; A-85 names the "Head of planning or regulatory affairs". | A-85. | R-12 |
| F-38 | Minor | Not catalogue text | Other staff screens and API messages still put keys in the main text, against BL-650: "set registrationTermsVersion in tenant configuration" (`RegistrationPeriodsPage.tsx` line 55); "(clearing.opensAt, clearing.closesAt, clearing.programmeIds)" (`ClearingPage.tsx` line 68); "(statusCase.retrospectiveLimitDays)" (`StatusCaseDetailPage.tsx` line 361); API errors in `status-case-service.ts` lines 475, 488 and 587 and `registration-periods/service.ts` line 113. Each should name the screen instead: "Administration → Institution settings → <section>". | As cited. | B-6 |
| F-39 | Minor | Not catalogue text (code) | If the retrospective limit is raised after a change was held for confirmation, the held change is no longer beyond the limit when it is confirmed. The proposer's own confirmation is then accepted, because the proposer check is only inside the beyond-limit branch. Raising a limit should not open a route round the second-person check. | `status-case-service.ts` lines 485 and 505; `confirmRetrospective` lines 580–593. | B-7 |
| F-40 | Observation | `defaultTimezone` | ADR-037 item 4 names the key `tenant.configuration.timezone`; the built key is `defaultTimezone`, and `timezone` is now refused as unknown. The ADR text is stale. | ADR-037 line 57; `apps/api/test/settings-catalogue.test.ts` (`timezone` listed as refused). | B-8 |
| F-41 | Observation | Checklist | The checklist itself has three errors the screen now links to:<br>A-64 says inbound items for SRS-mastered types are refused; that is not built (BL-552).<br>A-17 says British and Irish citizens are exempt; they are exempt only under the sponsored scope, and under "Every entrant" they are checked.<br>A-73 names the Head of UKVI compliance as owner of the bank-holiday division; the Academic Registrar, or the planning lead under A-85 once BL-642 derives it, is the right owner. | Checklist rows A-17, A-64, A-73. | Checklist corrections L-1 to L-3 below |
| F-42 | Observation | Presentation (for the accessibility auditor) | `academicYearStartMonth` shows as "9 month (1 to 12)". Clearing date-times are entered and shown in the browser's time zone, not the institution's `defaultTimezone`. "Who decides" adds "A tenant administrator records the decision here." ("tenant" is jargon). | `InstitutionSettings.tsx` lines 24–31, 39 and 301. | R-05; "An administrator with permission to change settings records the decision here." |

**Counts (42 findings):** 0 Blocker, 14 Major, 25 Minor, 3 Observations. Settings with at least one required change: all 53 (`clearing.programmeIds` only in its reference).

## Required text changes

Field names are the catalogue's. Text in quotes is the new value, ready to paste. Typographic apostrophes (’) and quotes (‘ ’) match the catalogue's existing style. Where a row says "type", the TypeScript shown replaces the `type` value.

### Institution

| R | Key | Field | New value |
|---|---|---|---|
| R-01 | `institutionName` | effect | "Recorded for reference only at present. Award documents and the public checking page use the display name given when the institution was set up on this system, not this value; nothing else reads it yet." |
| R-02 | `institutionName` | consequence | "Changing it changes nothing else at present. Documents already issued keep the name printed on them." |
| R-03 | `academicYearStartMonth` | effect | "Recorded for reference only at present: nothing in the system reads it yet. Academic periods and intakes are set up with their own dates." |
| R-04 | `academicYearStartMonth` | consequence | "Changing it changes nothing else at present." |
| R-05 | `academicYearStartMonth` | type | `{ kind: 'integer', min: 1, max: 12, unit: '(1 is January)' }` |
| R-06 | `ukprn` | effect | "Recorded for reference only at present: the system does not yet put it on HESA, OfS, UCAS or other returns and exchanges." |
| R-07 | `ukprn` | consequence | "Changing it changes nothing else at present. Returns already made are not affected." |
| R-08 | `hesaSubscriberId` | effect | "Recorded for reference only at present: the system does not yet put it on HESA returns." |
| R-09 | `hesaSubscriberId` | consequence | "Changing it changes nothing else at present. Returns already made are not affected." |
| R-10 | `ucasProviderCode` | effect | "Recorded for reference only at present: the system does not yet put it on the decision file sent to UCAS." |
| R-11 | `ucasProviderCode` | consequence | "Changing it changes nothing else at present. Files already sent are not affected." |
| R-12 | `ukprn`, `hesaSubscriberId` | owner | "Head of Planning" (add `planning: 'Head of Planning'` to `OWNERS` and use `OWNERS.planning`) |
| R-13 | `defaultLocale` | effect | "Not used at present. The language of messages to students and staff is set on the Globalisation page (Default locale)." |
| R-14 | `defaultLocale` | consequence | "Changing it here changes nothing at present. Change the language on the Globalisation page." |
| R-15 | `defaultCurrencyCode` | effect | "Not used at present. The currency shown with amounts is set on the Globalisation page (Default currency code)." |
| R-16 | `defaultCurrencyCode` | consequence | "Changing it here changes nothing at present. Amounts already recorded keep their own currency." |
| R-17 | `defaultTimezone` | effect | "Sets where a day begins and ends for the dates of enrolment and status changes, and for date checks (for example, a date of birth cannot be later than today). This setting does this, not the time zone on the Globalisation page. Deadline counting does not use it yet." |
| R-18 | `defaultTimezone` | consequence | "Changes already recorded keep the moment they took effect; a change moves where future days begin and end." |

### Calendar and working days

| R | Key | Field | New value |
|---|---|---|---|
| R-19 | `calendar.division` | defaultRationale | "The product is offered first to institutions in England. Once the institution profile is built, the division will follow the institution’s nation." |
| R-20 | `calendar.division` | effect | "Decides which bank holidays are skipped when deadlines are counted in working days. Deadlines the institution sets itself also skip its own closure days." |
| R-21 | `calendar.division` | consequence | "Deadlines already stored keep their dates. Deadlines worked out when a page is shown, such as when a UKVI report is due or when a UCAS decision is overdue, use the new holidays straight away." |
| R-21a | `calendar.bankHolidays.source` | effect | "If set to ‘Fetched from GOV.UK’, staff can import the list without uploading a file. The site’s outbound access must allow GOV.UK." |

### Registration and non-registration

| R | Key | Field | New value |
|---|---|---|---|
| R-22 | `registrationTermsVersion` | effect | "Students see this version name when they confirm their registration, and it is stored with their confirmation. A registration period cannot open until it is set. The system does not hold or show the terms themselves: publish them where students can read them before they confirm." |
| R-23 | `registrationTermsVersion` | consequence | "Students who confirm after the change accept the new version, including in a period that is already open; confirmations already made keep the version accepted. Students must be able to read changed terms before they accept them." |
| R-24 | `registration.financialHoldBlocks` | type | `{ kind: 'choice', options: [ { code: 'none', label: 'No: registration goes ahead' }, { code: 'tuition-hold', label: 'Yes: an unpaid tuition hold from an earlier year blocks re-registration' } ] }` |
| R-25 | `registration.financialHoldBlocks` | defaultRationale | "Blocking a student’s studies for debt breaks consumer law unless the terms students accepted allow it and it is proportionate, so an institution must choose it deliberately. Debts other than tuition fees must never block." |
| R-26 | `registration.financialHoldBlocks` | effect | "If set to yes, a continuing student cannot complete annual re-registration while finance has a tuition hold on an earlier year’s fees. Initial registration is never blocked, and holds for other kinds of debt never block." |
| R-27 | `registration.financialHoldBlocks` | consequence | "Applies to re-registrations confirmed after the change; registrations already confirmed are not undone." |
| R-28 | `registration.financialHoldBlocks` | owner | "Director of Finance, with the Academic Registrar" |
| R-29 | `financialRegistration.slcCountsAsArranged` | defaultRationale | "A tuition fee loan confirmed by the Student Loans Company is the usual way home undergraduates pay their fees." |
| R-30 | `financialRegistration.slcCountsAsArranged` | effect | "If set to yes, when the Student Loans Company confirms a tuition fee loan for the year, the year’s fees are recorded as arranged without a finance officer deciding; a finance administrator decides if the student has a restriction on processing. If set to no, finance staff record it." |
| R-31 | `financialRegistration.slcCountsAsArranged` | consequence | "Applies to loan confirmations received after the change; fees already recorded as arranged stay." |
| R-32 | `nonRegistrationMinContactAttempts` | effect | "Staff cannot record a non-registration decision until this many contact attempts are recorded, unless the student has said in writing that they are not continuing. The decision then opens a withdrawal case for someone else to decide." |
| R-33 | `nonRegistrationMinContactAttempts` | consequence | "Takes effect at once for every case not yet decided; cases already decided stay." |
| R-34 | `nonRegistrationMinContactAttempts` | defaultRationale | "Two recorded attempts is common practice before a student who has not registered is put forward for withdrawal." |
| R-34a | `nonRegistrationMinContactAttempts` | type | `{ kind: 'integer', min: 1, max: 10, unit: 'attempts' }` |
| R-35 | `nonRegistrationNoticeDays` | label | "Time to respond before non-registration" |
| R-36 | `nonRegistrationNoticeDays` | purpose | "How many days a student is given to respond, counted from the first contact attempt, before staff may decide they have not registered." |
| R-37 | `nonRegistrationNoticeDays` | defaultRationale | "Fourteen days gives a student time to respond. For a sponsored student the UKVI report is still due 10 working days after the registration period ends, whatever this setting says." |
| R-38 | `nonRegistrationNoticeDays` | effect + consequence | effect: "Staff cannot record a non-registration decision until this many days after the first contact attempt, unless the student has said in writing that they are not continuing." consequence: "Takes effect at once for every case not yet decided, counted from its first contact attempt; cases already decided stay." |
| R-38a | `nonRegistrationNoticeDays` | type | `DAYS(1, 90)` |

### Status changes

| R | Key | Field | New value |
|---|---|---|---|
| R-39 | `statusCase.retrospectiveLimitDays` | defaultRationale | "Thirty days covers normal late paperwork. Dating a change further back moves fee liability and student finance, and can create overpayments, so a second person checks it." |
| R-40 | `statusCase.retrospectiveLimitDays` | effect | "A change dated further back than this needs a reason from the list, and is held until someone else in a confirming role confirms it. Both see the effect on student finance, fees and UKVI reporting first." |
| R-41 | `statusCase.retrospectiveLimitDays` | consequence | "Applies to decisions made after the change. A change already held for confirmation is checked against the limit in force when it is confirmed; changes already made stay." |
| R-42 | `statusCase.retrospectiveConfirmerRoles` | defaultRationale | "Registry administrators, because every institution has them. A small institution can add other roles; a large one can keep it to registry." |
| R-43 | `statusCase.retrospectiveConfirmerRoles` | effect | "Only someone in one of these roles can confirm a change dated beyond the limit, and never the person who proposed it or opened the case." |
| R-44 | `statusCase.futureLimitDays` | effect | "A change dated further ahead is refused when the case is decided. A change dated within the limit waits and takes effect on its date." |
| R-45 | `statusCase.futureLimitDays` | consequence | "Applies to decisions made after the change; changes already approved for a future date are not affected." |
| R-46 | `statusCase.futureLimitDays` | purpose | "How far in the future a withdrawal, interruption, transfer or other status change can be set to take effect." |

### Account access for leavers

| R | Key | Field | New value |
|---|---|---|---|
| R-47 | `access.graceDays.withdrawn` | defaultRationale | "A withdrawn student is the one most likely to appeal, and needs their documents and messages to do it." |
| R-48 | `access.graceDays.withdrawn` | effect | "The account is limited, then ends this many days after registry approves the student’s leaver closure. While an appeal, complaint or ombudsman case is open the account stays limited and does not end." |
| R-49 | `access.graceDays.withdrawn` | consequence | "Applies to leaver closures approved after the change, and to a leaver whose end date is worked out again because an appeal, complaint or ombudsman case opens or closes. End dates already sent to the account system are not moved, and accounts already ended are not reopened." |
| R-50 | `access.graceDays.graduated` | defaultRationale | "Ninety days to collect documents and to appeal." |
| R-51 | `access.graceDays.graduated` | effect | "The account is limited, then ends this many days after registry approves the graduate’s leaver closure. While an appeal, complaint or ombudsman case is open the account stays limited and does not end." |
| R-52 | `access.graceDays.graduated` | consequence | Same text as R-49. |
| R-53 | `access.afterCaseClosedDays` | defaultRationale | "Thirty days to read the outcome and collect what the person needs. An ombudsman complaint can be made up to 12 months later; if one is recorded, the account is kept again while it is open." |
| R-54 | `access.afterCaseClosedDays` | effect | "While an appeal, complaint or ombudsman case is open the account stays limited, not ended. Once the last one closes, the account ends this many days later, or at the end of the leaver period if that is later." |
| R-55 | `access.afterCaseClosedDays` | consequence | "Applies when a leaver’s end date is next worked out, that is when one of their cases opens or closes. End dates already sent to the account system are not moved." |
| R-56 | `access.applicantAccountEndDays` | purpose | "How long an applicant whose applications have ended keeps their account." |
| R-57 | `access.applicantAccountEndDays` | defaultRationale | "Ninety days covers questions after a rejection or withdrawal, including during Clearing." |
| R-58 | `access.applicantAccountEndDays` | effect | "The applicant role is removed this many days after the applicant’s last application is rejected or withdrawn. Declining an offer, or letting it lapse, does not end the application, so it does not start this period. At present the account changes only when the person’s record next changes; nothing ends it on the day." |
| R-59 | `access.applicantAccountEndDays` | consequence | "Applies the next time each applicant’s account is worked out." |
| R-60 | `pgr.examinerAccess.graceDays` | effect | "The examiner role is removed this many days after the examination closes or is withdrawn. At present the account changes only when the examiner’s record next changes; nothing ends it on the day." |
| R-61 | `pgr.examinerAccess.graceDays` | consequence | "Applies the next time each examiner’s account is worked out." |

### Module selection

| R | Key | Field | New value |
|---|---|---|---|
| R-62 | `moduleSelection.windowEnforcement` | purpose | "Whether students may choose modules for a period when no selection window has been set up that covers them." |
| R-63 | `moduleSelection.windowEnforcement` | defaultRationale | "Lets an institution start before it has set up windows for every programme. A stricter default has been decided and is not built yet: once a period has any window, a student no window covers will not be able to choose." |
| R-64 | `moduleSelection.windowEnforcement` | effect | "Where a window covers a student, they can choose only while it is open, whatever this setting says. This setting decides what happens when no window covers them: if set to ‘Only where a window is set up’, they may choose at any time; if set to ‘Always’, they cannot choose and are told no window is set up." |
| R-65 | `moduleSelection.windowEnforcement` | consequence | "Takes effect at once for choices not yet made; choices already made stay." |
| R-66 | `moduleSelection.allocation.priority` | type | `{ kind: 'choice-list', minItems: 0, options: [{ code: 'stage-descending', label: 'Students at a higher level of study first' }] }` |
| R-67 | `moduleSelection.allocation.priority` | defaultRationale | "Students at a higher level have fewer chances left to take a module." |
| R-68 | `moduleSelection.allocation.priority` | effect | "When places are allocated, students are put in order by these rules, then in a random order that is fixed for each window and can be checked. With no rule chosen, the whole order is random." |

### Curriculum (the template inside `CURRICULUM_OBJECT_TYPES.map`)

| R | Key | Field | New value |
|---|---|---|---|
| R-69 | `curriculum.masteredBy.*` | effect | "If set to ‘The curriculum management system’, staff cannot edit these records here; changes arrive in publications from that system. If set to ‘This system’, staff edit them here. For now, publications for these records are also applied, so make sure the curriculum system does not send them." |
| R-70 | `curriculum.masteredBy.*` | consequence | "Takes effect at once for edits; records already held stay as they are." |
| R-71 | `curriculum.masteredBy.*` | checklistItem; reference | checklistItem: `'A-64'`; reference: "Phase 3 D-22 rule 5; SME-39" |

### Assessment and exam boards

| R | Key | Field | New value |
|---|---|---|---|
| R-72 | `rules.builtInDefaults` | defaultRationale | "Results must come from the institution’s own regulations, never from a product guess. On a demonstration site, leaving it unset allows the built-in rules." |
| R-73 | `rules.builtInDefaults` | effect | "If set to ‘No’, a calculation for a programme with a missing rule stops and says which rule is missing. ‘Yes’ is accepted only on a demonstration site." |
| R-74 | `rules.builtInDefaults` | owner | "Academic Registrar" (`OWNERS.registrar`) |
| R-75 | `examBoard.pack.blockOnRuleDrift` | label | "Stop a board deciding if the rules changed after its pack was made" |
| R-76 | `examBoard.pack.blockOnRuleDrift` | purpose | "Whether a board must have its pack made again when academic rules changed after the pack was made." |
| R-77 | `examBoard.pack.blockOnRuleDrift` | defaultRationale | "It has been decided that this will be on for every institution except demonstration sites, because a warning on a large pack is not read. Until that change is built the product default is no: turn it on unless the Academic Registrar has a recorded reason not to." |
| R-78 | `examBoard.pack.blockOnRuleDrift` | effect | "If set to yes, a board cannot record a decision on a pack whose results used rules no longer in force; the results must be recalculated and the pack made again. If set to no, the board is shown which rules changed and may still decide." |
| R-79 | `examBoard.pack.blockOnRuleDrift` | consequence; owner; reference | consequence: "Applies to board decisions recorded after the change, including on packs already made." owner: "Academic Registrar, with the academic standards committee". reference: "Phase 5 D-36; SME-19" |

### Research degrees

| R | Key | Field | New value |
|---|---|---|---|
| R-80 | `pgr.examinerReports.exchange` | defaultRationale | "Examiners usually write their preliminary reports independently, and read each other’s only when all are in. This is common UK practice in research degree regulations." |
| R-81 | `pgr.examinerReports.exchange` | type (third option) | `{ code: 'staff-only', label: 'Never: research degrees staff only' }` |
| R-82 | `pgr.examinerReports.exchange` | effect; consequence | effect: "Decides when an examiner can read the other examiners’ preliminary reports in the portal: once every examiner has submitted, once they have submitted their own, or never." consequence: "Takes effect at once, including for examinations in progress." |

### Admissions, Clearing and UCAS

| R | Key | Field | New value |
|---|---|---|---|
| R-83 | `admissions.applicantPortal.enabled` | effect | "If set to no, applicants can still sign in, see their applications and upload evidence for conditions, but cannot accept or decline an offer or withdraw an application in the portal; they are told to contact admissions." |
| R-84 | `admissions.applicantPortal.enabled` | checklistItem; reference | checklistItem: `'A-71'`; reference: "Phase 5 D-39" |
| R-85 | `admissions.applicantPortal.readOnlyChannels` | defaultRationale | "UCAS and Clearing applicants reply in UCAS Hub; replying in two places would conflict." |
| R-86 | `admissions.applicantPortal.readOnlyChannels` | effect | "Applicants on these routes can see their application and upload evidence for conditions in the portal, but must accept, decline or withdraw through the other channel." |
| R-87 | `clearing.opensAt` | effect | "Clearing calls cannot be recorded before this time, or at all while either the opening or the closing time is not set." |
| R-88 | `clearing.closesAt` | effect | "Clearing calls cannot be recorded from this time." |
| R-89 | `clearing.verbalOfferHours` | effect | "Sets the expiry date of a verbal Clearing offer: the date this many hours after the call. A reply after the end of that date is refused." |
| R-90 | `ucas.outbound.transport` | type | `{ kind: 'choice', options: [ { code: 'manual-file', label: 'Staff upload a file to UCAS' }, { code: 'simulator', label: 'UCAS simulator (test and demonstration sites only)' } ] }` |
| R-91 | `ucas.outbound.transport` | effect | "Either way, the system produces a file of decisions for staff to upload to UCAS. With the simulator, a stand-in for UCAS also replies, and its replies mark decisions as matched with UCAS. On a live site that would show decisions as confirmed by UCAS when UCAS has not received them, so it is refused there." |
| R-92 | `ucas.outbound.transport` | defaultRationale | "No direct connection to UCAS is built yet, so staff upload the file." |
| R-93 | `ucas.outbound.transport` | checklistItem; reference | checklistItem: `'A-56'`; reference: "Phase 3 D-14 and D-15" |
| R-94 | `ucas.reconciliation.workingDays` | label | "Time for UCAS to confirm a decision" |
| R-95 | `ucas.reconciliation.workingDays` | purpose | "How long a decision sent to UCAS may wait for a matching status from UCAS before staff are asked to look at it." |
| R-96 | `ucas.reconciliation.workingDays` | defaultRationale | "Two working days keeps the institution’s record and UCAS in step without false alarms." |
| R-97 | `ucas.reconciliation.workingDays` | effect | "A sent decision with no matching status from UCAS after this many working days is flagged as needing attention. Bank holidays and the institution’s closure days are not counted." |
| R-98 | `ucas.reconciliation.workingDays` | consequence | "Takes effect at once for every decision still waiting for UCAS." |
| R-99 | `ucas.reconciliation.workingDays` | checklistItem | `null` (A-65 is the timetabling item) |
| R-100 | `ucas.reconciliation.workingDays` | reference | "Phase 3 D-14" |

### Immigration and right to study

| R | Key | Field | New value |
|---|---|---|---|
| R-101 | `rightToStudy.scope` | type | `{ kind: 'choice', options: [ { code: 'all', label: 'Every entrant, including British and Irish citizens' }, { code: 'sponsored', label: 'Sponsored students, and anyone not recorded as British or Irish' }, { code: 'none', label: 'Nobody (only for an institution without a sponsor licence)' } ] }` |
| R-102 | `rightToStudy.scope` | purpose | "Which students must have their right to study checked before they first register." |
| R-103 | `rightToStudy.scope` | defaultRationale | "A sponsor must take steps to make sure every student who is subject to immigration control has permission to study (UKVI sponsor guidance). Checking every entrant is the simplest way to make sure no one is missed." |
| R-104 | `rightToStudy.scope` | effect | "A student in scope cannot complete initial registration until a check finds them eligible; a sponsored student also needs a UK entry date and an assigned CAS. At any registration, an expired permission blocks. With the second choice, a student is exempt only if their nationality is recorded as British or Irish; an unknown nationality is checked." |
| R-105 | `rightToStudy.scope` | consequence | "Applies to registrations from the change; checks already recorded stay. ‘Nobody’ is refused while the institution records that it holds a sponsor licence." |
| R-106 | `ukvi.holdsSponsorLicence` | effect | "If set to no, the institution may choose to check nobody’s right to study. Nothing else changes." |
| R-107 | `ukvi.holdsSponsorLicence` | consequence | "Does not change records already held. It cannot be set to yes while right-to-study checks are set to ‘Nobody’: change that first." |
| R-108 | `rightToStudy.expiryWarningDays` | purpose | "How far ahead a student is warned, and staff are shown, that the student’s permission to stay is ending." |
| R-109 | `rightToStudy.expiryWarningDays` | effect | "This many days before the expiry date, the student gets one portal message asking for their new permission, and appears on the right-to-study list for staff. When a sponsored student’s permission has expired, a UKVI alert is raised." |
| R-110 | `rightToStudy.expiryWarningDays` | consequence | "Applies from the next daily check. A student already warned is not warned again." |
| R-111 | `cas.approverMustDiffer` | defaultRationale | "One person both preparing and assigning a CAS is the weakest point in a UKVI compliance audit." |
| R-112 | `cas.approverMustDiffer` | consequence | "Applies to CAS approved after the change. It may be switched off only for a sponsor with fewer than two CAS users, with the Authorising Officer’s recorded reason and reference, and every CAS assigned while it is off must be reviewed. Until the system records the reason and lists those CAS, it cannot be switched off here." |

### Privacy

| R | Key | Field | New value |
|---|---|---|---|
| R-113 | `privacy.aggregate.minimumCellSize` | purpose | "The smallest group of people the system’s outgoing summary figures may show, so individuals cannot be identified." |
| R-114 | `privacy.aggregate.minimumCellSize` | defaultRationale | "Hiding any group of fewer than five people is common UK practice for statistics about individuals. HESA’s own method is different (it rounds counts to the nearest five), so apply HESA’s method to anything published from HESA data." |
| R-115 | `privacy.aggregate.minimumCellSize` | effect | "In the summary figures the system sends out (the OfS B3 and participation figures, estates occupancy and curriculum counts), a count from 1 up to one below this number, or a rate based on fewer people than this, is hidden. A zero is shown. Staff screens and other reports are not changed." |
| R-116 | `privacy.restriction.notifyRecipientsOnLift` | defaultRationale | "UK GDPR Article 19 requires each recipient to be told when processing is restricted. The law does not require them to be told when it is lifted, but a system that stopped using the data needs to know it may start again." |
| R-117 | `privacy.restriction.notifyRecipientsOnLift` | effect | "If set to yes, each system that was told about the restriction is told when it is lifted. If set to no, they are not told, and may go on withholding the student’s data until someone tells them." |

### Documents

| R | Key | Field | New value |
|---|---|---|---|
| R-118 | `documents.publicVerification.enabled` | effect | "If set to no, the public checking page refuses every check, by code or by uploaded file, and says the institution does not offer it." |
| R-119 | `documents.publicVerification.enabled` | consequence | "Takes effect at once: codes printed on documents already issued stop working on the public page." |
| R-120 | `documents.publicVerification.discloseFacts` | purpose | "Whether a successful check shows what the document says, or only whether it is genuine." |
| R-121 | `documents.publicVerification.discloseFacts` | defaultRationale | "The person checking already holds the document, so showing what it says reveals nothing new and lets them see it matches." |
| R-122 | `documents.publicVerification.discloseFacts` | effect | "If set to yes, a check of a genuine or replaced document shows the holder’s name, the qualification, the classification, the award date and the issue date. If set to no, it shows only whether the document is genuine, and who issued it. A revoked document never shows details." |
| R-123 | both `documents.publicVerification.*` | checklistItem; reference | checklistItem: `'A-63'`; reference: "Phase 3 D-21" |

### Timetabling

| R | Key | Field | New value |
|---|---|---|---|
| R-124 | `timetabling.staleAfterHours` | defaultRationale | "A weekly update from the timetabling system is normal outside module selection; longer usually means the feed has stopped. A shorter limit of 24 hours while a selection window is open has been decided and is not built yet." |
| R-125 | `timetabling.staleAfterHours` | effect | "The Timetables page marks a period’s timetable as out of date when it has not been updated for this long, as a warning that clash checks may be using old data. Clash checks themselves do not change." |
| R-126 | `timetabling.staleAfterHours` | checklistItem | `'A-65'` |
| R-127 | `timetabling.staleAfterHours` | reference | "Phase 4 D-24; SME-40" |

### References and checklist items not given above

| R | Key | Field | New value |
|---|---|---|---|
| R-128 | `institutionName`, `academicYearStartMonth` | reference | "No decision record (institution identity)" |
| R-129 | `defaultLocale`, `defaultCurrencyCode` | reference | "No decision record (globalisation settings)" |
| R-130 | `registrationTermsVersion` | reference | "Phase 2 D-8 and D-10; CMA182" |
| R-131 | `registration.financialHoldBlocks` | reference | "Phase 2 D-8; Phase 3 D-18" |
| R-132 | `financialRegistration.slcCountsAsArranged` | reference | "Phase 3 D-18" |
| R-133 | `nonRegistrationMinContactAttempts`, `nonRegistrationNoticeDays` | reference | "Phase 2 D-9; SME-32" |
| R-134 | `access.applicantAccountEndDays` | reference | "Phase 5 D-38 and D-39" |
| R-135 | `pgr.examinerAccess.graceDays` | reference | "Phase 5 D-38" |
| R-136 | `moduleSelection.windowEnforcement` | checklistItem; reference | checklistItem: `'A-67'`; reference: "Phase 4 D-29; SME-41" |
| R-137 | `moduleSelection.allocation.priority` | reference | "Phase 4 D-30" |
| R-138 | `clearing.opensAt`, `clearing.closesAt`, `clearing.programmeIds`, `clearing.verbalOfferHours` | reference | "Phase 2 D-13; BL-046" |
| R-139 | `rightToStudy.scope`, `ukvi.holdsSponsorLicence` | reference | "Phase 3 D-17; BL-182" |
| R-140 | `cas.approverMustDiffer` | reference | "SME-26; ADR-043 §3; BL-454" |
| R-141 | `examBoard.pack.blockOnRuleDrift` | (see R-79) | — |
| R-142 | `rules.builtInDefaults` | reference | "SME-9; BL-391" (unchanged; listed for completeness) |

Text not listed here was checked against its reader and is accepted as written. That covers the labels, purposes and remaining fields of `defaultLocale` (purpose, rationale), `calendar.bankHolidays.source`, `clearing.programmeIds`, `privacy.*` labels, and the section titles and descriptions.

## Product decisions and other work passed on

| ID | Item | Kind | To |
|---|---|---|---|
| P-1 | Settings with no reader, or duplicated on the Globalisation page: `institutionName`, `academicYearStartMonth`, `ukprn`, `hesaSubscriberId`, `ucasProviderCode`, `defaultLocale`, `defaultCurrencyCode`, and the two time zones. Choose for each: (a) wire it (UKPRN and HESA identifier into the returns, UCAS code into the decision file, `institutionName` replacing the tenant display name on documents); (b) remove it from the catalogue and point to the screen that owns it; or (c) make the Globalisation page read and write these keys, so there is one source. Proposed default: (c) for language, currency and time zone; (a) for the identifiers when each return is built; remove `academicYearStartMonth` unless a reader is planned. | Architecture and product decision | Solutions architect, with the sme-decision-maker for the identifiers |
| P-4 | Should a declined, lapsed or withdrawn offer end the application, so that the applicant's account period starts? D-39 left "how long unsuccessful applicants keep accounts" to the institution. Proposed default: an application with no live offer and no reply for 30 days after its last offer ends is treated as ended. | Product decision | sme-decision-maker |
| P-5 | Whether to offer HESA's rounding method as a second choice for aggregate outputs, alongside "hide below N". Proposed default: no new choice for Beta; the R-114 text tells the institution which to use. | Product decision | sme-decision-maker, with the DPO and the planning lead |
| P-6 | `examBoard.pack.blockOnRuleDrift`, `moduleSelection.windowEnforcement` and timetable staleness are already decided (SME-19, SME-41, SME-40) and are not built. These are not new decisions; they are BL-189, BL-554 and BL-553. When each lands, the default and the interim sentence in R-63, R-77 and R-124 must be updated. | Engineering (decided) | Engineering |

## Open questions

| ID | Question | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| OQ-1 | Should the right-to-study default stay "Every entrant" now that Document 2 para 2.3 limits the duty to students subject to immigration control? | **Yes, keep it.** Checking every entrant is the safe default for a new adopter whose nationality data may be incomplete. The second choice already covers the para 2.3 population, and an unknown nationality is checked. Only the text was wrong. | Reviewer judgement | High | Authorising Officer |
| OQ-2 | Who owns the financial-hold block? | **The Director of Finance, with the Academic Registrar.** A block on study is an academic sanction (CMA182), and A-34 makes the parallel graduation hold the Registrar's. | Reviewer judgement | High | Academic Registrar |
| OQ-3 | Who owns the statutory identifiers? | **The Head of Planning**, per A-85's "planning or regulatory affairs" lead. | Reviewer judgement | Medium | Academic Registrar |
| OQ-4 | Should `cas.approverMustDiffer` be on the screen at all before BL-454? | **Yes, shown, but refusing "no"** (C2). Hiding it would hide a safeguard. Offering "no" breaks ADR-043 §3. | Reviewer judgement | High | Authorising Officer |
| OQ-5 | Is the default "Product default: <value>. <rationale>" line plain enough once decision codes are removed? | Yes, with R-texts that do not repeat the value. Presentation itself is for the accessibility auditor. | Reviewer judgement | Medium | Accessibility auditor |
| OQ-6 | P-1, P-4, P-5 | Passed on, as above. | Product decision | — | As listed |

## Organisation facts and checklist corrections

No new organisation facts were found: each setting that needs one already has a checklist item, once the C1 mappings are applied. These corrections to existing checklist rows are proposed, with a safe default for each:

| Line | Row | Correction | Safe default until corrected |
|---|---|---|---|
| L-1 | A-64 | "Inbound publication items refused until the type is set to `curriculum-system`" is planned (BL-552), not built. Say so in the Status column. | Treat both systems as able to write a type set to `srs`; do not send those types from the curriculum system. |
| L-2 | A-17 | British and Irish citizens are exempt only under scope `sponsored`; under `all` they are checked. | Scope `all`. |
| L-3 | A-73 | The owner should be the Academic Registrar until BL-642, then the planning or regulatory lead under A-85; not the Head of UKVI compliance. | England and Wales. |
| L-4 | A-55 | Add the Clearing window and programmes (`clearing.opensAt`, `clearing.closesAt`, `clearing.programmeIds`), which the screen links to A-55, to the row's description. | No window: Clearing closed. |

## Ratification

- The **Academic Registrar** ratifies the outcome once C1 to C5 are met. They check R-01 to R-12, R-17 to R-79 and R-124 to R-142, and the answers to OQ-2 and OQ-3.
- The **Head of Admissions** checks R-83 to R-100 and P-4.
- The **Authorising Officer** checks R-101 to R-112 and OQ-1, and confirms C2.
- The **Data Protection Officer** checks R-113 to R-123 and P-5.
- The **solutions architect** decides P-1.

## Not checked

- Tests were not run; every effect was read from the code at `845646b` and the uncommitted screen.
- The presentation (focus order, `aria-describedby`, the disclosure widget, colour) is the accessibility auditor's part of BL-650 and was not reviewed, beyond F-42.
- The CMA182 and QAA texts were not re-read. HESA's own page refused automated access, so its rounding method is taken from the search summary and the NI adoption page.
- The OpenAPI description of `GET /tenant/configuration/catalogue` was not compared with the catalogue.
