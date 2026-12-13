# SME Delegate Decisions, 2026-12-13

> Status: Decided (2026-12-13); open to ratification
> Date: 2026-12-13
> Context: SME-73: BL-707, found in BL-252 and named in [ADR-028](ADR-028-exceptional-circumstances-decision-authority.md) item 9 (amended 2026-12-13): how a student is told that the wellbeing service did not uphold an exceptional-circumstances claim. The notice content rule, the review route and the channels are already decided ([SME-72](sme-delegate-decisions-2026-12-11.md#sme-72-decision-notices-to-students-and-the-review-route-they-name)) and are not revisited.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-73, continuing [SME-72](sme-delegate-decisions-2026-12-11.md).

Roles taken: UK HE academic registrar, with the data protection officer and the complaints and appeals lead.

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

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-73 | How a student is told that the wellbeing service did not uphold an EC claim | The wellbeing module requires a student reason on `not_upheld` and sends it, through its outbox, to a new narrow core route that sends the SME-72 EC notice and records only the notice. Core creates no EC claim, determination, event or board data. A withdrawal sends nothing | Product decision |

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

## Adoption checklist

No new items. A-24 (EC review procedure: name, web address and time limit) also covers notices for claims the wellbeing service does not uphold.
