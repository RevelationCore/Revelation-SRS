# Delegate review: Reasonable-adjustment case workflow (D-44, BP-04-004)

> Date: 2026-11-28
> Backlog item: BL-124
> Items reviewed: [BP-04-004 Manage a reasonable adjustment case](../04-learning-engagement-and-support/bp-04-004-manage-a-reasonable-adjustment-case.md) (v0.2, 2026-08-15); [BP-04-004 review pack](../04-learning-engagement-and-support/review-pack-bp-04-004.md) (submitted 2026-11-18); [Phase 5 D-44](../../decisions/phase-5-gap-closure-decisions.md#d-44-the-independent-professional-review-of-the-adjustments-workflow-bp-04-004); the built workflow in `modules/wellbeing` and `apps/api`
> Pre-review verified: [pre-review-adjustments-d-44.md](../pre-reviews/pre-review-adjustments-d-44.md) (2026-11-21; Blocker 1, Major 11, Minor 6, Observation 2)
> Roles taken (from the [SME review register](../sme-review-register.md), Student support row): **Head of disability services** (disability-service practitioner, for the process and its outcomes) and **Equality Act 2010 practitioner** (the s.20 duty, Schedule 13 and competence standards). The data-protection points are reviewed as a disability-service head must see them; the DPO's own sign-off under D-44 is not replaced.
> Nomination: Reviewed by the AI nominated reviewer (Head of disability services; Equality Act 2010 practitioner) under the product owner's nomination, 2026-11-28. This is an AI delegate review. No named person has reviewed, approved or signed off anything in this record.
> Code read: branch `phase-1-security-isolation` at 90956d9, 2026-11-28

## Sources consulted

| Source | Version or date | Used for |
|---|---|---|
| [ADR-017](../../decisions/ADR-017-minimum-necessary-outcomes-and-restricted-evidence.md), [ADR-028](../../decisions/ADR-028-exceptional-circumstances-decision-authority.md), [ADR-029](../../decisions/ADR-029-tenant-bound-service-identity-for-wellbeing-hand-offs.md), [ADR-030](../../decisions/ADR-030-malware-scanning-of-uploaded-documents.md), [ADR-033](../../decisions/ADR-033-authority-for-recording-a-core-adjustment.md), [ADR-034](../../decisions/ADR-034-authority-for-withdrawing-a-core-adjustment.md) | Accepted | Decided positions, respected throughout |
| [SME delegate decisions, 2026-11-23](../../decisions/sme-delegate-decisions-2026-11-23.md) (SME-6, SME-7, SME-11 to SME-15) | 2026-11-23 | Decided product defaults for manual grants and withdrawals |
| [Institution adoption checklist](../../product/institution-adoption-checklist.md) (A-8 to A-12, A-15) | 2026-11-23 | Organisation facts already held |
| [Current capabilities](../../product/current-capabilities.md); [backlog](../../product/backlog.csv) | Read 2026-11-28 | What is built and tracked |
| `git log --oneline --since=2026-11-21` | 65 commits; adjustment work in 44c895b, 2b19b8f, 3203200, 67e3a08, 49bc04b, da3e869, 15de2ac, 1c986a1, 01705aa, 88cd03b, d6d7a9d, e944f0d, b994734, 9d8668c | Which findings were fixed |
| [Equality Act 2010, Schedule 13](https://www.legislation.gov.uk/ukpga/2010/15/schedule/13) (paras 3, 4, 7) | legislation.gov.uk, text up to date to 27 November 2026, read 2026-11-28 | Duty of the responsible body; competence-standard exclusion; regard to the EHRC code |
| *University of Bristol v Abrahart* [2024] EWHC 299 (KB), [National Archives](https://caselaw.nationalarchives.gov.uk/ewhc/kb/2024/299) | Judgment of 14 February 2024; checked 2026-11-28 that no later appellate judgment was found | Anticipatory duty; the duty does not wait for a formal process; delay is a failure |
| EHRC, *Technical guidance on further and higher education* | From reviewer knowledge, not re-read | Practice: student involvement, timeliness, a student's request that their disability be kept confidential |
| Disability Discrimination Act 1995 Part 4, as amended by SENDO 2005 (NI) | From reviewer knowledge | Northern Ireland framework |
| UK GDPR Art. 5(1)(e), 9(2)(g); DPA 2018 Sch 1 para 16 | From reviewer knowledge | Storage limitation; Article 9 condition |

## Outcome

**Accepted with conditions.** Reviewed by the AI nominated reviewer (Head of disability services; Equality Act 2010 practitioner) under the product owner's nomination, 2026-11-28. Outcome: Accepted with conditions. Ratifiable by the head of disability services, with the DPO for conditions C5 and C6.

Since the pre-review the project has closed the Blocker and most of the control gaps. The wellbeing service now hands off with a real, tenant-bound service identity and refuses to start on stubs. A panel rejection now stops approval, actors come from the token, registry is out of the case, status correction cannot approve, and the hand-off carries no free text. Core adjustments can now be written only through a named authority (ADR-033) and ended only through one (ADR-034). That is a sound basis for a disability service to run on.

What remains is mostly about the life of a case after the first decision: a review cannot change or end what was sent, the student cannot respond to an offer, nothing is ever erased, and nothing tracks timeliness. One new control gap matters as much as the ones fixed: a single panel-chair holder can still grant an adjustment alone. Each open Major is a condition. All must be met **before a production tenant uses the wellbeing module for adjustments**. None blocks demonstration or pilot use with synthetic data.

| # | Condition (testable) | Who acts | Backlog |
|---|---|---|---|
| C1 | A panel decision cannot be the only determination recorded and approved by the same person. Either the approver differs from the chair who recorded the governing panel decision, or the panel decision records at least two members (the chair plus one other, from the token and a member list) before it can govern approval. Test: one `wellbeing-panel-chair` holder records `upheld` on a new case and approves it → 403 `separation-of-duties` (N1) | Engineering | New |
| C2 | A review outcome reaches core. A modified outcome after `request-review` supersedes the core adjustment (new hand-off, with the old one withdrawn as `superseded` naming the replacement); a rejection or closure after approval withdraws it through the ADR-034 case route with a reason; the case is told when enrolment end withdraws its adjustment. Test: approve 25% → review → modify to 50% → core shows one current adjustment at 50% (F7) | Engineering | BL-240 |
| C3 | The owning student can request a review and accept or decline each offered adjustment; the hand-off waits for acceptance (or for a configured "accepted unless declined within N days") (F8) | Engineering; head of disability services for N | BL-241 |
| C4 | A case has a needed-by date and an overdue view; an adviser can approve a time-limited interim adjustment pending full assessment, which needs no second person but expires by default after 8 weeks (F12) | Engineering | BL-245 |
| C5 | Retention erases evidence content and case narrative after the configured period, leaving a minimal tombstone (outcome, dates, case id) for the life of the core adjustment, through the two-person disposal pattern core already uses (F9) | Engineering; DPO sets the period | BL-242 |
| C6 | `registry-administrator` no longer reads or writes wellbeing disability-support cases (their notes, DSA entitlements and evidence references) by default; registry keeps the HESA disability field in core through a narrower permission (N2) | Engineering; DPO confirms | New |
| C7 | The review pack and BP-04-004 are refreshed to the built control set (no "registry administrator approves", no "expire the adjustment" walkthrough step, ADR-033 and ADR-034 paths described) before the head of disability services ratifies (N4) | Project | BL-494; met 2026-12-12 |

Minor findings are recommended, not conditions: F11, F13 to F18, N3, N5, N6.

## Pre-review findings, verified

| ID | Severity | Verdict | Evidence |
|---|---|---|---|
| F1 | Blocker | **Resolved since** | `modules/wellbeing/src/main.ts` asserts the hand-off configuration and `app.ts:121-129` refuses stub clients outside development and test (ADR-029); commits d6d7a9d, e944f0d, 3aca59c (BL-233, BL-234, BL-328 to BL-332). `adjustment:record-approved` is held by `wellbeing-service` only (`packages/domain/src/permissions.ts:77`) |
| F2 | Major | **Resolved since** | `hasApprovableDetermination` now orders both kinds by `created_at` and lets a later panel decision govern (`adjustment-case-repository.ts`, BL-235); test `adjustment-integrity.int.test.ts` "refuses approval when a panel rejects the case after a recommending assessment" |
| F3 | Major | **Resolved since** | Assessments and panel-decision routes set `assessorId` / `panelChairId` from `request.user.sub` and refuse the fields if sent (`routes/adjustment-cases.ts:403`, `:464`; BL-236) |
| F4 | Major | **Upheld, changed** | Registry is out of `adjustment-case:*` and `panel-decision:write` (`permissions.ts:131-148`), and approval is refused to whoever recorded the deciding assessment (`decidingAssessorId`, BL-237). Two gaps remain, raised as N1 (one panel chair grants alone) and N2 (registry still reads disability-support cases) |
| F5 | Major | **Resolved since** | `POST /students/:personId/adjustments` needs `adjustment:record-approved` (`apps/api/src/routes/adjustments.ts:212`); case-less adjustments go through a proposal decided by a second `adjustment-approver` (ADR-033; 2b19b8f, 67e3a08, 49bc04b, da3e869) |
| F6 | Major | **Resolved since** | Status correction has its own permission `adjustment-case:correct-status`, validates the code, refuses `approved`, and refuses the person who set the status being corrected (`routes/adjustment-cases.ts:331-375`; 44c895b, BL-239) |
| F7 | Major | **Upheld, changed** | Core side built: the case withdrawal route `POST /students/:personId/adjustments/:adjustmentId/withdrawal` (`adjustments.ts:499-508`, ADR-034 item 4). Wellbeing side not: `srs-adjustment-client.ts` has only `submitAdjustment`; the approve route still short-circuits on `findHandoffForCase` (`already_sent`), and reject and close send nothing. Since ADR-034 retired `/expire`, a wellbeing-case adjustment **cannot be ended early at all** except by enrolment end, including one recorded in error, and a modified (for example increased) outcome after review never reaches core. The second is an under-provision risk under s.20. Condition C2 |
| F8 | Major | **Upheld** | `request-review` still needs `adjustment-case:manage` (`routes/adjustment-cases.ts:285`); no student accept or decline. Condition C3 |
| F9 | Major | **Upheld** | `POST /admin/retention/apply` only closes cases (`admin-retention.ts:60-111`); evidence delete is soft. Core gained two-person disposal plans (a045ea3, BL-327) but the wellbeing module did not. Condition C5 |
| F10 | Major | **Resolved since** | Both the wellbeing approve route (`adjustment-cases.ts:551`) and the core route (`adjustments.ts:219`) refuse `notes` with 400 (3203200, BL-243). Notes already stored on core rows remain readable (`adjustments.ts:35`); BL-388 tracks them |
| F11 | Major | **Upheld, changed: Minor** | The default Moodle strategy is now `quiz-overrides` (`adapters/vle/src/config.ts:119`), which other participants cannot see; Canvas uses per-user quiz extensions (`canvas-driver.ts:62`). Disclosure remains only where a tenant opts in to `groups`: the group is named "Extra time +N% (SRS)" with no visibility set (`moodle-driver.ts:143`) |
| F12 | Major | **Upheld** | No needed-by, target or overdue fields in `modules/wellbeing/src/db/schema/adjustment.ts`; no interim adjustment. Condition C4 |
| F13 | Minor | **Upheld** | Reject route writes no audit row and takes free text only (`adjustment-cases.ts:718-745`) |
| F14 | Minor | **Upheld** | `lawful_basis_code` defaults to `gdpr-art6-e` with no Article 9 field (`wellbeing-case.ts:20`); the request page shows no privacy notice |
| F15 | Minor | **Upheld** | Every adjustment-case audit row still uses `resourceType: 'disability-case'` (eight call sites in `adjustment-cases.ts`) |
| F16 | Minor | **Upheld** | `forceApprove` takes no reason and is not in the audit context (`adjustment-cases.ts:600-640`) |
| F17 | Minor | **Upheld** | The 502 still says "will be retried" (`adjustment-cases.ts:712`); no relay drains `srs_handoff_outbox` |
| F18 | Minor | **Upheld** | Portal calls `deleteMyEvidence` (`AdjustmentCaseDetailPage.tsx:121`); the route needs `adjustment-case:manage` (`adjustment-cases.ts:850`), so the student gets 403 |
| F19 | Observation | **Resolved since** | Every upload is scanned by ClamAV before it is stored (ADR-030, b994734) |
| F20 | Observation | **Upheld** | The minimum outcome to targets is still type, scope, amount and dates |

Counts: Resolved since 7 (F1, F2, F3, F5, F6, F10, F19); Upheld 10 (F8, F9, F12 to F18, F20); Upheld, changed 3 (F4, F7, F11); Not upheld 0.

## New findings

| ID | Severity | What is wrong | Evidence | What to change |
|---|---|---|---|---|
| N1 | Major | **One person can grant an adjustment alone.** A `wellbeing-panel-chair` holder can record a panel decision `upheld` on a case still at `referral_received` (the state machine allows `referral_received → under_review`), with no assessment, and then approve it. `decidingAssessorId` returns null when a panel decision governs, so the BL-237 check never applies. No panel members are recorded, so the "panel" is the one person. This is the same harm ADR-033 closed for case-less grants | `adjustment-case-repository.ts` `ALLOWED_TRANSITIONS`, `hasApprovableDetermination`, `decidingAssessorId`; `routes/adjustment-cases.ts:448-510`; test "still approves on … an upheld panel decision" | Condition C1. Record panel members (from a member list, chair from the token), or require the approver to differ from the recorder of the governing panel decision. Mirrors EC BL-255 |
| N2 | Major | **Registry still reads disability-support cases.** `registry-administrator` holds `disability:read`, `disability:write` and `special-category:read` (`permissions.ts:139`, `:175-176`). `disability:read` opens the wellbeing disability-support case routes, which return the case notes, DSA award reference and evidence references (`modules/wellbeing/src/routes/disability-cases.ts`, `serializeCase`). The same permission also guards the core HESA disability field (`apps/api/src/routes/students.ts:881-1007`), which registry legitimately needs. A disability service would not give registry the support file | As cited | Condition C6. Split the permission: a core `disability-status:*` for the HESA field, and wellbeing `disability-case:*` held by disability-service roles only |
| N3 | Minor | A panel `decisionCode` is free text (`Text`), not a value set; only `upheld` and `modified` approve, so a misspelling fails safe but records an unreadable decision | `routes/adjustment-cases.ts:456` | Validate against an `adjustment-panel-decision-code` value set |
| N4 | Major | **The pack and page describe controls that no longer exist.** The pack says registry administrators approve, and its walkthrough step 6 is "expire the adjustment" (route deleted by ADR-034). BP-04-004 BR-5 and its main flow predate ADR-033 and ADR-034. A ratifier reading them would ratify the wrong process | [Review pack](../04-learning-engagement-and-support/review-pack-bp-04-004.md) "Separate roles" row and step 6; `adjustments.ts` (no `/expire`) | Condition C7 |
| N5 | Minor | The student is not told of the decision. Approval and rejection send no notice; the portal shows the rationale only if the student opens the case. BL-412 covers early withdrawal only | `routes/adjustment-cases.ts` approve and reject routes (no communication); `AdjustmentCaseDetailPage.tsx:52` | Send a decision notice with the outcome, a plain reason and the review route (template and contact as A-15) |
| N6 | Observation | Every approval, routine or not, needs `panel-decision:write`, held only by `wellbeing-panel-chair`. Delegated approval by a disability adviser (P-1) therefore works by giving named advisers that role. The role name will confuse an adopting service | `permissions.ts:148`; approve route preHandler | Document it in the adoption checklist (line returned below); consider an `adjustment-case-approver` alias later |

## Open questions

| ID | Question | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| P-1 | Who may approve: a named delegated authority, or only the panel? | A disability adviser with delegated authority approves routine adjustments on a recommending assessment they did not record (built, BL-237). A panel is for escalation. In the software both are holders of `wellbeing-panel-chair` (N6), and C1 must close the one-person panel path | Reviewer judgement (settled); who holds the role is an organisation fact | High | Head of disability services |
| P-2 | When must a case go to a panel? | When the adjustment may touch a competence standard (Sch 13 para 4); when the assessor does not recommend and the student disagrees; when a school says it cannot implement a recommendation; on the student's request for review (C3) | Reviewer judgement (settled) | High | Head of disability services; academic registrar for competence standards |
| P-3 | How long is evidence kept, and who may see it? | Access: disability-service roles only (built for adjustment cases; C6 for disability-support cases). Period: the institution's schedule. Safe default proposed for the sme-decision-maker: evidence and narrative erased 6 years after the end of the student's last enrolment, third-party medical evidence 1 year after the case decision unless the student asks for it to be kept | Product decision (default) and organisation fact (the schedule) | Medium | DPO and records manager |
| P-4 | Minimum content of the outcome to core and targets | Type, scope, amount, valid dates, case link. Built (BL-243). Existing notes: BL-388 | Reviewer judgement (settled) | High | DPO |
| P-5 | Default fulfilment mode per target | Keep VLE connected, attendance manual, exams file. A manual target must have an owner and overdue mailbox before go-live (built as configuration) | Reviewer judgement (settled); owners are an organisation fact | High | Integration owner |
| P-6 | How is a refusal recorded; must it give a reason code? | Yes. Reason code from a value set including `competence-standard`, `not-reasonable`, `no-substantial-disadvantage`, `alternative-offered`; required "alternatives considered"; a student-facing explanation and the review route; audited (BL-246) | Reviewer judgement (settled) | High | Head of disability services |
| P-7 | Should `forceApprove` be allowed, and by whom? | Yes, for students without module registrations yet (pre-arrival, placement), by the approver only, with a required reason that is audited (BL-248) | Reviewer judgement (settled) | High | Head of disability services |
| P-8 | Which framework applies to NI students? | The provider's law. An NI provider applies the DDA 1995 Part 4 as amended by SENDO 2005 (Equality Commission NI); a GB provider applies the Equality Act 2010 to all its students wherever they come from. Same workflow; legal-basis and refusal wording per nation (BL-310, after BL-303) | Reviewer judgement (settled) | Medium (confirm wording with NI legal adviser) | Head of disability services at an NI provider |
| P-9 | EC notes as free text in core: acceptable under ADR-017? | No as a default; BL-253 tracks moving the narrative out | Reviewer judgement (settled) | High | DPO |
| P-10 (new) | Does the hand-off wait for the student's acceptance (C3)? | Product default proposed for the sme-decision-maker: yes for adjustments that change how the student is assessed; "accepted unless declined within 5 working days" for the rest, so delay never falls on the student | Product decision | Medium | Head of disability services |
| P-11 (new) | Interim adjustment expiry (C4) | Product default proposed for the sme-decision-maker: 8 weeks, renewable once by the adviser | Product decision | Medium | Head of disability services |
| OQ-1 | Owner, workflow boundary, mapping | Closed: wellbeing owns case and evidence; core owns outcome, distribution and their authorities (ADR-033, ADR-034). Owner: head of disability services | Reviewer judgement (settled) | High | Process owner |
| OQ-2 | Variants needing configuration | Answered in the [four-nation review](review-four-nation-variants.md), BP-04 row | Reviewer judgement (settled there) | High | Four-nation reviewer |
| OQ-3 | Evidence in the specialist system; minimum outcome | Closed on the page; EDRMS question stays BL-102 | Reviewer judgement (settled) | High | DPO |

## Ratification

The **head of disability services** of the adopting institution must ratify, checking:
- conditions C1 to C4 and C7 are met, by running the walkthrough in the refreshed pack;
- the role holders: `wellbeing-panel-chair` (approvers), `wellbeing-specialist-assessor`, `wellbeing-advisor`, `adjustment-approver` (A-8);
- the answers to P-1, P-2, P-6, P-7 match the institution's disability policy.

The **DPO** must ratify C5 and C6, the retention period (P-3), the Article 9 condition and privacy-notice wording (F14), and hold a DPIA for the wellbeing module and its hand-offs.
