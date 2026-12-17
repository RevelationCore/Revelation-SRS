# ADR-028: Exceptional-Circumstances Decision Authority and Separation of Duties

**Status**: Accepted for generic product implementation; item 8 amended by [ADR-029](ADR-029-tenant-bound-service-identity-for-wellbeing-hand-offs.md) (2026-11-21); items 4 and 9 amended 2026-12-13 following [SME-72](sme-delegate-decisions-2026-12-11.md#sme-72-decision-notices-to-students-and-the-review-route-they-name) (BL-252, BL-703: students are told an upheld outcome with a reason written for them, never the internal rationale); item 9 amended 2026-12-16 (BL-253: a student's claim and narrative go to the EC case system, never to core)
**Date**: 2026-11-20
**Follows**: [ADR-017](ADR-017-minimum-necessary-outcomes-and-restricted-evidence.md) (minimum-necessary outcomes, restricted evidence); [Phase 5 gap-closure decisions](phase-5-gap-closure-decisions.md), D-41
**Backlog**: BL-036; process [BP-04-005 Manage exceptional circumstances](../business-processes/04-learning-engagement-and-support/bp-04-005-manage-exceptional-circumstances.md)

## Context

Exceptional-circumstances (EC) claims can be run in two places.

**In core** (`apps/api/src/routes/circumstances.ts`):
- A student submits a claim (`circumstances:submit`) and sees their own (`circumstances:read:own`). *(Since 2026-12-16, BL-253: a student submits to the EC case system, `ec-claim:submit:own`; `circumstances:submit` is retired.)*
- Registry records claims (`circumstances:write`).
- Since D-41, an outcome is a proposal. It is decided through a governed review (`EcDeterminationService`, workflow `ec-determination`) by a holder of `circumstances:decide` (today `registry-administrator` and `exam-board-chair`). The service refuses a decision by the proposer or by whoever recorded the claim.

**In the wellbeing module** (`modules/wellbeing/src/routes/ec-claims.ts`): staff run the case and its restricted evidence.
- **Routes.** Seven routes: record, list, read, change status, record an evidence review, determine, and withdraw.
- **Handoff.** An upheld determination goes to core through F-WELL-SIS-02 (`srs/srs-ec-client.ts`). Core turns it into a new proposal, so a core decider decides the claim a second time.
- **Permissions.** Phase 1 found that the routes checked no permission. It added `ec-claim:read` and `ec-claim:manage`, both granted to `wellbeing-advisor` and `registry-administrator` (`packages/domain/src/permissions.ts`; test `modules/wellbeing/test/ec-claim-authorisation.int.test.ts`).

The phase 1 permissions leave four gaps in the wellbeing routes:
- **One permission records, assesses and decides,** so one person can record a claim, mark its evidence sufficient and uphold it.
- **The acting user comes from the request body.** The determination's `authorisedById` and the evidence review's `reviewerId` are free text, so a caller can name someone else as the decider.
- **`PATCH /ec-claims/:id/status` accepts any status code,** `upheld` and `not_upheld` included. The EC claim has no transition rules in `domain/status-rules.ts`, so the determination route can be bypassed entirely.
- **The determination's audit row is mislabelled.** It is written with `resourceType: 'disability-case'`, not `ec-claim`.

Two other points bear on the decision:
- **BP-04-005 separates the roles.** Its actors include a Case Officer (intake, evidence, recording) and an Authorised Decision Maker. The exam board acts on the authorised outcome "rather than adjudicating the personal circumstances behind it".
- **D-41 left one question to the institution:** who decides EC, a panel or a delegated officer.

## Decision

1. **Two EC roles, named after the BP-04-005 actors.**
   - **`ec-case-officer`** runs claims: intake, evidence, status and withdrawal.
   - **`ec-decision-maker`** decides outcomes.

   An institution assigns them to whichever staff run EC, registry or wellbeing, without granting either group the other's wider special-category access.
2. **Deciding is a separate permission.** Permission mapping in `packages/domain/src/permissions.ts`:

   | Permission | Routes | Roles |
   |---|---|---|
   | `ec-claim:read` | `GET /ec-claims`, `GET /ec-claims/:id` | `ec-case-officer`, `ec-decision-maker`, `wellbeing-auditor` (`wellbeing-advisor` removed 2026-12-11, BL-469) |
   | `ec-claim:manage` | `POST /ec-claims`, `PATCH /ec-claims/:id/status`, `POST /ec-claims/:id/evidence-reviews`, `POST /ec-claims/:id/withdraw` | `ec-case-officer` (`wellbeing-advisor` removed 2026-12-11, BL-469) |
   | `ec-claim:determine` (new) | `POST /ec-claims/:id/determine` | `ec-decision-maker` |

   - **`registry-administrator` loses both wellbeing EC permissions.** Registry receives the minimum-necessary outcome in core (ADR-017). An institution whose registry runs EC assigns `ec-case-officer` to those staff.
   - **No student role holds an `ec-claim:*` permission.**
3. **The same two roles act in core.**
   - `circumstances:read` and `circumstances:write` add `ec-case-officer`.
   - `circumstances:decide` becomes `ec-decision-maker` only, removing `registry-administrator` and `exam-board-chair`.

   This changes D-41's role mapping, not its mechanism. Exam board chairs keep reading decided outcomes, as BP-04-005 requires.
4. **Separation of duties, enforced in the service.**
   - **Who may not decide.** `POST /ec-claims/:id/determine` returns 403 problem `separation-of-duties` when the acting user is either of these:
     - the actor on any version of the claim (recorded it or changed its status);
     - the reviewer on any of its evidence reviews (assessed it).
   - **How actors are compared.** By `sub`, and also by `srsPersonId` when both records carry it.
   - **Withdrawal.** It is not a decision, so it needs no separation.
   - **In core,** `EcDeterminationService.#assertIndependent` already refuses the proposer and the recorder. Its rule is unchanged.
   - **The reason for the student** (item 9, amended 2026-12-13): the proposer writes it with the proposal and cannot change it afterwards. The decider may reword it only as part of a vote to uphold, and only once the reworded text can be stored with the decision beside the proposer's, so the record shows who wrote the words the student was sent (BL-710). Until then a rewording on a decision is refused (422). Rewording never changes the proposed outcome: a decider who disagrees with the outcome does not uphold it.
5. **The acting user comes from the token.**
   - `authorisedById` (determine) and `reviewerId` (evidence review) are removed from the request bodies. The service sets them from the authenticated user.
   - The routes return 400 if either field is sent, so that old clients fail loudly rather than being silently ignored.
6. **Only the determination sets a determined status.**
   - Add `EC_CLAIM_TRANSITIONS` to `modules/wellbeing/src/domain/status-rules.ts`:

     | From | Allowed next |
     |---|---|
     | `active`, `submitted` | `evidence_pending`, `under_review`, `closed` |
     | `evidence_pending` | `under_review`, `closed` |
     | `under_review` | `evidence_pending`, `closed` |
     | `upheld`, `not_upheld` | `closed` |
     | `closed` | none (final) |

   - `PATCH` returns 409, with the allowed next statuses, for anything else, `upheld` and `not_upheld` included. Those two are set only by `/determine`. Withdrawal stays a move to `closed` through `/withdraw` (as today), with its reason recorded.
7. **Decision body: a delegated officer by default, a panel if configured.**
   - **Setting.** The tenant setting `ec.decisionAuthority` is `delegated-officer` (the default) or `panel`.
   - **On the record.** The determination records `decisionBodyCode`, from a new value set `ec-decision-body` (`delegated-officer`, `panel`).
   - **In panel mode,** the decision maker records the panel's decision and must give `panelMeetingRef`. Separation of duties applies to the person recording it.
   - **In core,** a panel's quorum is configured in the `ec-determination` governed-review workflow definition.
8. **A wellbeing determination is decided once, not twice.**
   - When the wellbeing module is a tenant's EC case system, core records its upheld outcome as decided, not as a new proposal.
   - F-WELL-SIS-02 v2 carries `determinationId`, `decidedBy`, `decisionBodyCode` and `decidedAt`.
   - Core accepts it only from the wellbeing module's service client, checked by `azp`, with a new permission `circumstances:record-determined` held by `integration-service`.
   - Core stores the provenance and does not re-adjudicate.
   - Until this ships, core's second decision stays in place. It is stricter, not weaker.
9. **Students are unchanged.** They submit and see their own claims in core (`circumstances:submit`, `circumstances:read:own`) and see the decided outcome, never the evidence reviews or the rationale held in the wellbeing module.

   *Amended 2026-12-13 ([SME-72](sme-delegate-decisions-2026-12-11.md#sme-72-decision-notices-to-students-and-the-review-route-they-name); built by BL-252; recorded by BL-703):*
   - *What the student is told.* When an EC outcome is upheld and applied, the student gets a decision notice: in full in the portal, and by an email that says only that a decision has been made, with the portal link. The notice gives the outcome, the assessments or modules it covers, a reason written for the student, the review route, and the ombudsman as the last step.
   - *The student reason is a separate field.* It is `ec_determination.student_reason`, up to 2000 characters, required on every proposal: including `no-action`, an outcome recorded with the claim, and the wellbeing hand-off. It is written so the student can read it. It is not "the rationale" this item withholds.
   - *Still never shown to the student, in any channel:* the proposal `reason`, `decision_reason`, the wellbeing `determinationRationale`, evidence reviews, evidence, and the names of the proposer, decider or reviewers.
   - *A proposal not upheld sends nothing.* It is an internal step and the claim stays pending. A claim the wellbeing service does not uphold is told to the student through core by SME-73 (BL-707, 2026-12-13): `POST /students/{personId}/ec-not-upheld-notices`, held only by the wellbeing service, sends the standard EC notice (outcome Not upheld, the student reason, the EC review route and ombudsman) and keeps only the notice; no claim, determination or event reaches core or the board.
   - *Wellbeing boundary.* Of the free text in a wellbeing determination, only the student reason should cross to core; the rationale stays in the module (ADR-017). Today the hand-off still sends the rationale as `notes`, which the student can read through the self-read list: BL-711 fixes that.
   *Amended 2026-12-16 (BL-253, pre-review EB-1):*
   - *A student submits a claim to the EC case system, not to core.* The portal sends the claim and the student's account of it to the wellbeing module (`POST /ec-claims/own`, permission `ec-claim:submit:own`), as it already does for adjustment requests. The narrative is held there, with the claim, and is never written to core SRS.
   - *Core keeps outcomes only.* Core hears of a claim when it is decided: the upheld outcome by the hand-off (item 8), or, if not upheld, only the notice (SME-73). Core's student submission route, `POST /exceptional-circumstances/submissions`, and its permission `circumstances:submit` are retired.
   - *What the student sees.* Their own claims and status from the wellbeing module (`GET /ec-claims/own`, `ec-claim:read:own`), with their own words only where they submitted the claim themselves, and never the evidence reviews, the determination or its rationale; and the decided outcomes from core, as before.
   - *Consequence.* An undecided claim is not in core, so it is not in the board pack until it is decided. That matches SME-73, where a claim not upheld never reaches the board.
   - *Not changed here.* `ec_determination.reason` is still required free text; making it a coded reason with an optional classified note is BL-742. Narratives that earlier student submissions left in `exceptional_circumstances.notes` are BL-743.
10. **Audit.** Determination audit rows use `resourceType: 'ec-claim'`.

## Rationale

- **It follows the process.** BP-04-005 separates the Case Officer from the Authorised Decision Maker. Separate permissions, and a service-level refusal of the same person, make that separation hold whatever the screen does (pattern P-22).
- **Least privilege.** Dedicated roles avoid giving registry staff wellbeing case access, or wellbeing staff registry write access, just to run EC (core principle 6). Removing `exam-board-chair` from deciding keeps the board on the outcome, not the circumstances (ADR-017).
- **Separation must hold everywhere.** It means nothing while the decider is self-declared in the body or `PATCH` can set `upheld`, so both are closed.
- **One authority for each decision.** Deciding twice gives two answers and a confusing audit trail.

## Options considered

| Option | Verdict |
|---|---|
| Keep phase 1's mapping (`read` and `manage` for advisers and registry) | Rejected. One person can record, assess and uphold |
| Add `ec-claim:determine` to the existing roles (`wellbeing-panel-chair`, `registry-administrator`) | Rejected. It bundles EC authority with adjustment panels and broad registry rights; institutions organise EC differently |
| Separate permission and dedicated roles, with separation of duties in the service | **Chosen** |
| Require a panel (several deciders) for every claim | Rejected as the default. Many providers delegate routine claims to an officer; panel mode is configuration |

## Consequences

- **Accounts must be assigned.** IAM must assign the two new realm roles, and the demo personas and seed data need them. Until they are assigned, no one can decide a wellbeing EC claim or a core EC proposal (fail closed).
- **Old clients break.** Clients sending `authorisedById` or `reviewerId`, or using `PATCH` to set a determined status, get 400 or 409. The admin EC screens change accordingly. The project is Alpha, so breaking this now is acceptable.
- **Two people are needed.** A small institution where one officer runs and decides every claim must now involve a second person. This is deliberate.
- **The institution must confirm:**
  - who holds `ec-decision-maker`: a panel or a delegated officer (closes the D-41 open question);
  - whether `wellbeing-advisor` should keep `ec-claim:manage` by default;
  - the panel quorum if `panel` is chosen.

  The process owner and the academic registrar confirm, through the BP-04-005 review.

## Guard

- **`ec-claim-authorisation.int.test.ts` becomes a role matrix:** each of the seven routes against each role above, and against `student`, `registry-administrator` and `exam-board-chair`, expecting 403.
- **New separation tests:**
  - the recorder determines: 403;
  - an evidence reviewer determines: 403;
  - a third user determines: 201 or 204;
  - `PATCH` to `upheld`: 409;
  - `authorisedById` in the body: 400.
- **Core:** a `circumstances:decide` test for `exam-board-chair` (403) and for `ec-decision-maker` (200).
- **Pattern P-22's governed-steps table** gains rows `ec-claim / determine / differs from recorder and evidence reviewer` and `ec-determination / decide / differs from proposer and recorder`, each pointing at its test.
- **Student notice (item 9, amended 2026-12-13):** an upheld determination's notice contains the student reason and none of `reason`, `decision_reason`, the wellbeing rationale or staff names; a not-upheld vote sends no notice; a proposal without `studentReason` is refused; a rewording on a decision is refused and leaves the proposer's text unchanged (`ec-outcome-notices.int.test.ts`).
