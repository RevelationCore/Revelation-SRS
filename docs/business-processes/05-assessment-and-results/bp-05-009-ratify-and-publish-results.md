# BP-05-009 — Ratify and publish results

> Status: Draft
> Domain: 05 — Assessment and results
> Owner: Head of Examinations and Awards (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-05-008](../05-assessment-and-results/bp-05-008-complete-external-examiner-review.md) · [Domain index](README.md) · [Next: BP-05-010](../05-assessment-and-results/bp-05-010-submit-and-examine-a-pgr-thesis.md) · [Library home](../README.md)

## Applicability

| Dimension | Applies |
|---|---|
| Common | UK |
| Nations | England; Scotland; Wales; Northern Ireland |
| Provider types | Providers operating this process; exact regulatory scope is configured |
| Levels and modes | UG; PGT; PGR; full-time; part-time; distance and collaborative provision where relevant |
| Exclusions | Activities outside the stated start/end boundary |

## Traceability

| Type | References |
|---|---|
| Revelation workflows | W005 |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | ratified result, decision lock and publication status; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.ratify.and.publish.results.completed` |
| Integration contracts | SRS → portal/documents |

## Purpose and outcome

Ratifying and publishing results turns the board's decisions on a frozen data pack into a locked, authoritative outcome set and then releases it to students only at the authorised time, never before. Each decision, and any discretion the board exercised, is recorded with its reasons so the ratification can be explained later, and the student-facing outcome and appeal information is generated only from the locked, ratified set. The process tracks delivery and reconciles every portal and transcript consumer, so students, systems and the institution always agree on what was actually published.

## Scope

**Starts when:** A quorate authorised board considers complete results.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Exam Board Chair | Initiates or owns the principal business action |
| Board Chair | Provides evidence, decision, system processing or governed support |
| Assessment Officer | Provides evidence, decision, system processing or governed support |
| Enrolled Student | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Head of Examinations and Awards (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

A quorate authorised board considers complete results.

## Main flow

1. **Exam Board Chair** confirm quorum, conflicts, data-pack version and outstanding exceptions.
2. **Board Chair** record each decision and any authorised discretion with reasons.
3. **Board Chair** chair-sign and lock the ratified outcome set.
4. **Assessment Officer** generate student-facing outcome text and review/appeal information.
5. **Board Chair** publish only at the authorised release time.
6. **Assessment Officer** record delivery and reconcile portal/transcript consumers.

## Alternative flows

### A1 — Variant

- **A1.1** Chair’s action after the meeting follows tightly defined authority.

### A2 — Variant

- **A2.1** Embargoed or debt-related communication controls do not rewrite the academic outcome.

## Exception flows

### E1 — Control exception

- **E1.1** Non-quorate board cannot ratify.

### E2 — Control exception

- **E2.1** Publication failure leaves the ratified record intact and creates an operational incident.

## Postconditions

### Successful

- The ratified result, decision lock and publication status is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-059 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | Decision lock, discretion provenance and per-channel publication status need explicit modelling. | Revelation | SRC-015–SRC-019 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |

## National and institutional variations

### England

Awarding-provider regulations and external examining arrangements apply within the English regulatory context.

### Scotland

SCQF levels, Scottish degree structures and provider senate regulations must be configurable.

### Wales

CQFW context, Welsh-language operation and awarding/partner responsibilities must be configurable.

### Northern Ireland

Provider regulations, external examining and any professional-body requirements apply.

### Institutional policy points

Terminology, authority, deadlines, evidence, thresholds, communication, appeals/reviews, partner responsibility and target-system ownership.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| ratified result, decision lock and publication status | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS | portal/documents | ratified results | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Exam Board Chair
    participant A2 as Board Chair
    participant A3 as Assessment Officer
    participant A4 as Enrolled Student
    A1->>A2: 1. confirms quorum, conflicts, data-pack version and outstanding exceptions
    A2->>A3: 2. records each decision and any authorised discretion with reasons
    A2->>A2: 3. chair-signs and locks the ratified outcome set
    A3->>A4: 4. generates student-facing outcome text and review/appeal information
    A2->>A3: 5. publishes only at the authorised release time
    A3->>A3: 6. records delivery and reconciles portal/transcript consumers
    alt Valid and authorised
        A3->>A4: Record and communicate outcome
    else Incomplete or exception
        A3->>A4: Retain case with owner and reason
    end
```

## Open questions and decisions

| ID | Question/decision | Owner | Status |
|---|---|---|---|
| OQ-1 | Confirm the authoritative owner, workflow boundary and detailed requirement/contract mapping | Process owner/architect | Decided 2026-12-16 (SME-81): owner office as above; boundary and mapping as the 2026-11-21 pre-review proposes; the named holder is adoption checklist A-108 |
| OQ-2 | Which national, provider-type and mode variants require configuration? | Four-nation SME | Open |
| OQ-3 | Which evidence stays in a specialist system and what minimum outcome enters the SRS? | Data protection/data owner | Open |

## Sources

| Source | Supported content |
|---|---|
| [SRC-059](../source-register.md) | External process, regulatory or sector evidence |
| [SRC-015–SRC-019](../source-register.md) | Revelation workflows, actors, contracts, data and requirements |

## Related processes

[Process inventory](../process-inventory.md); adjacent lifecycle processes in the [process map](../process-map.md).

## Review record

| Review | Reviewer | Date | Outcome |
|---|---|---|---|
| Research/documentation | Codex implementation role | 2026-07-26 | Drafted |
| Required reviews | Process, national, data and integration SMEs (TBC) | — | Pending |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-07-26 | Codex | Initial research draft |
