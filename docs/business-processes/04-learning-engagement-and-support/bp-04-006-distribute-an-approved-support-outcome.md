# BP-04-006 — Distribute an approved support outcome

> Status: Draft
> Domain: 04 — Learning, engagement and support
> Owner: Head of Disability Services (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-04-005](../04-learning-engagement-and-support/bp-04-005-manage-exceptional-circumstances.md) · [Domain index](README.md) · [Next: BP-05-001](../05-assessment-and-results/bp-05-001-establish-assessment-structures.md) · [Library home](../README.md)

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
| Revelation workflows | W002/W003 partial |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | per-system support distribution and acknowledgement; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.distribute.an.approved.support.outcome.completed` |
| Integration contracts | SRS → exam/VLE/attendance/timetabling |

## Purpose and outcome

This process pushes an already-approved support or adjustment outcome — from reasonable-adjustment or exceptional-circumstances casework — out to every downstream system that needs to act on it, such as exam scheduling, the VLE and attendance monitoring, as per-target, effective-dated instructions. It exists so that each receiving system gets only the operational instruction it needs (add, change or withdraw), each hand-off is acknowledged and reconciled individually, and a failure to apply the outcome in one system never silently revokes the approved outcome or exposes the medical or personal context behind it.

## Scope

**Starts when:** An approved adjustment or support outcome becomes effective or changes.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| SRS | Initiates or owns the principal business action |
| Support Service | Provides evidence, decision, system processing or governed support |
| Exam Scheduling | Provides evidence, decision, system processing or governed support |
| VLE/Attendance | Provides evidence, decision, system processing or governed support |
| Integration Administrator | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Head of Disability Services (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

An approved adjustment or support outcome becomes effective or changes.

## Main flow

1. **SRS** derive authorised recipients and the minimum instruction for each target.
2. **SRS** create one effective-dated distribution item per target.
3. **SRS** send add, change or withdraw instructions idempotently.
4. **VLE/Attendance** record acknowledgement and target reference.
5. **Integration Administrator** surface incomplete delivery to the owning support service.
6. **Support Service** reconcile target snapshots until every item is applied or explained.

## Alternative flows

### A1 — Variant

- **A1.1** Urgent manual implementation is later reconciled to the authoritative outcome.

### A2 — Variant

- **A2.1** Target-specific wording hides unnecessary medical/context evidence.

## Exception flows

### E1 — Control exception

- **E1.1** Missing mapping is quarantined without silently dropping support.

### E2 — Control exception

- **E2.1** A target failure does not revoke the approved outcome.

## Postconditions

### Successful

- The per-system support distribution and acknowledgement is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-017, SRC-055, SRC-057 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | A reusable per-target distribution ledger is absent. | Revelation | SRC-015–SRC-019 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |

## National and institutional variations

### England

Provider policy operates alongside English regulatory conditions and, where applicable, Student sponsor duties.

### Scotland

Provider regulations and Scottish academic terminology apply; funding and support ownership may differ.

### Wales

Provider regulations, Welsh-language communication and Medr context apply.

### Northern Ireland

Provider regulations and Department for the Economy context apply.

### Institutional policy points

Terminology, authority, deadlines, evidence, thresholds, communication, appeals/reviews, partner responsibility and target-system ownership.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| per-system support distribution and acknowledgement | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS | exam/VLE/attendance/timetabling | support outcome | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    participant SRS
    participant Support as Support Service
    participant Exam as Exam Scheduling
    participant VLE as VLE/Attendance
    participant IntAdmin as Integration Administrator

    SRS->>SRS: 1. Derive authorised recipients and the minimum instruction for each target
    SRS->>SRS: 2. Create one effective-dated distribution item per target
    SRS->>Exam: 3. Send add, change or withdraw instructions idempotently
    VLE->>SRS: 4. Record acknowledgement and target reference
    IntAdmin->>Support: 5. Surface incomplete delivery to the owning support service
    Support->>Support: 6. Reconcile target snapshots until every item is applied or explained
    alt Valid and authorised
        SRS-->>Support: Record and communicate outcome
    else Incomplete or exception
        SRS-->>Support: Retain case with owner and reason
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
| [SRC-017, SRC-055, SRC-057](../source-register.md) | External process, regulatory or sector evidence |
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
