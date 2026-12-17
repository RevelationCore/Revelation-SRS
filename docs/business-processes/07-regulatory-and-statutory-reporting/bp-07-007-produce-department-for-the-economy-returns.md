# BP-07-007 — Produce Department for the Economy returns

> Status: Draft
> Domain: 07 — Regulatory and statutory reporting
> Owner: Head of Planning (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-07-006](../07-regulatory-and-statutory-reporting/bp-07-006-produce-medr-regulatory-and-funding-returns.md) · [Domain index](README.md) · [Next: BP-07-008](../07-regulatory-and-statutory-reporting/bp-07-008-resolve-a-statutory-submission-data-quality-issue.md) · [Library home](../README.md)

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
| Revelation workflows | Gap |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | Northern Ireland return/extract and sign-off; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.produce.department.for.the.economy.returns.completed` |
| Integration contracts | SRS/HESA snapshot → DfE |

## Purpose and outcome

Producing Department for the Economy returns turns the institution's Northern Ireland student population into the return the Department requires, cross-checked against HESA and prior-period totals so an inconsistency between returns is caught internally rather than by the Department. Freezing the population before extraction, and obtaining institutional sign-off before secure submission, means the figures the Department receives are the same figures the institution can reproduce and explain later. Receipt, queries, amendments and a reproducible snapshot are retained as a single evidential record.

## Scope

**Starts when:** A Department for the Economy data or funding requirement is due.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| DfE Returns Officer | Initiates or owns the principal business action |
| Data Owners | Provides evidence, decision, system processing or governed support |
| Accountable Signatory | Provides evidence, decision, system processing or governed support |
| Department for the Economy | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Head of Planning (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

A Department for the Economy data or funding requirement is due.

## Main flow

1. **DfE Returns Officer** confirm collection scope, HESA dependency, definitions and deadline.
2. **Data Owners** freeze the Northern Ireland provider/student population.
3. **Data Owners** extract with source and code lineage.
4. **DfE Returns Officer** validate against HESA, finance and prior-period totals.
5. **Data Owners** obtain institutional sign-off and submit securely.
6. **Accountable Signatory** retain receipt, queries, amendments and reproducible snapshot.

## Alternative flows

### A1 — Variant

- **A1.1** University and FE-delivered HE requirements remain distinct.

### A2 — Variant

- **A2.1** Statistical outputs derived from HESA reconcile to the accepted HESA submission.

## Exception flows

### E1 — Control exception

- **E1.1** Unclear scope or conflicting definition is escalated.

### E2 — Control exception

- **E2.1** Rejected data follows governed correction/resubmission.

## Postconditions

### Successful

- The Northern Ireland return/extract and sign-off is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-069 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | No DfE-specific contract, definition catalogue or sign-off workflow exists. | Revelation | SRC-015–SRC-019 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |

## National and institutional variations

### England

OfS and other England-specific requirements apply only to providers in scope.

### Scotland

SFC and SAAS requirements apply in addition to UK-wide collections; do not reuse England-only codes.

### Wales

Medr and Student Finance Wales requirements apply, including Welsh-medium data uses.

### Northern Ireland

Department for the Economy and Student Finance NI requirements apply.

### Institutional policy points

Terminology, authority, deadlines, evidence, thresholds, communication, appeals/reviews, partner responsibility and target-system ownership.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| Northern Ireland return/extract and sign-off | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS/HESA snapshot | DfE | return/extract | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as DfE Returns Officer
    participant A2 as Data Owners
    participant A3 as Accountable Signatory
    participant A4 as Department for the Economy
    A1->>A2: 1. confirms collection scope, HESA dependency, definitions and deadline
    A2->>A2: 2. freezes the Northern Ireland provider/student population
    A2->>A1: 3. extracts with source and code lineage
    A1->>A2: 4. validates against HESA, finance and prior-period totals
    A2->>A4: 5. obtains institutional sign-off and submits securely
    A3->>A3: 6. retains receipt, queries, amendments and reproducible snapshot
    alt Valid and authorised
        A3->>A1: Record and communicate outcome
    else Incomplete or exception
        A3->>A1: Retain case with owner and reason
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
| [SRC-069](../source-register.md) | External process, regulatory or sector evidence |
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
