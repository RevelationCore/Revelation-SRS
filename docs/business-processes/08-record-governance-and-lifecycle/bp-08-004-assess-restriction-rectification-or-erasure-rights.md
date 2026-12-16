# BP-08-004 — Assess restriction, rectification or erasure rights

> Status: Draft
> Domain: 08 — Record governance and lifecycle
> Owner: Data Protection Officer (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.2
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-08-003](../08-record-governance-and-lifecycle/bp-08-003-fulfil-a-data-subject-access-request.md) · [Domain index](README.md) · [Next: BP-08-005](../08-record-governance-and-lifecycle/bp-08-005-retain-archive-and-dispose-of-student-records.md) · [Library home](../README.md)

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
| Data entities | individual-rights decision and propagated action; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.assess.restriction.rectification.or.erasure.rights.completed` |
| Integration contracts | SRS → connected processors/recipients |

## Purpose and outcome

Assessing restriction, rectification or erasure rights turns a data subject's request under UK GDPR Article 16 (rectification — correcting inaccurate data), Article 17 (erasure — deleting data, sometimes called the "right to be forgotten") or Article 18 (restriction — freezing further use of data without deleting it) into a reasoned decision — approved, partly approved or refused — reached by consulting every data owner whose system holds the data in question, not just the one the request happened to arrive through. Each right is assessed on its own lawful basis and retention position rather than treated as a single all-or-nothing action, and any correction, restriction marker or erasure is applied at the authoritative source before being propagated to every system that received a copy. Minimal compliance evidence is retained so the institution can demonstrate what it did and why, without retaining more of the disputed data than necessary.

## Scope

**Starts when:** A person requests rectification, restriction or erasure.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Data Subject | Initiates or owns the principal business action |
| Data Protection Officer | Provides evidence, decision, system processing or governed support |
| Data Owner | Provides evidence, decision, system processing or governed support |
| Integration Administrator | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Data Protection Officer (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

A person requests rectification, restriction or erasure.

## Main flow

1. **Data Subject** submit the request, identifying the data/processing believed to be in scope.
2. **Data Protection Officer** identify lawful bases, statutory/contractual retention and exceptions.
3. **Data Protection Officer** consult data owners and assess each requested right separately.
4. **Data Protection Officer** record reasoned approve, partly approve or refuse decision.
5. **Data Owner** apply correction, restriction marker or governed erasure at authoritative sources.
6. **Integration Administrator** propagate to recipients and retain minimal compliance evidence.

## Alternative flows

### A1 — Variant

- **A1.1** A restriction may limit use while accuracy or objection is assessed.

### A2 — Variant

- **A2.1** Backup and immutable-log handling follows documented beyond-use/retention controls.

## Exception flows

### E1 — Control exception

- **E1.1** Do not erase academic/statutory evidence where a lawful retention basis applies.

### E2 — Control exception

- **E2.1** Partial propagation creates tracked reconciliation work.

## Postconditions

### Successful

- The individual-rights decision and propagated action is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-070–SRC-072 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | A processing-paused restriction stops every outbound flow about the person by default; the DPO releases one flow at a time on an Art. 18(2) ground, including a disclosure an enactment requires. Delivery items, adjustment instructions and per-person regulator and partner lines (UKVI, CAS, SLC, UCAS, CRIS, exams) are stored and held, with a statutory case deadline for the DPO (restriction-statutory-release) where a regulator is waiting. Whole-population returns (HESA, regulatory collections) keep the person's record unchanged but are not submitted until they are released. Rosters leave the person out, and aggregates suppress small cells (v0.2, ADR-040) | Revelation | ADR-040; BL-285, BL-599–BL-603, BL-607 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |
| BR-6 | REVELATION | Every recipient sent the person's data is told when a restriction is applied, and again when it is lifted (Art. 19), by a notice on the flow the data went by; the DPO may close a notice as an accepted exception with a coded reason. The recipients are listed for the person's own Art. 19 request (v0.2) | Revelation | ADR-040 decision 3; BL-602 |
| BR-7 | REVELATION | An outcome a rule, calculation or timer would set passes one gate: no-automated-decision refers it to a person with authority, and processing-paused holds it until it becomes a review on lift or release. It is never applied by itself. The gate covers module selection auto-confirmation, late penalties, an SLC confirmation arranging financial registration and the attendance module's at-risk engagement outcome; processing-paused also holds the module result, progression, classification and board-pack calculations, and a board ratifies nothing of a held candidate. SME-43 deemed acceptance is gated when it is built (BL-241) (v0.2) | Revelation | ADR-040 decision 4; BL-603, BL-615, BL-625 |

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
| individual-rights decision and propagated action | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS | connected processors/recipients | rights action | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |
| SRS | every recipient sent the person's data | Art. 19 restriction notice (applied, lifted) | Delivery item `processing-restriction-notice` on the flow the data went by; manual task for notice-only flows | Acknowledged by the recipient or the data protection team; overdue after the flow's alert hours; or closed as an accepted exception |
| SRS | SRS modules (wellbeing, attendance) | the person's restrictions | Event `srs.privacy.restriction-changed` through the event outbox | Projection applied in each person's sequence order |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Data Subject
    participant A2 as Data Protection Officer
    participant A3 as Data Owner
    participant A4 as Integration Administrator
    A1->>A2: 1. submits the request, identifying the data/processing believed to be in scope
    A2->>A2: 2. identifies lawful bases, statutory/contractual retention and exceptions
    A2->>A3: 3. consults data owners and assesses each requested right separately
    A2->>A3: 4. records reasoned approve, partly approve or refuse decision
    A3->>A4: 5. applies correction, restriction marker or governed erasure at authoritative sources
    A4->>A1: 6. propagates to recipients and retains minimal compliance evidence
    alt Valid and authorised
        A4->>A1: Record and communicate outcome
    else Incomplete or exception
        A4->>A1: Retain case with owner and reason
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
| [SRC-070–SRC-072](../source-register.md) | External process, regulatory or sector evidence |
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
| 0.2 | 2026-11-30 | Claude (BL-606) | BR-3 describes restriction enforcement as built (ADR-040); BR-6 Art. 19 notices; BR-7 the automated-outcome gate; integration rows for notices and the restriction event |
