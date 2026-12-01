# SME Delegate Decisions, 2026-12-01

> Status: Decided (2026-12-01); open to ratification
> Date: 2026-12-01
> Context: BL-626, found by BL-625: does a processing restriction stop wellbeing retention closure?
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-53, continuing [SME-48 to SME-52](sme-delegate-decisions-2026-11-29.md).

Work may proceed before ratification. The decision is recorded in full as [ADR-040](ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) decision 4.7.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| UK GDPR Art. 18, legislation.gov.uk | Latest available (revised) text, read 2026-12-01. 18(1)(b): processing unlawful and the subject "opposes the erasure"; 18(1)(c): the controller no longer needs the data but the subject needs it for legal claims; 18(2): "with the exception of storage", processing only on the listed grounds; 18(3): the subject is told before a lift | SME-53 |
| UK GDPR Art. 22 | From knowledge, not re-read | SME-53: `no-automated-decision` does not hold closure |
| Code | Branch `phase-1-security-isolation` at 109216b, read 2026-12-01: `modules/wellbeing/src/routes/admin-retention.ts`, `modules/wellbeing/src/projections/restriction.ts`, `modules/wellbeing/src/db/schema/person-restriction.ts`, `packages/domain/src/restriction-effect.ts`, `apps/api/src/platform/privacy/retention-service.ts` (BL-284 skips), `apps/api/src/platform/privacy/rights-request-service.ts` (`placeHold`, `recordDisposition`), `apps/api/src/platform/privacy/automated-outcome-register.ts` | SME-53 |

## Summary

| Row | Question | Answer | How |
|---|---|---|---|
| BL-626 | Does a processing restriction stop wellbeing retention closure, and later disposal? | Closure is held by an applied `processing-paused` restriction, with no release, and the case closes at the first run after the lift. Disposal, once built, is held by any restriction, record hold or open rights request, checked against core | New: SME-53 |

## SME-53: Retention closure of a restricted person's wellbeing case

Decided by the AI SME delegate (role: data protection officer and records manager) on 2026-12-01, under the product owner's delegation. Ratifiable by: data protection officer.

- **Question.** BL-626: `POST /api/v1/admin/retention/apply` closes every active wellbeing case past its `retention_due_date` without consulting the module's `person_restriction` projection.
- **Kind.** Product decision. It is not configurable, because it follows from Art. 18(2).
- **Decision.**
  - The apply run leaves open every due case whose person has an applied `processing-paused` restriction in the projection. It ignores `releasedFlowCodes`.
  - It reports `{ closedCases, heldCases }`.
  - A held case closes at the first run after the lift.
  - `no-automated-decision` and `no-marketing` do not hold closure.
  - Disposal of wellbeing records, when built (BL-242, BL-486), is held by any unlifted restriction of any kind, an active record hold or an open rights request. It checks core's records at execution, as core anonymisation does (BL-284).
- **Rationale.**
  - Closing a case is processing beyond storage, and it is the step before disposal. Art. 18(1)(b) and (c) restrictions exist to stop the record going.
  - Closure destroys nothing, so a projection that is seconds behind is an acceptable gap for closure. Disposal is irreversible, so it reads core's authoritative state.
  - A lift is preceded by telling the person (Art. 18(3)), and a person who holds `wellbeing-retention:write` set the date. So closing after the lift needs no review, unlike a held outcome (ADR-040 4.4), which may be stale.
- **Options rejected.**
  - *Call `outcomeRestriction` with a family.* Retention is not a rule-run family. A `rules:retention` release would invent a release that Art. 18(2) does not need, since lifting is the route.
  - *A `record_hold` per case.* `record_hold` hangs off core's `retention_assignment`, which wellbeing cases do not have (P-20). It would also be a second state, copied on each apply and lift, that could disagree.
  - *Hold under every restriction kind for closure too.* `no-automated-decision` is about Art. 22 decisions, and closure has no legal or similarly significant effect. Holding under `no-marketing` has no basis.
  - *Refer held cases for review after the lift.* This adds work for a date a person already set, and there is no staleness risk.
- **Adoption checklist.** No new item. The retention periods are A-25 and A-86. Lifting a restriction is the DPO's judgement on each case, recorded when the lift is made, so no product default is needed.
- **Consequences.** These are backlog-ready lines for the implementer. They are not added to the backlog here.

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| Wellbeing retention apply skips cases of a `processing-paused` person and reports `heldCases` (ADR-040 4.7), with an integration test and an `automated-outcome-register` entry (`not-a-decision`) | Feature | Wellbeing | P2 | S |
| BL-242 and BL-486 acceptance: wellbeing disposal is held by any unlifted restriction, record hold or open rights request, checked against core at execution | Detail on existing rows | Wellbeing | P1 | none |

## Not decided here

- Whether closing an active wellbeing case by date, with no practitioner involved, is good practice for case management. That is a wellbeing service question for the head of student wellbeing, and it is outside BL-626.
