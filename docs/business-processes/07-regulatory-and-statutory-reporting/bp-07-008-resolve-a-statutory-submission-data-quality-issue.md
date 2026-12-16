# BP-07-008 — Resolve a statutory submission data-quality issue

> Status: Draft
> Domain: 07 — Regulatory and statutory reporting
> Owner: Head of Planning (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-07-007](../07-regulatory-and-statutory-reporting/bp-07-007-produce-department-for-the-economy-returns.md) · [Domain index](README.md) · [Next: BP-08-001](../08-record-governance-and-lifecycle/bp-08-001-resolve-a-duplicate-or-uncertain-identity.md) · [Library home](../README.md)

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
| Revelation workflows | W008 partial |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | quality issue, source correction or submission amendment; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.resolve.a.statutory.submission.data.quality.issue.completed` |
| Integration contracts | Regulator ↔ SRS/data platform |

## Purpose and outcome

Resolving a statutory submission data-quality issue gives the institution a controlled way to trace a queried or suspect figure back to its authoritative source, work out whether the problem is a source error, a transformation error, a timing difference or a legitimate exception, and correct it at the right layer rather than patching the symptom in the submitted return. Only the institution itself — never the regulator or funder — makes the correction, at the layer the classification shows it belongs. Affected outputs are regenerated and checked for consequences across every other return they feed, and the before/after evidence is retained alongside the regulator's or funder's acceptance of the resubmission.

## Scope

**Starts when:** Validation, regulator query or reconciliation identifies a possible error.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Statutory Data Officer | Initiates or owns the principal business action |
| Source Data Owner | Provides evidence, decision, system processing or governed support |
| Registry | Provides evidence, decision, system processing or governed support |
| Regulator/Funder | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Head of Planning (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

Validation, regulator query or reconciliation identifies a possible error.

## Main flow

1. **Statutory Data Officer** record the issue against submission, fields, population and rule version.
2. **Source Data Owner** trace the value to authoritative source and transformation.
3. **Registry** classify source error, transformation error, timing difference or valid exception.
4. **Statutory Data Officer** authorise and make the correction at the proper layer.
5. **Source Data Owner** regenerate affected outputs and assess cross-return consequences.
6. **Statutory Data Officer** resubmit/respond and retain before/after evidence and acceptance.

## Alternative flows

### A1 — Variant

- **A1.1** A valid exception is explained without corrupting source facts.

### A2 — Variant

- **A2.1** A post-sign-off amendment follows regulator-specific approval.

## Exception flows

### E1 — Control exception

- **E1.1** Never patch only the extract when the authoritative source is wrong.

### E2 — Control exception

- **E2.1** A correction affecting students triggers downstream notification review.

## Postconditions

### Successful

- The quality issue, source correction or submission amendment is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-064, SRC-066–SRC-069 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | W008 needs issue lineage and controlled source-versus-transform correction. | Revelation | SRC-015–SRC-019 |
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
| quality issue, source correction or submission amendment | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| Regulator ↔ SRS/data platform | Connected system | quality query/resubmission | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Statutory Data Officer
    participant A2 as Source Data Owner
    participant A3 as Registry
    participant A4 as Regulator/Funder
    A1->>A2: 1. records the issue against submission, fields, population and rule version
    A2->>A3: 2. traces the value to authoritative source and transformation
    A3->>A1: 3. classifies source error, transformation error, timing difference or valid exception
    A1->>A2: 4. authorises and makes the correction at the proper layer
    A2->>A1: 5. regenerates affected outputs and assesses cross-return consequences
    A1->>A4: 6. resubmits/responds and retains before/after evidence and acceptance
    alt Valid and authorised
        A1->>A4: Record and communicate outcome
    else Incomplete or exception
        A1->>A4: Retain case with owner and reason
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
| [SRC-064, SRC-066–SRC-069](../source-register.md) | External process, regulatory or sector evidence |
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
