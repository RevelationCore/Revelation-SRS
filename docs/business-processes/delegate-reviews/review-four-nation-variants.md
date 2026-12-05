# Delegate review: Four-nation, provider-type and mode variants (BL-157)

> Date: 2026-11-28
> Backlog item: BL-157
> Items reviewed: OQ-2, "Which national, provider-type and mode variants require configuration?", on the 44 process pages BP-01-001 to BP-01-007, BP-04-001 to BP-04-006, BP-05-001 to BP-05-011, BP-06-001 to BP-06-006, BP-07-001 to BP-07-008 and BP-08-001 to BP-08-006 (variation sections unchanged since 2026-07-26)
> Pre-review verified: [pre-review-four-nation-variants.md](../pre-reviews/pre-review-four-nation-variants.md) (2026-11-21; Major 9, Minor 6, Observation 4)
> Roles taken (from the [SME review register](../sme-review-register.md)): **England regulation** (OfS), **Scotland regulation/funding** (SFC), **Wales regulation/funding** (Medr) and **Northern Ireland regulation/funding** (DfE NI), acting together as the pages' "Four-nation SME"
> Nomination: Reviewed by the AI nominated reviewer (England, Scotland, Wales and Northern Ireland regulation) under the product owner's nomination, 2026-11-28. This is an AI delegate review. No named person has reviewed, approved or signed off anything in this record.
> Code read: branch `phase-1-security-isolation` at 90956d9, 2026-11-28

## Sources consulted

| Source | Version or date | Used for |
|---|---|---|
| OfS, "New tighter controls of subcontractual courses" ([press release](https://www.officeforstudents.org.uk/news-blog-and-events/press-and-media/new-tighter-controls-of-subcontractual-courses-to-protect-the-interests-of-students-and-taxpayer-money/)) | 12 March 2026, read 2026-11-28: condition **E10** (subcontracting) in force 31 March 2026, with a "subcontractual information source" | Partnership variant (F-07) |
| OfS [regulatory framework](https://www.officeforstudents.org.uk/publications/regulatory-framework-for-higher-education-in-england/) | Located 2026-11-28: E6 harassment and sexual misconduct (from 1 August 2025); E7 to E9 governance | England-only conditions |
| Medr, [Medr/2026/20, in-year HESA student record data collection](https://www.medr.cymru/en/News/medr-2026-20-in-year-hesa-student-record-data-collection-expectations-and-funding-for-welsh-higher-education-providers/) | 19 May 2026, read 2026-11-28: one in-year collection point from 2028/29 for 13 Category A providers; trial 2027/28 | BP-07-001, BP-07-006 |
| Medr, Register of HE providers and Regulatory Framework | Register in force 1 August 2026; all requirements from August 2027; categories HE (Core) and HE (Alternative) (search results read 2026-11-28) | Provider type in Wales |
| SFC, *Early Statistics and Early Access Returns 2025-26, notes of guidance* | Issued 21 November 2025 (located 2026-11-28, not read in full) | BP-07-005 |
| Tertiary Education and Training (Funding and Governance) (Scotland) Act 2026 (Scottish Parliament briefings SB 25-16, SB 26-03; gov.scot) | Read in summary 2026-11-28: SFC takes on apprenticeship funding with an Apprenticeship Committee; student support consolidated in SAAS | Scottish apprenticeships and student support |
| DfE NI higher education statistics | Read in summary 2026-11-28: NI provider data comes through the HESA (Data Futures) student record | BP-07-007 |
| Welsh Language Standards (No. 6) Regulations 2017; Equality Act 2010 (extent GB); DDA 1995 and SENDO 2005 (NI) | As in the pre-review | Wales language; NI disability law |
| [Backlog](../../product/backlog.csv) BL-303 to BL-313, BL-070, BL-121, BL-293; `git log --since=2026-11-21` | Read 2026-11-28 | What is tracked or fixed (73d40dd fixed HESA MODE, BL-307) |

The SFC, Medr and DfE NI field specifications, the current Data Futures coding manual, SAAS provider guidance and the ILR, FES, LLWR and CSR specifications were not read in full. Rows that depend on them say so.

## Outcome

**Accepted with conditions.** Reviewed by the AI nominated reviewer (England, Scotland, Wales and Northern Ireland regulation) under the product owner's nomination, 2026-11-28. Outcome: Accepted with conditions. Ratifiable by each nation's regulation reviewer named in the register, at an adopting provider in that nation.

The pre-review's analysis stands and is accurate against the code, with one fix since (HESA MODE). OQ-2 is answered here for every area and every page, and can be closed on all 44 pages: the answer says which variants are configuration and which are code, and every code gap is a tracked backlog row. The conditions restrict **which tenants** the product may serve until the code gaps close; they are not reasons to keep OQ-2 open.

| # | Condition (testable) | Who acts | Backlog |
|---|---|---|---|
| C1 | A tenant records its nation, regulators and provider type, and regulator features (OfS pages, B3 extracts, SLC-only finance) are gated by them. Until it ships, only English providers registered with the OfS are supported tenants (F-01, F-13) | Engineering; product owner states the scope | BL-303 |
| C2 | No Scottish tenant before framework-neutral levels (SCQF 7 to 12, with SCQF 9 and 10 distinct) and Scottish decision values exist (F-02, F-15) | Product owner (scope); engineering | BL-304; new line for F-15 |
| C3 | No Welsh university tenant before a language choice in both apps, correspondence in the recorded language and the `cy`/`cy-GB` mismatch fixed, since the Welsh Language Standards are statutory for them (F-12) | Product owner (scope); engineering | New |
| C4 | No English lead provider with subcontracted (franchised) provision before a delivery-partner model exists that can feed the E10 subcontractual information source (F-07, raised by NF-1) | Product owner (scope); engineering | BL-309 (raise to P1) |
| C5 | BP-04-004 and the BP-04 pages name the NI disability framework for NI providers (F-08) | Project | BL-310, BL-313 |
| C6 | The variation sections of the 44 pages are rewritten from the area answers below (F-16) | Project | BL-313 |

## Pre-review findings, verified

| ID | Severity | Verdict | Evidence |
|---|---|---|---|
| F-01 | Major | **Upheld** | Only `calendar.division` is nation-aware (`working-days.ts:13-16`); no `jurisdiction` key anywhere in `apps/api/src` or `packages/db/src`; BL-303 open |
| F-02 | Major | **Upheld** | `fheq_level` smallint and non-extensible `fheq-level`; no `scqf` in code; BL-304 open |
| F-03 | Major | **Upheld** | Two algorithms only (`award-service.ts`); BL-305 open |
| F-04 | Major | **Upheld, changed** | Still no apprenticeship model (BL-306). Changed: in Scotland the 2026 Act moves apprenticeship funding to the SFC, so a Scottish Graduate Apprenticeship becomes an SFC funding matter as well as a mode |
| F-05 | Major | **Upheld, changed: Minor** | MODE now comes from a value-set crosswalk checked against the HESA set (73d40dd, BL-307, migration 0016). `YEARPRG` is still hard-coded to 1 and `SBJCA` taken from `owning_school` (`hesa-service.ts:864-866`); that remainder belongs to the Data Futures mapping, BL-293 |
| F-06 | Major | **Upheld** | No SAAS anywhere in code or migrations; BL-308 open. Reinforced: SAAS is to hold all Scottish student support funding |
| F-07 | Major | **Upheld, changed** | No delivery partner (`catalogue.ts`). Severity rises in practice: OfS condition E10 has been in force since 31 March 2026 (NF-1). Condition C4 |
| F-08 | Major | **Upheld** | BP-04-004 variation text still says only "provider regulations and Department for the Economy context" (page lines 136-138); BL-310 open |
| F-09 | Major | **Upheld** | No ILR, FES, LLWR or CSR support; scope decision Q-1 below |
| F-10 | Minor | **Upheld** | Only `grade-scale-a-level`; BL-311 open |
| F-11 | Minor | **Upheld** | No index code beside `imdDecile`; BL-312 open |
| F-12 | Minor | **Upheld, changed: Major for Welsh universities** | `EngagementCasePage.tsx:88` still offers `cy`; no language switcher. Statutory for Welsh universities, so a scope condition (C3) |
| F-13 | Minor | **Upheld** | `Layout.tsx:163` shows OfS to every tenant; part of BL-303 |
| F-14 | Minor | **Upheld** | No ombudsman references in `apps/api/src`; BL-310 |
| F-15 | Minor | **Upheld** | `decision-code` not extensible; no backlog row of its own (new line below) |
| F-16 | Observation | **Upheld** | Pages unchanged; BL-313 |
| F-17 | Observation | **Upheld, changed** | Medr has since set an in-year HESA collection from 2028/29 (NF-2) |
| F-18 | Observation | **Upheld** | Configuration that already works, as listed |
| F-19 | Observation | **Upheld** | Data protection is UK-wide |

Counts: Resolved since 0; Upheld 14 (F-01, F-02, F-03, F-06, F-08, F-09, F-10, F-11, F-13, F-14, F-15, F-16, F-18, F-19), Upheld, changed 5 (F-04, F-05, F-07, F-12, F-17); Not upheld 0.

## New findings

| ID | Severity | What is wrong | Evidence | What to change |
|---|---|---|---|---|
| NF-1 | Major | OfS condition E10 (subcontracting) has applied since 31 March 2026. An English lead provider must keep a subcontractual information source and oversee each partner's students; the SRS cannot say which students are taught by which partner | OfS press release, 12 March 2026; `catalogue.ts` | Raise BL-309 to P1 and scope it to what E10 and HESA collaborative provision need first (partner, arrangement type, per enrolment) |
| NF-2 | Minor | Medr requires an in-year HESA student record collection from 2028/29 (trial 2027/28) for Category A providers. The collection model handles one snapshot per collection, so it can hold this, but the in-year cut-off and population rules are not modelled | Medr/2026/20; `regulatory-collection-service.ts` | Add to BL-293 (Data Futures mapping): an in-year collection type and cut-off date per tenant |
| NF-3 | Minor | BP-07-005 names no specific SFC return. For universities SFC runs the Early Statistics and Early Access Returns, in addition to HESA | SFC notes of guidance 2025-26 (21 November 2025) | Name it on BP-07-005; its fields go into BL-070 |
| NF-4 | Observation | Fee status for Scottish and NI providers needs `ruk` (rest of UK); `fee-status-code` is extensible, so this is configuration, but no value is seeded | `0000_baseline.sql` (`fee-status-code`: home, overseas, islands, not-assessed) | Record as configuration on the BP-01 and BP-07-002 pages |
| NF-5 | Observation | OfS E6 (harassment and sexual misconduct) is England-only and affects student-support case handling, but no process page covers it. It is outside BL-157's 44 pages | OfS framework | Note as a scope bound on BP-04; no code change proposed |

## Answer to OQ-2, by process area

"Config" can be set today (value sets, rules, workflows, retention rows, calendar division, tenant settings). "Config once BL-303" needs only the tenant jurisdiction setting. "Code" needs schema or code, with its backlog row. Apply each area answer to every page in the area; the page table below lists only what is specific to a page.

| Area | Nations | Provider type | Mode |
|---|---|---|---|
| **01 Recruitment and admissions** | Config: application channels; qualification types (Highers, Advanced Highers, Welsh Baccalaureate, Irish Leaving Certificate); fee-status values including `ruk` (NF-4); Clearing and results-day windows (SQA results early August, A level mid-August); Welsh communication locale. Code: grade scales (BL-311); deprivation index by nation, with SIMD for Scotland instead of POLAR (BL-312). Immigration is reserved: CAS has no nation variant | Config for universities and OfS-registered alternative providers. Code: partner-routed applications for franchised provision (BL-309) | Config: full-time, part-time, sandwich, distance on the offer. Code: apprenticeship offers needing an employer (BL-306); part-time Student-route eligibility is not enforced |
| **04 Learning, engagement and support** | Config: engagement policies, the UKVI attendance rule (UK-wide), DSA bodies as values (SFE, SFW, SFNI through SLC; SAAS for Scotland), EC deadlines on the division calendar. Config once BL-303: legal-basis text; **NI providers apply the DDA 1995 Part 4 as amended by SENDO 2005, not the Equality Act 2010** (BL-310). Code: correspondence in the recorded language for Welsh providers (C3); SAAS attendance confirmation (BL-308) | No provider-type variant beyond partner delivery (BL-309) | Code: off-the-job training evidence for apprentices (BL-306) |
| **05 Assessment and results** | Config: component types, late-penalty rules, pass marks and compensation per programme, board membership and quorum, external examiner roles (QAA Quality Code is UK-wide). Config once BL-303: ombudsman named on outcome letters (OIA for England and Wales, SPSO for Scotland, NIPSO for NI; BL-310). Code: SCQF and CQFW levels (BL-304); grading scales that are not percentages; Welsh-language theses and student views (C3) | No variant | No variant |
| **06 Progression, awards and graduation** | Config: progression rules, resit caps, boundaries, classification values (ordinary, unclassified), ceremonies, document types. Code: Scottish ordinary-or-honours decision values (new line, F-15); level and year weighting (BL-305); SCQF levels (BL-304); bilingual Welsh award documents (C3) | Code: validated and franchised awards (BL-309) | No variant |
| **07 Regulatory and statutory reporting** | Config: which collections a tenant makes, under the regulator codes `HESA`, `OFS`, `SFC`, `MEDR`, `DFE-NI`; funding-source values; `slcCountsAsArranged`; the UKVI attendance threshold. Config once BL-303: OfS extracts shown only to OfS-registered tenants. Code: Data Futures mapping including Medr in-year collection (BL-293, NF-2); SFC Early Statistics, Medr and DfE NI specifications (BL-070, NF-3); SAAS exchange (BL-308); validation rule sets per regulator | Code: FE-college returns (ILR, FES, LLWR, CSR) only if Q-1 brings colleges into scope; E10 subcontracted-provision data (BL-309) | Config, now that MODE is crosswalked (BL-307) |
| **08 Record governance and lifecycle** | Config: retention schedules (tenant rows, which can hold a Public Records (Scotland) Act 2011 records-management plan for Scottish providers), the division calendar for rights deadlines, match thresholds, Welsh communication preference. UK GDPR, DPA 2018 and the Data (Use and Access) Act 2025 are UK-wide, as is the one-month subject access deadline. FOI: 20 working days under both FOIA and FOISA (config) | No variant | No variant |

## Answer to OQ-2, by page

Every page: **OQ-2 answered; close**, applying its area answer above plus the page-specific point here. "Low" marks a page where the specification-dependent part must be re-checked when BL-070 or BL-293 delivers the specification; the configuration answer itself is settled.

| Page | Page-specific point beyond the area answer | Confidence |
|---|---|---|
| [BP-01-001](../01-recruitment-and-admissions/bp-01-001-receive-an-application.md) | Channel `partner` only with BL-309 | Medium |
| [BP-01-002](../01-recruitment-and-admissions/bp-01-002-assess-an-application.md) | Contextual-offer policy per tenant; index per nation (BL-312) | Medium |
| [BP-01-003](../01-recruitment-and-admissions/bp-01-003-make-and-manage-an-offer.md) | `ruk` fee status for Scottish and NI providers (NF-4) | Medium |
| [BP-01-004](../01-recruitment-and-admissions/bp-01-004-confirm-offer-conditions.md) | Scottish results-day timing as a period setting | Medium |
| [BP-01-005](../01-recruitment-and-admissions/bp-01-005-create-and-assign-a-cas.md) | None by nation (immigration is reserved); remove the admissions-qualification text from its variation section | High |
| [BP-01-006](../01-recruitment-and-admissions/bp-01-006-place-an-applicant-through-clearing.md) | UCAS is UK-wide; Scottish Clearing timing as a period setting | High |
| [BP-01-007](../01-recruitment-and-admissions/bp-01-007-convert-an-accepted-applicant-to-a-prospective-student-record.md) | Funding source values SAAS, SFW, SFNI; SCQF level (BL-304) | Medium |
| [BP-04-001](../04-learning-engagement-and-support/bp-04-001-record-attendance-and-academic-engagement-evidence.md) | SAAS attendance confirmation (BL-308) | Medium |
| [BP-04-002](../04-learning-engagement-and-support/bp-04-002-investigate-and-respond-to-non-engagement.md) | Welsh correspondence (C3) | Medium |
| [BP-04-003](../04-learning-engagement-and-support/bp-04-003-review-pgr-progress-and-milestones.md) | None by nation | High |
| [BP-04-004](../04-learning-engagement-and-support/bp-04-004-manage-a-reasonable-adjustment-case.md) | NI legal framework (C5); DSA body per nation as a value | High |
| [BP-04-005](../04-learning-engagement-and-support/bp-04-005-manage-exceptional-circumstances.md) | Ombudsman on the review route (BL-310) | High |
| [BP-04-006](../04-learning-engagement-and-support/bp-04-006-distribute-an-approved-support-outcome.md) | None | High |
| [BP-05-001](../05-assessment-and-results/bp-05-001-establish-assessment-structures.md) | SCQF credit as a `credit-framework-code` value (config); levels are code (BL-304) | Medium |
| [BP-05-002](../05-assessment-and-results/bp-05-002-create-examination-entries-and-accommodations.md) | None | High |
| [BP-05-003](../05-assessment-and-results/bp-05-003-receive-or-enter-marks.md) | Non-percentage grading scales are code | Medium |
| [BP-05-004](../05-assessment-and-results/bp-05-004-moderate-and-confirm-marks.md) | None | High |
| [BP-05-005](../05-assessment-and-results/bp-05-005-determine-a-module-result.md) | Level-dependent rules under SCQF (BL-304) | Medium |
| [BP-05-006](../05-assessment-and-results/bp-05-006-investigate-academic-misconduct.md) | Ombudsman on outcome letters (BL-310) | Medium |
| [BP-05-007](../05-assessment-and-results/bp-05-007-prepare-an-exam-board-and-data-pack.md) | None | High |
| [BP-05-008](../05-assessment-and-results/bp-05-008-complete-external-examiner-review.md) | None | High |
| [BP-05-009](../05-assessment-and-results/bp-05-009-ratify-and-publish-results.md) | Welsh-language student view (C3) | High |
| [BP-05-010](../05-assessment-and-results/bp-05-010-submit-and-examine-a-pgr-thesis.md) | A language field on the thesis for Welsh-medium submission (C3) | Medium |
| [BP-05-011](../05-assessment-and-results/bp-05-011-correct-a-ratified-academic-outcome.md) | Ombudsman reference (BL-310) | Medium |
| [BP-06-001](../06-progression-awards-and-graduation/bp-06-001-determine-progression.md) | Scottish ordinary-or-honours decision values (new line) | Medium |
| [BP-06-002](../06-progression-awards-and-graduation/bp-06-002-manage-reassessment-referral-or-repeat-study.md) | "Resit diet" terminology for Scottish providers as a relabel | High |
| [BP-06-003](../06-progression-awards-and-graduation/bp-06-003-determine-and-confer-an-award.md) | Scottish honours on the honours years only (BL-305) | Medium |
| [BP-06-004](../06-progression-awards-and-graduation/bp-06-004-issue-award-documentation-and-hear.md) | Bilingual Welsh certificates and transcripts (C3) | Medium |
| [BP-06-005](../06-progression-awards-and-graduation/bp-06-005-determine-graduation-eligibility-and-attendance.md) | None | High |
| [BP-06-006](../06-progression-awards-and-graduation/bp-06-006-record-successful-pgr-completion.md) | None | High |
| [BP-07-001](../07-regulatory-and-statutory-reporting/bp-07-001-prepare-and-submit-hesa-student-data.md) | Medr in-year collection from 2028/29 (NF-2); Data Futures (BL-293) | Low |
| [BP-07-002](../07-regulatory-and-statutory-reporting/bp-07-002-exchange-registration-attendance-and-changes-with-student-finance-bodies.md) | SAAS (BL-308); part-time and distance eligibility differ by funder | Medium |
| [BP-07-003](../07-regulatory-and-statutory-reporting/bp-07-003-manage-student-sponsor-reporting-and-compliance.md) | None by nation; remove the SFC/SAAS text from its variation section | High |
| [BP-07-004](../07-regulatory-and-statutory-reporting/bp-07-004-produce-ofs-regulatory-extracts.md) | England only; E10 subcontracting data (NF-1) | Medium |
| [BP-07-005](../07-regulatory-and-statutory-reporting/bp-07-005-produce-scottish-funding-council-returns.md) | SFC Early Statistics and Early Access Returns (NF-3); FES only for colleges | Low |
| [BP-07-006](../07-regulatory-and-statutory-reporting/bp-07-006-produce-medr-regulatory-and-funding-returns.md) | Medr conditions in full from August 2027; HE (Core) or HE (Alternative) category as a tenant setting | Low |
| [BP-07-007](../07-regulatory-and-statutory-reporting/bp-07-007-produce-department-for-the-economy-returns.md) | DfE NI receives HESA data; CSR only for FE colleges | Low |
| [BP-07-008](../07-regulatory-and-statutory-reporting/bp-07-008-resolve-a-statutory-submission-data-quality-issue.md) | Validation rule sets per regulator (BL-070) | Medium |
| [BP-08-001](../08-record-governance-and-lifecycle/bp-08-001-resolve-a-duplicate-or-uncertain-identity.md) | None | High |
| [BP-08-002](../08-record-governance-and-lifecycle/bp-08-002-correct-personal-or-enrolment-data.md) | None | High |
| [BP-08-003](../08-record-governance-and-lifecycle/bp-08-003-fulfil-a-data-subject-access-request.md) | None | High |
| [BP-08-004](../08-record-governance-and-lifecycle/bp-08-004-assess-restriction-rectification-or-erasure-rights.md) | None | High |
| [BP-08-005](../08-record-governance-and-lifecycle/bp-08-005-retain-archive-and-dispose-of-student-records.md) | Public Records (Scotland) Act 2011 records-management plan as retention rows | High |
| [BP-08-006](../08-record-governance-and-lifecycle/bp-08-006-audit-access-and-material-record-changes.md) | None | High |

## Open questions

| ID | Question | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| BL-157 / OQ-2 (44 pages) | Which variants need configuration? | As the area and page tables above; close on all 44 | Reviewer judgement (settled) | Per row | Each nation's regulation reviewer |
| Q-1 | Which nations and provider types at Beta? | Passed to the sme-decision-maker with a proposed default: English universities and OfS-registered alternative providers only, until C1 to C4 are met for each further nation or type; FE colleges with HE and apprenticeships out of scope until decided | Product decision | Medium | Product owner |
| Q-2 | Framework-neutral levels now? | Yes, before any Scottish tenant (C2); for the architect to design (BL-304) | Reviewer judgement (settled); design for the architect | High | Solutions architect |
| Q-3 | SAAS as a delivery-ledger flow? | Yes: tracked hand-off first, live connector later (BL-308) | Reviewer judgement (settled) | Medium | Student finance reviewer |
| Q-4 | Welsh-language service a launch requirement for Welsh tenants? | Yes for Welsh universities, which the Standards bind (C3) | Reviewer judgement (settled) | High | Welsh-language compliance officer at a Welsh provider |
| Q-5 (new) | The tenant's nation, regulators, provider type, Medr category and OfS registration category | Organisation fact, once BL-303 exists; checklist line returned | Organisation fact | High | Head of planning or regulatory affairs |

## Ratification

Each nation's regulation reviewer, at an adopting provider in that nation, must ratify the rows for that nation: the OfS reviewer the England rows and NF-1; the SFC reviewer the Scotland rows, NF-3 and C2; the Medr reviewer the Wales rows, NF-2 and C3; the DfE NI reviewer the NI rows and C5. The low-confidence rows (BP-07-001, BP-07-005 to BP-07-007) are re-checked when the specifications arrive under BL-070 and BL-293.
