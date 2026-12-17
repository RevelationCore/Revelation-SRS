# BP-05-011 — Correct a ratified academic outcome

> Status: Draft
> Domain: 05 — Assessment and results
> Owner: Academic Registrar (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-05-010](../05-assessment-and-results/bp-05-010-submit-and-examine-a-pgr-thesis.md) · [Domain index](README.md) · [Next: BP-06-001](../06-progression-awards-and-graduation/bp-06-001-determine-progression.md) · [Library home](../README.md)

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
| Revelation workflows | W006 |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | authorised academic amendment and republication history; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.correct.a.ratified.academic.outcome.completed` |
| Integration contracts | SRS → portal/documents/HESA |

## Purpose and outcome

Correcting a ratified academic outcome gives the institution a controlled route to fix a genuine error in a result that has already been ratified, without ever allowing an unrecorded, informal edit to a decision students and downstream systems have already relied on. The type of issue — clerical, calculation, procedural or a genuine academic-judgement change — determines what authority is needed, and any correction is applied only by authority at least equivalent to the original decision. The superseded outcome is preserved alongside the new version, and every affected consumer — transcripts, downstream reports, the student themselves — is reissued and reconciled rather than left holding a stale value.

## Scope

**Starts when:** A material error in a ratified outcome is evidenced.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Registry Officer | Initiates or owns the principal business action |
| Authorised Academic Decision Maker | Provides evidence, decision, system processing or governed support |
| Assessment Officer | Provides evidence, decision, system processing or governed support |
| Enrolled Student | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Academic Registrar (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

A material error in a ratified outcome is evidenced.

## Main flow

1. **Registry Officer** open an amendment case linked to the exact ratified version.
2. **Authorised Academic Decision Maker** classify clerical, calculation, procedural or academic-judgement issue.
3. **Assessment Officer** collect evidence and identify all downstream consequences.
4. **Authorised Academic Decision Maker** obtain authority at least equivalent to the original decision.
5. **Authorised Academic Decision Maker** append the corrected version and preserve the superseded outcome. An amended mark or module result keeps the rule versions it was calculated under (D-35, BL-272).
6. **Assessment Officer** reissue documents/events and reconcile every affected consumer.

## Alternative flows

### A1 — Variant

- **A1.1** Pure clerical corrections may use delegated authority.

### A2 — Variant

- **A2.1** Appeal outcomes reference their separate case and authority.

## Exception flows

### E1 — Control exception

- **E1.1** An attempt to change academic judgement without due process is rejected.

### E2 — Control exception

- **E2.1** Partial downstream failure creates owned reconciliation items.

## Postconditions

### Successful

- The authorised academic amendment and republication history is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-059, SRC-061 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | W006 requires bitemporal amendment, authority and downstream correction orchestration. | Revelation | SRC-015–SRC-019 |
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
| authorised academic amendment and republication history | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS | portal/documents/HESA | corrected outcome | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Registry Officer
    participant A2 as Authorised Academic Decision Maker
    participant A3 as Assessment Officer
    participant A4 as Enrolled Student
    A1->>A2: 1. opens an amendment case linked to the exact ratified version
    A2->>A3: 2. classifies clerical, calculation, procedural or academic-judgement issue
    A3->>A2: 3. collects evidence and identifies all downstream consequences
    A2->>A2: 4. obtains authority at least equivalent to the original decision
    A2->>A3: 5. appends the corrected version and preserves the superseded outcome
    A3->>A4: 6. reissues documents/events and reconciles every affected consumer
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
| [SRC-059, SRC-061](../source-register.md) | External process, regulatory or sector evidence |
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
