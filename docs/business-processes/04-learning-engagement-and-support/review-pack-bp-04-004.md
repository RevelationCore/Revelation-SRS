# BP-04-004 Review Pack: Manage a Reasonable Adjustment Case

> Status: Refreshed 2026-12-12 to the built control set (ADR-033, ADR-034), for ratification by the head of disability services; first submitted 2026-11-18
> Process: [BP-04-004 Manage a reasonable adjustment case](bp-04-004-manage-a-reasonable-adjustment-case.md)
> Decision: [Phase 5 D-44](../../decisions/phase-5-gap-closure-decisions.md#d-44-the-independent-professional-review-of-the-adjustments-workflow-bp-04-004)
> Delegate review: [BL-124 AI nominated delegate review](../delegate-reviews/review-adjustments-d-44.md) (2026-11-28), whose condition C7 this refresh meets
> Prepared by: the project. Nothing here is approved until the named institutional roles ratify it.

This pack is for the independent professional review of the reasonable-adjustment case workflow. It asks for two reviewers: a disability-service practitioner, for the process and its outcomes, and a data protection officer, for the evidence, retention and disclosure controls. It sets out what is built, the tests that show each control works, how to walk through it with the demo, what is still open, and the decisions the reviewers are asked to make.

## What is built, and where

| Control | Where it is built | What it does |
|---|---|---|
| Case state machine | `modules/wellbeing` (adjustment cases) | A case moves referral received → under assessment → determination made → under review (panel) → approved, rejected or closed. Only legal transitions are accepted; an illegal one returns 409. Every version of the case is kept. |
| Approval needs a determination | `modules/wellbeing` approval route | A case cannot be approved without a recommending assessment or an upheld or modified panel decision (409). The most recently recorded determination governs, so a later panel rejection stops approval (BL-235). |
| Separate roles | `packages/domain` permissions, `modules/wellbeing` | Wellbeing advisers manage cases and record evidence; specialist assessors assess; only a wellbeing panel chair (`panel-decision:write`) records panel decisions, approves or rejects. Registry has no access to the case or its evidence: it sees the outcome in core (BL-237). Assessor and chair are taken from the sign-in token, never from the request (BL-236). |
| No one grants alone | `modules/wellbeing` approval route | Approval is refused (403) to whoever recorded the governing assessment, and to the chair who recorded the governing panel decision (BL-237, BL-492). A status correction can never set approved and is refused to whoever set the status it corrects (BL-239). |
| Evidence store | `packages/documents` | Evidence is stored with a SHA-256 checksum and scanned for malware before it is stored; anything not clean is never served (ADR-030). Every download is logged, and deletion is a soft delete with a reason. A student can download only their own case's evidence. The case's evidence list shows "Being checked" or "Rejected by malware check" in place of a download that would be refused (BL-346). |
| Student self-service | `apps/portal` (Adjustments), `modules/wellbeing` | A student requests support and uploads evidence for their own case only. A first request opens a disability support case automatically. |
| Recording the outcome in core (ADR-033) | `apps/api` (reasonable adjustments), `modules/wellbeing` hand-off | On approval the wellbeing service records the adjustment in core through its tenant-bound service identity (ADR-029), naming the approving case. Only that service may do so (`adjustment:record-approved`). Core receives type, scope, amount and dates, never notes (BL-243); case notes and evidence stay in the wellbeing module (ADR-017). Every adjustment records its authority: `wellbeing-case`, `manual-approved`, `migrated` or `legacy-direct`. |
| Adjustments without a case (ADR-033) | `apps/api` (adjustment proposals) | Where an institution records adjustments outside the wellbeing module, a registry administrator or adjustment proposer proposes one with a reason code and reference, and a different person with the adjustment-approver role decides it. Off unless the institution turns it on (`adjustments.manual-proposals.enabled`, SME-7). The go-live readiness check fails a tenant with neither this nor the wellbeing hand-off (BL-399). |
| Ending an adjustment early (ADR-034) | `apps/api` (adjustment withdrawals) | There is no direct "expire" action. An adjustment recorded from a case is ended only through that case (the withdrawal hand-off, naming the case and a reason); a manual, migrated or legacy one by a withdrawal proposal that a second person approves. Adjustments end automatically with the enrolment. |
| Distribution to targets | `apps/api` (adjustment distributions) | Each approved adjustment is instructed to each target: the VLE, attendance and exams. A target is connected (event), manual (a staff task) or file, or not used, set per tenant. Targets confirm applied or failed, and a withdrawn adjustment is removed from each target and confirmed. Moodle extra-time groups are hidden from participants and neutrally named (BL-244). |
| Exam arrangements | `apps/api` (exam entries) | Exam entries carry each candidate's in-force adjustments, with combined extra time computed per exam (for example 120 minutes + 25% = 150). |

## Tests that show each control

| Control | Tests |
|---|---|
| State machine and versions | `modules/wellbeing/test/stage4-adjustment-workflow.int.test.ts`: "rejects a transition out of a closed case", "bitemporal: all versions are preserved", "start-assessment a second time is idempotent" |
| Approval precondition and the latest determination | same file, "approve requires a determination (precondition)"; `modules/wellbeing/test/adjustment-integrity.int.test.ts`: "refuses approval when a panel rejects the case after a recommending assessment", "still approves on a recommending assessment, or on an upheld panel decision" |
| Roles and no one granting alone | `adjustment-integrity.int.test.ts`: "refuses approval by the person who recorded the deciding assessment", "refuses approval by the chair who recorded the governing panel decision, with no assessment", "records the signed-in assessor and chair, and refuses named ones", "leaves the case and panel permissions to wellbeing staff, not registry", "never sets approved, refuses an unknown status, and is made by someone else"; `modules/wellbeing/test/stage7-security-privacy-audit.int.test.ts`: session-note access by role |
| Evidence | stage 4 file: upload returns a checksum, byte-for-byte download, another student cannot download, deleted evidence no longer appears; `modules/wellbeing/test/evidence-scanning.int.test.ts`: infected refused (422) with no evidence row, scanner unavailable (503), not-clean evidence never downloaded (409), the list gives each document's status |
| Self-service | stage 4 file: a student can create and read only their own case, and cannot start an assessment |
| Recording authority | `apps/api/test/adjustment-authority.int.test.ts`: staff cannot write a core adjustment directly, the service must name a case, manual proposals off by default, proposer and approver must differ; `apps/api/test/adjustment-provenance.int.test.ts`: every adjustment records its authority; `adjustment-integrity.int.test.ts`: "refuses notes on approval and hands nothing off" |
| Ending early | `apps/api/test/adjustment-withdrawal-authority.int.test.ts`: a case adjustment ends only through its case, others by an approved withdrawal |
| Readiness | `apps/api/test/tenant-readiness.int.test.ts`: a tenant with neither route fails |
| Distribution and withdrawal | `apps/api/test/adjustment-target-fulfilment.int.test.ts`, `adjustment-distribution-instructions.int.test.ts`: modes, the manual queue, failures kept with a reason, removal tasks on withdrawal, overdue digests with no student details; `adapters/vle/test/vle-platforms.test.ts`: hidden, neutrally named Moodle groups |
| Exam arrangements | `apps/api/test/exam-entry-adjustments.int.test.ts`: combined extra time, no invented minutes, withdrawal before and after the exam is sat |

## Walk through it with the demo

1. In the portal, sign in as a demo student, open Adjustments and request support, attaching evidence. The evidence list shows its malware-check status.
2. In the admin app, as a wellbeing adviser, open Governance → Adjustment cases and start the assessment; as a specialist assessor, record a recommending assessment.
3. As a wellbeing panel chair who did not record that assessment, approve the case, choosing the SRS adjustment type and amount. Try approving as the assessor: it is refused.
4. Open the student's record: the approved adjustment is on the Wellbeing tab with a link to its case. (Its recorded authority, `wellbeing-case`, is in the API response; the screen does not show it.)
5. Open Operations → Integration tasks to see the manual attendance task, and the exam board's exam entries for the extra time.
6. Note that there is no expire button. A case adjustment can be ended early only through its case, and the wellbeing screens do not send that yet (BL-240); a manual or migrated adjustment is ended by a withdrawal one person proposes and another approves, which has no admin screen yet (BL-380). Both routes are shown by their tests rather than in the demo; ending at enrolment end, and the removal tasks it creates, can be shown by ending the student's enrolment.

## What is still open

These are known gaps, each a backlog row; the reviewers may make any of them a condition.

| Gap | Backlog |
|---|---|
| A review outcome does not yet reach core: a modified outcome after review, or a rejection or closure after approval, does not supersede or withdraw the core adjustment, and the wellbeing screens cannot yet end an adjustment early through the case route | BL-240 |
| Students cannot request a review or accept or decline an offered adjustment | BL-241 |
| The student is not told the decision, its reason or the review route | BL-496 |
| Wellbeing retention does not yet erase evidence and narrative at the end of the period | BL-242 |
| Needed-by dates, an overdue view and interim adjustments | BL-245 |
| Refusal reason codes (including competence standards) and alternatives considered | BL-246 |
| Privacy notice, Article 9 condition and sharing preferences on the case | BL-247 |
| Admin screens for manual proposals, the approver worklist and migration batch release (the API is built) | BL-380 |
| The panel decision code is not yet from a value set | BL-495 |

## Decisions for the reviewers

| Question | How the software behaves now | Reviewer response |
|---|---|---|
| Who may approve a case: a named delegated authority, or only the panel? | A wellbeing panel chair approves (`panel-decision:write`), never the person who recorded the governing assessment or panel decision. Registry cannot approve. | |
| When must a case go to a panel rather than be approved on an assessment? | Either a recommending assessment or a panel decision is enough to approve. | |
| Should adjustments recorded outside the wellbeing module be allowed? | Only if the institution turns on manual proposals; a different person approves each one. | |
| How long is case evidence kept, and who may see it? | Kept until deleted by staff, with downloads logged; per-class retention exists, but erasure of wellbeing evidence at the end of the period is still open (BL-242). | |
| What is the minimum content of an approved outcome sent to core and to targets? | Type, scope, amount, dates, the case link and its authority; no diagnosis or notes. | |
| The default fulfilment mode for each target | VLE connected, attendance manual, exams file. | |
| How is a refusal recorded, and must it give a reason code? The Equality Act 2010 Schedule 13 duty does not extend to adjusting a competence standard (paragraph 4); the EHRC code of practice should be considered (paragraph 7). | A rejection records a free-text rationale on the case; there is no reason code yet (BL-246). | |
| `forceApprove` lets approval go ahead when the student has no active module registrations. Should it be allowed, and by whom? | Allowed to the approver; a recorded reason is still open (BL-248). | |
| Northern Ireland: the Equality Act 2010 largely does not extend there. Which disability framework applies to NI students? | The same workflow is used for every student. | |
| Exceptional-circumstances notes are held as free text in core SRS. Is that acceptable under ADR-017, or should they stay in the wellbeing module? | Notes are kept on the core EC record. | |

## What this pack does not cover

- National variants beyond the Northern Ireland question above.
- The wellbeing module's own event stream: the case process publishes no domain events (see BP-04-004's change history).
- Load and accessibility testing of the case screens.

Sources: [Equality Act 2010, Schedule 13](https://www.legislation.gov.uk/ukpga/2010/15/schedule/13); [Explanatory notes to Schedule 13](https://www.legislation.gov.uk/ukpga/2010/15/notes/division/3/16/30); [ADR-033](../../decisions/ADR-033-authority-for-recording-a-core-adjustment.md); [ADR-034](../../decisions/ADR-034-authority-for-withdrawing-a-core-adjustment.md).
