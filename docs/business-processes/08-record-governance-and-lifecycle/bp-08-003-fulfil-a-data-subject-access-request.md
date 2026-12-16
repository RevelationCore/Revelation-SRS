# BP-08-003 — Fulfil a data subject access request

> Status: Draft
> Domain: 08 — Record governance and lifecycle
> Owner: Data Protection Officer (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-08-002](../08-record-governance-and-lifecycle/bp-08-002-correct-personal-or-enrolment-data.md) · [Domain index](README.md) · [Next: BP-08-004](../08-record-governance-and-lifecycle/bp-08-004-assess-restriction-rectification-or-erasure-rights.md) · [Library home](../README.md)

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
| Data entities | rights request, search scope, review and disclosure; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.fulfil.a.data.subject.access.request.completed` |
| Integration contracts | SRS/connected systems → DSAR workspace |

## Purpose and outcome

When a data subject exercises their right to ask what personal data the institution holds about them, this process coordinates a complete and defensible response within the statutory deadline. It brings together the Data Protection Team, the owners of every system that might hold relevant data, and a disclosure reviewer who checks for third-party information, exemptions and security sensitivities before anything is released. The outcome is a secure, accessible disclosure package together with a recorded trail of what was searched, what was withheld and why, and confirmation that the request has been closed.

## Scope

**Starts when:** A valid subject access request is received.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Data Subject | Initiates or owns the principal business action |
| Data Protection Team | Provides evidence, decision, system processing or governed support |
| System/Data Owners | Provides evidence, decision, system processing or governed support |
| Disclosure Reviewer | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Data Protection Officer (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

A valid subject access request is received.

## Main flow

1. **Data Protection Team** logs receipt of the request, confirms identity assurance, the request scope and the statutory deadline.
2. **Data Protection Team** locates personal data across SRS, integrations, cases, documents and logs.
3. **System/Data Owners** collect reproducible search evidence without altering source records.
4. **Disclosure Reviewer** reviews third-party data, exemptions, privilege and security.
5. **Data Protection Team** produces an accessible, secure disclosure with the required supplementary information.
6. **Data Protection Team** records delivery, decisions, correspondence and closure.

## Alternative flows

### A1 — Variant

- **A1.1** Clarification or deadline extension is used only where the legal test is met.

### A2 — Variant

- **A2.1** Repeated or broad requests remain assessed individually.

## Exception flows

### E1 — Control exception

- **E1.1** Identity uncertainty pauses disclosure.

### E2 — Control exception

- **E2.1** Restricted/exempt material is recorded with reason and communicated as legally permitted.

## Postconditions

### Successful

- The rights request, search scope, review and disclosure is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-071 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | No cross-system search manifest, disclosure review or rights-request audit workflow exists. | Revelation | SRC-015–SRC-019 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |

## National and institutional variations

### England

UK GDPR and the Data Protection Act 2018 apply; provider retention and legal obligations define implementation.

### Scotland

The common data-protection framework applies with Scottish provider governance and public-records obligations where relevant.

### Wales

The common data-protection framework applies; Welsh-language communication preferences must be honoured.

### Northern Ireland

The common data-protection framework applies with Northern Ireland provider governance.

### Institutional policy points

Terminology, authority, deadlines, evidence, thresholds, communication, appeals/reviews, partner responsibility and target-system ownership.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| rights request, search scope, review and disclosure | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS/connected systems | DSAR workspace | search/export | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Data Subject
    participant A2 as Data Protection Team
    participant A3 as System/Data Owners
    participant A4 as Disclosure Reviewer

    A1->>A2: Trigger — submit a valid subject access request
    A2->>A2: 1. Log receipt, confirm identity assurance, request scope and statutory deadline
    A2->>A3: 2. Locate personal data across SRS, integrations, cases, documents and logs
    A3->>A4: 3. Collect reproducible search evidence without altering source records
    A4->>A2: 4. Review third-party data, exemptions, privilege and security
    A2->>A2: 5. Produce an accessible, secure disclosure with required supplementary information
    A2->>A1: 6. Record delivery, decisions, correspondence and closure
    alt Valid and authorised
        A2-->>A1: Record and communicate outcome
    else Incomplete or exception
        A2->>A2: Retain case with owner and reason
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
| [SRC-071](../source-register.md) | External process, regulatory or sector evidence |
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
