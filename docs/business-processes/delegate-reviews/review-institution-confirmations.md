# Delegate review: Institution confirmations for gap-closure decisions D-1 to D-46

> Date: 2026-11-28
> Backlog item: BL-125
> Items reviewed: the 40 "Institution must confirm" items of the [Phase 1](../../decisions/phase-1-gap-closure-decisions.md), [Phase 2](../../decisions/phase-2-gap-closure-decisions.md), [Phase 3](../../decisions/phase-3-gap-closure-decisions.md), [Phase 4](../../decisions/phase-4-gap-closure-decisions.md) and [Phase 5](../../decisions/phase-5-gap-closure-decisions.md) gap-closure decisions, as collected in the [SME change review pack](../sme-change-review-phases-1-5.md) (submitted 2026-11-18), with D-41 as amended by [ADR-028](../../decisions/ADR-028-exceptional-circumstances-decision-authority.md). D-3, D-7, D-23, D-34, D-37, D-46 and D-47 carry no institution confirmation in the pack and are not reviewed here.
> Pre-review verified: [pre-review-institution-confirmations.md](../pre-reviews/pre-review-institution-confirmations.md) (2026-11-20; Major 5, Minor 8, Observation 3)
> Roles taken: **Business process owner** (registry and student administration operating model), the register's cross-cutting role, drawing on the registration, admissions, academic governance, immigration compliance and data protection rows of the [SME review register](../sme-review-register.md) for the items in their areas.
> Nomination: Reviewed by the AI nominated reviewer (Business process owner) under the product owner's nomination, 2026-11-28. This is an AI delegate review. No named person has reviewed, approved or signed off anything in this record.
> Code read: branch `phase-1-security-isolation` at 90956d9, 2026-11-28

## Sources consulted

| Source | Version or date | Used for |
|---|---|---|
| [SME delegate decisions, 2026-11-23](../../decisions/sme-delegate-decisions-2026-11-23.md) | SME-1 to SME-15 | Which product decisions are already made (SME-9 and SME-10 cover D-35 and D-43) |
| [Institution adoption checklist](../../product/institution-adoption-checklist.md) | A-1 to A-22, 2026-11-23 | Which organisation facts are already held (A-2 covers D-35; A-17 covers D-17) |
| [Current capabilities](../../product/current-capabilities.md); [backlog](../../product/backlog.csv) | Read 2026-11-28 | What is built and tracked |
| `git log --oneline --since=2026-11-21` | 65 commits; relevant: ecf70ff (BL-178), ad1e8b3 and 8c37082 (BL-179, BL-391), c1c8e9f (BL-182), 011ea8b and e0d03b2 (BL-184), 44c895b and ADR-028 work (BL-169 to BL-171), fc86c98 (BL-279) | Which findings were fixed |
| UKVI, *Student sponsor guidance, Document 2: Sponsorship duties* | Version 10/2026, applying from 8 October 2026 (gov.uk PDF, located 2026-11-28; not re-read in full) | D-2, D-9, D-16, D-17, D-42 |
| CMA, *Consumer law advice for higher education providers* (CMA182) | 2015, updated 2023; as read by the pre-review, paras 5.46 to 5.50 | D-8, D-18 |
| OIA Good Practice Framework; QAA UK Quality Code (2024); UKSCQA degree algorithm principles (2020) | From reviewer knowledge, not re-read | D-9, D-12, D-19, D-32, D-35, D-36 |
| FOIA 2000 s.10(6); FOISA 2002 s.73 | From reviewer knowledge | D-42 |

## Outcome

**Accepted with conditions.** Reviewed by the AI nominated reviewer (Business process owner) under the product owner's nomination, 2026-11-28. Outcome: Accepted with conditions. Ratifiable by the academic registrar, with the owners named per item below.

The decisions' defaults are conservative and fit the sector. Of the pre-review's five Majors, three are fixed (closure days, built-in rule defaults, right-to-study scope). Of the 40 confirmations, every question a reviewer can answer from regulation or sector practice is settled here (31 items carry such an answer); 12 carry a product decision (3 already made by the SME delegate, 9 passed to the sme-decision-maker with a proposed default); and the people, policies and contracts are organisation facts, either already in the checklist (A-2, A-13, A-17) or returned below as checklist lines N-A1 to N-A26.

| # | Condition (testable) | Who acts | Backlog |
|---|---|---|---|
| C1 | The resit-cap fallback goes through `builtInDefault` (traced, refused under `refuse`), is never below the programme's resolved pass mark, and the repeat-stage cap is a separate setting (F-3) | Engineering | BL-180 |
| C2 | A reassessment attempt limit exists as a rule type and is enforced at ratification and in `createPlan`, with plans over the limit listed for the board (F-4). Until then D-12 and the capability text say it is not enforced | Engineering | BL-181 |
| C3 | The API refuses to start in production with the `local-key` document signer unless an explicit `DOCUMENT_SIGNING_KEY_PEM` is set and the deployment says so; production manifests set `DOCUMENT_SIGNER=openbao-transit` (N1) | Engineering | New |

These must be met before a production tenant runs a board (C1, C2) or issues an award document (C3).

## Pre-review findings, verified

| ID | Severity | Verdict | Evidence |
|---|---|---|---|
| F-1 | Major | **Resolved since** | ecf70ff (BL-178): statutory deadlines count bank holidays only |
| F-2 | Major | **Resolved since** | ad1e8b3 (BL-179) and 8c37082 (BL-391): built-in defaults refused for non-demo tenants; SME-9 |
| F-3 | Major | **Upheld** | `board-service.ts:590`, `:844` still fall back to `DEFAULT_RESIT_MARK_CAP`; BL-180 open. Condition C1 |
| F-4 | Major | **Upheld** | No attempt-limit rule type or check (`reassessment-at-ratification.ts`); BL-181 open. Condition C2 |
| F-5 | Major | **Resolved since** | c1c8e9f (BL-182): `none` refused for a licence holder; exempt nationalities (migration 0017); A-17 |
| F-6 | Minor | **Upheld** | Code still reads `rightToStudy.*` (`right-to-study-service.ts:298`) where the decisions say `right-to-study.*`; BL-183 open |
| F-7 | Minor | **Resolved since** | 011ea8b, e0d03b2 (BL-184): HMAC key required in production; A-1. Log retention stays BL-389, A-13 |
| F-8 | Minor | **Upheld** | `non-registration-service.ts:225` still accepts 0 for attempts and notice days; BL-185 open |
| F-9 | Minor | **Upheld** | `access.ts:33` grace 30 days withdrawn, 90 graduated, no hold for open appeals; BL-186 open |
| F-10 | Minor | **Upheld** | `STUDENT_REQUESTABLE` still a constant (`status-case-service.ts:65`); BL-187 open |
| F-11 | Minor | **Upheld** | Fraud flag set through the `student:write` completion route (`students.ts:388-443`); BL-188 open |
| F-12 | Minor | **Upheld** | `blockOnRuleDrift` only when set `true` (`board-authority-service.ts:315`); BL-189 awaiting decision |
| F-13 | Minor | **Upheld** | One `calendar.division` per tenant (`working-days.ts:13-16`); recorded as a scope bound in the [four-nation review](review-four-nation-variants.md) |
| F-14 | Observation | **Resolved since** | `circumstances:decide` and `ec-claim:determine` held by `ec-decision-maker` only (`permissions.ts:183-190`); BL-169 to BL-171 done |
| F-15 | Observation | **Upheld** | BL-190 open |
| F-16 | Observation | **Upheld** | Carried into the [four-nation review](review-four-nation-variants.md), Wales |

Counts: Resolved since 5 (F-1, F-2, F-5, F-7, F-14); Upheld 11; Upheld, changed 0; Not upheld 0.

## New findings

| ID | Severity | What is wrong | Evidence | What to change |
|---|---|---|---|---|
| N1 | Major | **Award documents in production are signed with a throwaway key.** `signerFromEnv` uses `LocalKeySigner` unless `DOCUMENT_SIGNER=openbao-transit`; without a PEM it generates a new P-256 key in memory at each start. No file outside `apps/api/src` sets `DOCUMENT_SIGNER`. So each replica and each restart signs with a different, unmanaged key that no one holds custody of, contrary to D-20 ("`local-key` is not acceptable in production"). Public keys are registered, so verification still works, but there is no custody, rotation or compromise procedure for a key that never existed outside a process | `apps/api/src/platform/progression/document-signer.ts:58-72`, `:120-126`; `grep DOCUMENT_SIGNER` over the repository | Condition C3; add a checklist line for key custody |
| N2 | Minor | Six shipped gaps the pre-review noted in its "Shipped default" column have no backlog row: a separate bulk-confirm permission (D-15); `minAlternatives` not enforced (D-30); no RPL cap or final-stage block (D-32); one exception permission for every rule (D-33); no automatic snapshot at window close (D-26); no scheduled job ends applicant and examiner accounts (D-38; `worker.ts` reconcile loop has no access sweep) | Pre-review table; `worker.ts:55-98`; `permissions.ts:127` | Backlog lines below |
| N3 | Observation | The pre-review's "Owner who must decide" column treats every item as institutional policy. About half are not: they are judgements a competent reviewer can give from regulation (CMA182, UKVI, FOIA) or product defaults. Sorting them, as below, shrinks what an adopting institution must decide to facts only it holds | This record | None |

## Open questions: one row per confirmation

Kinds: **R** reviewer judgement (settled here); **P** product decision (made by the SME delegate, or passed to the sme-decision-maker with a proposed default); **O** organisation fact (held in the adoption checklist, or returned as a new line, numbered N-A1 onwards below).

| ID | Confirmation | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| D-1 | At least two people hold `status-case:decide` | The opener can never decide (built). Who: N-A1 | O | High | Academic registrar |
| D-2 | Funding and visa notice wording; may students request a transfer? | Settled content: the visa notice says the change is reported to UKVI within 10 working days, permission may be curtailed, and to see the international advice team first; the funding notice says loan payments can stop and an overpayment arise, and names the student's funder (SLC/SFE, SAAS, SFW, SFNI). Transfers requestable by default (BL-187 makes it switchable). Contacts: N-A2 | R; O for contacts | High | Academic registrar; head of international compliance |
| D-4 | Second approver for revocation? | Yes; built (different registry officer). For fraud-based revocation, the academic registrar decides: who holds that is N-A3 | R | High | Academic registrar |
| D-5 | Who sees misconduct history | Integrity officer, registry, exam-board chair (outcome and effect only). Built | R | High | Academic integrity lead |
| D-6 | Who may mark a check fraud-flagged | Passed to the sme-decision-maker. Proposed default: a new `identity-verification:flag-fraud` permission held by nobody until assigned (BL-188); the Article 10 condition and appropriate policy document are N-A4 | P; O | Medium | Head of admissions; DPO |
| D-8 | Does a financial hold block registration? | No hold for non-tuition debt; any tuition-debt consequence only under a published, proportionate debt policy with a hardship route (CMA182 5.46 to 5.50). Built (`financialHoldBlocks = none`). The policy, if any: N-A5 | R; O | High | Academic registrar; director of finance |
| D-9 | Contact period, channels, review route, outcome name | Two attempts over at least 14 days; registrar's-office review before final; then internal appeal and the ombudsman for the nation; outcome "withdrawn: did not register". The floor of 1 and 1 is BL-185 | R | High | Academic registrar |
| D-10 | Registration declarations; anything in person | Accuracy, versioned terms, privacy notice as information (not consent); convictions only for regulated courses; nothing in person where right to study is checked digitally. The terms text and version: N-A6 | R; O | High | Academic registrar |
| D-11 | Who approves pathway changes | The destination programme's approver, never the proposer. Built | R | High | Academic registrar |
| D-12 | Terminology, repeat-stage cap, attempt limits | Terminology `referral` is a settled default, relabelable. Attempt limit and repeat-stage cap passed to the sme-decision-maker. Proposed default: no silent limit (as SME-9); the starter rule set (SME-10) offers first attempt plus one reassessment per module and one repeat with attendance, uncapped on repeat; with no rule configured, any further plan is listed for the board, not created. The institution's own values are A-2 | R; P | Medium | Academic standards committee |
| D-13 | Who holds `clearing:decide`; criteria; verbal-offer hold | 48-hour hold, stated to the applicant, is acceptable (built). Criteria published per programme before Clearing. Holders: N-A7 | R; O | High | Head of admissions |
| D-14 | Link agreements, test environments, manual file operators | N-A8 | O | High | Director of IT |
| D-15 | UCAS link and crosswalk per cycle; bulk-confirm; near-miss and changed-course policy | Changed-course offers only with the applicant's agreement in UCAS; bulk-confirm passed to the sme-decision-maker (proposed: its own permission, held by senior admissions only; N2). Crosswalk and policies: N-A9 | R; P; O | Medium | Head of admissions |
| D-16 | CAS permission holders; licence scope; guidance version | Guidance in force: Doc 2 version 10/2026 from 8 October 2026; re-check at each UKVI update (R). Holders and scope: N-A10 | R; O | High | Authorising Officer |
| D-17 | Right-to-study scope; methods; referral and decision | Scope decided and held (A-17, BL-182). Methods: whatever current UKVI guidance allows for the document type, with a copy kept. Who decides ineligibility: N-A11 | R; O | Medium | Head of UKVI compliance |
| D-18 | Fee-status policy and appeal; tuition hold | No tuition hold by default (built). Fee status per each nation's regulations with UKCISA guidance; the policy and appeal route: N-A12 | R; O | High | Director of finance |
| D-19 | Grace periods; alumni email; open complaints keep access | Passed to the sme-decision-maker. Proposed default: 90 days for withdrawn as for graduated, and a `limited` account kept while an appeal, complaint or ombudsman case is open (BL-186). Alumni email policy: N-A13 | P; O | Medium | Academic registrar; director of IT |
| D-20 | Signing key owner, rotation, compromise procedure; templates; qualified certificate | No qualified certificate at first; HEDD and the verification link suffice (R). Mechanism needs C3 (N1). Owner and procedure: N-A14 | R; O | High | Academic registrar; head of IT security |
| D-21 | Lawful basis and privacy notice; join HEDD? | Log retention already A-13. Lawful basis, notice wording, HEDD membership: N-A15 | O | Medium | DPO |
| D-22 | Which system masters each object; who approves corrections | Passed to the sme-decision-maker. Proposed default: until a master is set per object type, the SRS refuses inbound curriculum writes (fail closed). Which system and who approves: N-A16 | P; O | Medium | Head of quality |
| D-24 | Timetabling system, cadence, uploader | Passed to the sme-decision-maker. Proposed default: `timetabling.staleAfterHours` 24 while a selection window is open, 168 otherwise. System and uploader: N-A17 | P; O | High | Head of timetabling |
| D-25 | Advisory or blocking; activity types; tolerance | Advisory by default with the built exclusions and tolerance 0. Which programmes block: N-A17 | R; O | High | Head of timetabling |
| D-26 | Events, snapshots or both; reconciliation; SLA | Both; snapshot at each window close and weekly (automatic snapshot is N2 work). SLA: N-A17 | R; O | Medium | Director of IT |
| D-27 | Subject areas and bounds | Mechanism settled (evaluated when configured, unassigned counted with warning). Areas and bounds: N-A18 | R; O | High | Head of quality |
| D-28 | Replacement, repeat credit, funding, repeat scope | Built defaults stand (`optional-only`, no cap, counted, `failed-modules`). Funding follows each funder's previous-study rules | R | High | Academic registrar |
| D-29 | Window dates; resubmission; late submission | Passed to the sme-decision-maker. Proposed default: windows `required` once any window is configured for the period. Dates: N-A19 | P; O | High | Academic registrar |
| D-30 | Priority tiers; lottery; alternatives; holds; who runs | A published lottery is acceptable; at least 2 alternatives, enforced (N2). Tiers: N-A19 | R; O | Medium | Academic registrar |
| D-31 | Intensities; pro rata; fee recalculation; HESA mid-session | Intensity and HESA handling stay with BL-049; the 25% SLC threshold warning and UKVI check stand. Allowed intensities and fee rule: N-A20 | R; O | Medium | Academic registrar; finance |
| D-32 | RPL cap; final-stage credit; marks on transfer | Same-module internal transfer marks carry; RPL credit carries no mark (built). Cap and final-stage rule are institutional values, so the product needs a configurable cap and block (N2), default warn-only. Values: N-A21 | R; O | Medium | Head of quality |
| D-33 | Who approves each rule's exceptions | Passed to the sme-decision-maker. Proposed default: one exception permission per rule family, each initially held by `programme-approver`, with joint-honours balance needing both subject approvers (N2) | P | Medium | Head of quality |
| D-35 | Built-in defaults in production; pass mark, boundaries, algorithm | Decided: SME-9 (refused outside demo) and SME-10 (starter rule set). Values held: A-2 | P (decided); O (held) | High | Academic standards committee |
| D-36 | Re-decide after regeneration; rule drift blocks? | Re-deciding is enforced (R). `blockOnRuleDrift` passed to the sme-decision-maker (BL-189). Proposed default: `true` for every non-demo tenant | R; P | High | Academic registrar |
| D-38 | IAM provisioning; federated sign-in for examiners; HR feed | Federated sign-in through the UK Access Management Federation where available, guest accounts otherwise (R). The scheduled account-end job is N2. IAM and HR facts: N-A22 | R; O | Medium | Director of IT |
| D-39 | CRM or SRS as applicant channel; agent applicants; CAS numbers shown; account retention | Built defaults stand: applicants respond themselves; CAS number shown once assigned; 90 days. Channel choice: N-A23 | R; O | Medium | Head of admissions |
| D-40 | Report exchange; examiner names; `research-supervisor` holders; examiner accounts | Built defaults stand (`after-all-submitted`; names once confirmed). Holders through the HR feed: N-A22 | R; O | High | Dean of the doctoral college |
| D-41 | Who decides EC | ADR-028 decided `delegated-officer`, separated roles, built. Who holds `ec-decision-maker` and `ec-case-officer`, and whether a panel is used: N-A24 (BL-174) | P (decided); O | High | Process owner for BP-04-005 |
| D-42 | Division, closure days, UKVI working day | Closure days apply to internal deadlines only (built, BL-178). UKVI working day: Monday to Friday excluding bank holidays where the sponsor is located; Doc 2 has no definition, so plan to the shorter reading. Division per campus stays a scope bound (F-13). The division: N-A25 | R; O | High | Head of UKVI compliance |
| D-43 | The cap value | Decided in SME-10: the starter set caps at the programme's pass mark. The fallback is C1 | P (decided) | High | Academic standards committee |
| D-44 | Named practitioner and DPO for the adjustments review | Done under the product owner's nomination: [review-adjustments-d-44.md](review-adjustments-d-44.md). The institution's ratifier: N-A26 | R (done); O | High | Pro vice-chancellor (education) |
| D-45 | Nominations for every register role | The product owner has nominated AI delegates for BL-124, BL-125 and BL-157; other rows stay TBC. The institution's own nominees: N-A26 | O | High | Academic registrar |

Totals: 31 items carry a reviewer judgement settled here; 12 carry a product decision (D-35, D-41, D-43 decided; D-6, D-12, D-15, D-19, D-22, D-24, D-29, D-33, D-36 passed on); 37 carry an organisation fact (3 already held as A-2, A-13, A-17; the rest in N-A1 to N-A26). Items carry more than one kind.

## Checklist lines returned (organisation facts)

Proposed for the [adoption checklist](../../product/institution-adoption-checklist.md); numbering is provisional and the merging session assigns A-numbers.

| ID | What the institution supplies | Who | When | Safe default until then |
|---|---|---|---|---|
| N-A1 | At least two holders of `status-case:decide` (registry officer grade), plus a deputy (D-1) | Academic registrar | Before status cases are used | Only `registry-administrator` holds it and the opener cannot decide; with one holder, cases they open wait |
| N-A2 | Contacts named in the visa and funding notices: the international advice team and the student funding team (D-2) | Head of international compliance; student funding manager | Before go-live | Notices name "your international student advice team" and "your student funding team" |
| N-A3 | Who decides fraud-based award revocation (D-4) | Academic registrar | Before any revocation | Revocation needs a decision by a different registry officer; fraud cases wait for that decision |
| N-A4 | The UK GDPR Article 10 condition and appropriate policy document for fraud flags, and who holds the flag permission (D-6) | DPO; head of admissions | Before the fraud flag is used | Nobody holds the flag permission once BL-188 ships; until then, record it as a scope note |
| N-A5 | Any published debt policy, if tuition debt is ever to have a consequence (D-8) | Director of finance | Before any hold is configured | `registration.financialHoldBlocks = none` |
| N-A6 | The terms and conditions text and its version, given before acceptance (D-10) | Academic registrar | Before registration opens | Not enforced: the version stored is whatever `registrationTermsVersion` holds, so set it before registration opens |
| N-A7 | Holders of `clearing:decide` and published Clearing criteria per programme (D-13) | Head of admissions | Before Clearing opens | Held by programme approvers and registry administrators; 48-hour verbal-offer hold |
| N-A8 | Link agreements and test environments for UCAS, SMS, finance and IAM, and the named operator plus deputy for each manual file transfer (D-14) | Director of IT; each process owner | Before each link goes live | `manual-file` mode; `liveTrafficApproved` false |
| N-A9 | The UCAS crosswalk confirmed each cycle before UCAS opens; near-miss policy per programme (D-15) | Head of admissions | Before each cycle | Placeholder crosswalk codes; confirmations not sent live |
| N-A10 | CAS preparer and approver holders (at least two of each, all on the SMS user list), and the licence scope (D-16) | Authorising Officer | Before CAS are assigned | Approver must differ from preparer |
| N-A11 | Who refers and who decides right-to-study ineligibility (D-17) | Head of UKVI compliance | Before registration opens | Registration is blocked until a check is completed |
| N-A12 | Fee-status assessment policy and appeal route, by nation of the provider (D-18) | Director of finance; head of admissions | Before offers are made | Reassessment decided by a different finance administrator; no tuition hold |
| N-A13 | Alumni email policy and any longer grace period (D-19) | Director of IT | Before the first leavers | 30 days withdrawn, 90 graduated (or the sme-decision-maker's default) |
| N-A14 | Signing-key custody: owner, OpenBao transit operator, yearly rotation, written compromise procedure, and template approval (D-20) | Academic registrar; head of IT security | Before any award document is issued | Once C3 ships: issuing refused in production without OpenBao transit |
| N-A15 | Lawful basis for public verification, the privacy-notice wording, and whether it joins HEDD (D-21) | DPO | Before verification is enabled | Facts disclosed only to a holder of the code; IP stored as HMAC only |
| N-A16 | The master system for each curriculum object type, and who approves corrections that affect students (D-22) | Head of quality | Before curriculum import is enabled | As the sme-decision-maker decides; proposed fail-closed |
| N-A17 | Timetabling system and export, uploader, which programmes block on clashes, and the reconciliation SLA (D-24 to D-26) | Head of timetabling | Before selection windows open | Advisory clashes, tolerance 0, staleness flag at 168 hours |
| N-A18 | Subject areas (HECoS-aligned) and the bounds per combination and year (D-27) | Head of quality | Before joint-honours rules are used | Rules evaluated only when configured |
| N-A19 | Selection window dates per cohort, resubmission period, and allocation priority tiers (D-29, D-30) | Academic registrar | Before selection opens | `when-configured`; late submission by registry only |
| N-A20 | Allowed study intensities and the fee recalculation rule for a change of intensity (D-31) | Academic registrar; finance | Before intensity changes are used | 25% SLC warning and UKVI check; no fee recalculation sent |
| N-A21 | RPL credit cap and whether final-stage credit may be recognised (D-32) | Head of quality | Before RPL is recorded | No cap enforced; warn-only once built |
| N-A22 | IAM provisioning of applicant, guest and examiner accounts with `srs_person_id`; federation membership; the HR feed for staff and `research-supervisor` (D-38, D-40) | Director of IT | Before go-live | Accounts as provisioned by hand; 90-day applicant and 30-day examiner ends are not swept until N2 |
| N-A23 | Whether a CRM rather than the SRS portal is the applicant channel (D-39) | Head of admissions | Before applications open | SRS portal on |
| N-A24 | Holders of `ec-decision-maker` and `ec-case-officer` (different people), and whether a panel is used (D-41, BL-174) | Process owner for BP-04-005 | Before EC claims are decided | Nobody holds the roles, so claims are recorded but not decided |
| N-A25 | The bank-holiday division of the provider's nation (`calendar.division`) (D-42) | Head of UKVI compliance | Before go-live | England and Wales |
| N-A26 | The institution's named reviewers for each register role, and its ratifiers for the AI delegate reviews (D-44, D-45) | Academic registrar; pro vice-chancellor (education) | Before any process page is marked Approved | Delegate outcomes recorded as AI delegate reviews, not approvals |

## Ratification

The **academic registrar** must ratify, checking the R answers against the institution's regulations (especially D-9, D-12, D-42) and supplying the N-A lines. The other owners named in the table supply theirs. The **sme-decision-maker** decides the nine product defaults passed on (D-6, D-12, D-15, D-19, D-22, D-24, D-29, D-33, D-36), each ratifiable by the owner in that row.
