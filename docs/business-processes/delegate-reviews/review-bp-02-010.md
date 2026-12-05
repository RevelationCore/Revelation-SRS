# Delegate review: BP-02-010 (complete annual re-registration, documentation-system pilot)

> Date: 2026-11-28
> Backlog item: BL-115
> Register row: BP-02-010 in the [SME review register](../sme-review-register.md)
> Status: **AI delegate review.** Reviewed by the AI nominated reviewer (Registration and status reviewer: re-registration; with the Student finance, Immigration compliance, Data architecture and Integration architecture review roles) under the product owner's nomination, 2026-11-28. Outcome: **Accepted with conditions**. Ratifiable by the Academic Registrar, with the Head of Student Finance for OQ-4. No named person has reviewed or signed anything.

## Header

**Item reviewed:** [BP-02-010 Complete annual re-registration](../02-registration-and-student-status/bp-02-010-complete-annual-re-registration.md) (v0.1, the documentation-system pilot page), with its seven open questions.

**Versions reviewed**

- Pre-review: [pre-review-bp-02-010.md](../pre-reviews/pre-review-bp-02-010.md), dated 2026-11-21.
- Pack: [Phases 1–5 change review](../sme-change-review-phases-1-5.md), submitted 2026-11-18 (R2 D-8 and D-9, R3 D-17 to D-19).
- Code: branch `phase-1-security-isolation` at commit `90956d9`. Nothing since the pre-review touches `registration-periods/service.ts`. Two commits affect what it depends on: `c1c8e9f` (BL-182, the right-to-study blocker) and `ecf70ff` (BL-178, statutory working days).

**Decided positions respected:**
- [Core principles](../../core-principles.md) §3 and §12;
- [ADR-016](../../decisions/ADR-016-authoritative-business-state-and-workflow-separation.md) and [ADR-019](../../decisions/ADR-019-per-target-exchange-ledger-and-reconciliation.md);
- [Phase 2](../../decisions/phase-2-gap-closure-decisions.md) D-8 and D-9, and [Phase 3](../../decisions/phase-3-gap-closure-decisions.md) D-17 to D-19;
- the [workflow catalogue](../../requirements/workflow-catalogue.md) W010 and the [domain events](../../architecture/domain-events.md) list.

**Sources consulted**

| Source | Version or date read |
|---|---|
| UKVI, [Student sponsor guidance, Document 2: Sponsorship duties](https://www.gov.uk/government/publications/student-sponsor-guidance/sponsorship-duties-accessible) | Version 10/2026, for use from 8 October 2026; page updated 6 November 2026. Read on 2026-11-28: 7.5 rows c (does not enrol: 10 working days from the end of the enrolment period), e (stops engaging) and g (withdrawal: 10 working days of knowing). |
| CMA182 | May 2023 edition. Not re-read; relied on for non-tuition debt. |
| SLC attendance management guidance (SRC-003) | Not re-read; relied on the source register entry. |
| [Source register](../source-register.md) | SRC-001–SRC-019 |

## Outcome

**Accepted with conditions.** Annual re-registration is built as the page intends:
- registry opens a period, and eligible students get a pending confirmation;
- students confirm against the current terms version, or registry confirms for them with a reason;
- confirmation creates the year's fee liability and publishes `srs.student.re-enrolled`;
- closing the period lapses the rest into BP-02-011, where nothing changes status automatically.

Five of the seven open questions are answered by what was built.

**Conditions** (every open Major):

| # | Condition | Testable by | Who acts | Backlog |
|---|---|---|---|---|
| C1 | The page is rewritten as v0.2 from the built behaviour: BR-7 to BR-10, steps 8–10, E2.2 and the entity list. The W010 entry in the workflow catalogue is corrected (a lapse opens BP-02-011, not W007; there is no `reminder_sent` state unless N1 is built). | Editorial review against this record. | Engineering (documentation) | BL-232 |
| C2 | No continuing student falls out of re-registration silently. Closing a period lists every enrolled, interrupted or returning student with no confirmation for the year as an exception. The causes are fixed at source (BL-218, BL-219). | A test: a student returned after the period opened appears on the exception list at close. | Engineering | BL-228, with BL-218 and BL-219 |

## Pre-review findings, verified

| ID | Severity | Verdict | Evidence (code at `90956d9`) |
|---|---|---|---|
| F1 | Major | **Upheld** | The page is still v0.1. BR-7 still says "routes lapse towards W007" and E2.2 still names an `action-required` status. W010 in the workflow catalogue still ends `lapsed` → W007. The built behaviour is in [`registration-periods/service.ts`](../../../apps/api/src/platform/registration-periods/service.ts): `confirm` from line 204, the event at lines 251–256, `closePeriod` at line 263. |
| F2 | Major | **Upheld** | `refreshPeriod` selects only `enrolled` students with `expected_end_date >= <year>-08-01` (lines 123–131). |
| F3 | Minor | **Upheld** | `yearStart = <year>-08-01` (line 123). |
| F4 | Minor | **Upheld** | A single `registrationTermsVersion` (lines 309–311). D-8 still names the key `registration.terms-version` ([Phase 2 decisions](../../decisions/phase-2-gap-closure-decisions.md) line 14). |
| F5 | Minor | **Upheld** | An assisted confirmation stores only `assistedReasonCode` and the terms version (lines 209–238). |
| F6 | Minor | **Upheld** | There is no "details reviewed" column on `reenrolment_confirmation`. |
| F7 | Minor | **Upheld** | There are still only two blocker providers ([`app.ts`](../../../apps/api/src/app.ts) line 501). |
| F8 | Minor | **Upheld** | The event is published only `if (this.eventBus.isConnected())`, after the transaction (line 251). A transactional outbox exists only for workflow events (`workflowBridge.outbox`, `app.ts` line 403), not for domain events. Nothing in the API subscribes to `srs.student.re-enrolled`. |
| F9 | Minor | **Upheld** | The page still names `student_hold` and `student_obligation`. |
| O1 | Observation | **Upheld** | A lapsed student stays `enrolled` with full study access while BP-02-011 runs ([`access.ts`](../../../apps/api/src/platform/delivery/producers/access.ts)). |
| O2 | Observation | **Upheld** | Only a tuition hold blocks, and only under `registration.financialHoldBlocks = tuition-hold`. |
| O3 | Observation | **Upheld** | Confirmation and lapse are bitemporal versions; a lapsed confirmation can be confirmed only by registry, with reason `late` (lines 214–216). |

**Counts (12 findings):** 12 Upheld, 0 Upheld changed, 0 Resolved since, 0 Not upheld.

## New findings

| ID | Severity | What is wrong | Evidence | What to change |
|---|---|---|---|---|
| N1 | Minor | `reminderAt` is stored on a period but nothing reads it. Students get no opening notice and no reminder, which the page's steps and W010's `reminder_sent` state assume. | `reminderAt` appears only in `registration-periods/service.ts` line 107 and [`routes/registration-periods.ts`](../../../apps/api/src/routes/registration-periods.ts) lines 19 and 212; there is no notification call in the service. | Send a portal notification when a period opens and at `reminderAt` to students still `pending`, with the closing date. |
| N2 | Minor | Closing a period is a manual registry action, with no prompt once `closesAt` has passed. If it is not closed, no lapse, BP-02-011 case or UKVI `non-enrolment` alert is raised. The row c clock still runs from the end of the enrolment period. | `closePeriod` is called only from the route; nothing in [`worker.ts`](../../../apps/api/src/worker.ts) or `app.ts` closes periods. | Raise an overdue task (or close automatically, tenant setting) when `closesAt` has passed and the period is still open. Show the UKVI deadline on it. |
| N3 | Observation | For a continuing sponsored student, the 10 working days are counted from the period close (row c). That is at least as early as row g (10 working days of knowing) would require, so it is the safe reading. | `non-registration-service.ts` line 328. | Keep it. Raise the row g withdrawal report when the withdrawal is approved (BL-213). |

## Open questions

| ID | Question | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| OQ-1 (BL-135) | Split W010, or configure institutional variants? | **Closed: configure, do not split.** Academic confirmation is `reenrolment_confirmation`. Financial registration is a separate status on the year's `fee_liability` and blocks only by configuration. Right to study and future checks are blocker providers. Each exchange has its own ledger entry. | Reviewer judgement | High | Academic Registrar |
| OQ-2 (BL-136) | Status codes for action-required and manual-review cases? | **Closed: keep `pending`, `confirmed` and `lapsed`.** "Action required" is the list of computed blockers with codes; "manual review" is the BP-02-011 case and its flags. | Reviewer judgement | High | Data architect |
| OQ-3 (BL-137) | Terms version, channel and confirming actor on `reenrolment_confirmation`? | **Closed: built.** The remaining work is F4 (BL-210) and F5. | Reviewer judgement | High | Data architect with the DPO |
| OQ-4 (BL-138) | Which SLC messages occur at re-registration and which at attendance points, per scheme? | **Stays open: an organisation fact, taken from the SLC provider manual.** The safe default is as built: annual re-registration sends nothing to SLC; attendance confirmation is a BP-07-002 worklist after each scheme's attendance point; initial registration sends the first confirmation. | Organisation fact | Medium | Head of Student Finance |
| OQ-5 (BL-139) | Minimum evidence from partner providers? | **Stays open: an organisation fact per partnership agreement.** Proposed default once F7 is built: the partner confirms continued registration per student by period close, from a named contact, held as an evidence reference; a missing confirmation blocks. | Organisation fact | Medium | Collaborative provision lead |
| OQ-6 (BL-140) | Does failure to re-register trigger W007 automatically? | **Closed: never automatically.** It always takes a BP-02-011 decision, and the withdrawal is decided by a second person (D-9, built). | Reviewer judgement | High | Academic Registrar |
| OQ-7 (BL-141) | Implement `srs.student.re-enrolled`, or replace it with a general event? | **Closed: implemented; keep the name.** It is published on every confirmation, initial or annual, with `periodType`. Whether domain events need a transactional outbox (F8) goes to the enterprise solutions architect. Until then, no adapter may depend on this event alone. | Reviewer judgement; architecture decision (F8) | High | Integration architect; enterprise solutions architect |

## Organisation facts for the adoption checklist

These are proposed rows. The merging session numbers them after A-22.

| Line | What the institution supplies | Who | When | Safe default until then |
|---|---|---|---|---|
| L1 | Re-registration period dates, reminder dates, and who closes the period | Academic Registrar | Before each academic year | Registry opens and closes each period by hand; the overdue prompt once N2 is built |
| L2 | The SLC confirmation map for each scheme (SFE, SFW, SFNI, SAAS), for part-time and for distance learning (OQ-4) | Head of Student Finance | Before the first SLC attendance point | Re-registration sends nothing to SLC; attendance confirmation through the BP-07-002 worklist |
| L3 | For each partnership: the evidence the partner sends for continued registration, its format and its timing (OQ-5) | Collaborative provision lead | Before partner students re-register | Registry confirms partner students by hand (assisted, with a reason) |
| L4 | Whether a lapsed student keeps study access during the BP-02-011 contact period (O1) | Academic Registrar | Before go-live | Access follows status: a lapsed student stays `enrolled` with full access |

## Ratification

The **Academic Registrar** ratifies once C1 and C2 are met. They check the answers to OQ-1, OQ-2, OQ-3 and OQ-6 and the facts L1 and L4. The **Head of Student Finance** supplies OQ-4. The **collaborative provision lead** supplies OQ-5. The **enterprise solutions architect** decides the outbox (F8).

## Not checked

- The SLC provider manual and per-scheme attendance rules.
- Tests were not run. The portal and admin registration screens, and the wording and accessibility of the blocker messages, were not reviewed.
