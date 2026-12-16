# BP-01-006 — Place an applicant through Clearing

> Status: Draft
> Domain: 01 — Recruitment and admissions
> Owner: Head of Admissions (product default, [SME-81](../../decisions/sme-delegate-decisions-2026-12-16.md#sme-81-process-owners-boundaries-and-requirement-mapping-for-44-process-pages); the institution names the holder, adoption checklist A-108)
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-01-005](../01-recruitment-and-admissions/bp-01-005-create-and-assign-a-cas.md) · [Domain index](README.md) · [Next: BP-01-007](../01-recruitment-and-admissions/bp-01-007-convert-an-accepted-applicant-to-a-prospective-student-record.md) · [Library home](../README.md)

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
| Revelation workflows | W001 partial |
| Reference-model flows | See integration contract catalogue; confirm detailed F-number mapping during architecture review |
| Functional requirements | See functional requirements; detailed mapping remains an SME/architecture review action |
| Data entities | Clearing contact, permission, choice and confirmed place; supporting identity, evidence, decision and integration-exchange records |
| Domain events | Proposed: `srs.place.an.applicant.through.clearing.completed` |
| Integration contracts | SRS ↔ UCAS; SRS ↔ curriculum/capacity |

## Purpose and outcome

Placing an applicant through Clearing turns a live conversation about a vacancy into a confirmed place, without ever treating a verbal indication as a commitment on either side. Capacity and entry requirements are checked before any provisional permission is given, and only the applicant's formal UCAS Clearing choice — not the phone call — creates the binding change of course, so the institution never confirms more places than it has vacancies for.

## Scope

**Starts when:** An eligible applicant seeks a place on a course with a declared vacancy.

**Ends when:** The authorised outcome is recorded, communicated and reconciled, or the case is closed with an owned reason.

**In scope:** Intake, validation, evidence, decision, effective dating, communication and downstream reconciliation.

**Out of scope:** Upstream policy creation and later lifecycle processes referenced under Related processes.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Prospective Student | Initiates or owns the principal business action |
| Clearing Adviser | Provides evidence, decision, system processing or governed support |
| Admissions Officer | Provides evidence, decision, system processing or governed support |
| UCAS | Provides evidence, decision, system processing or governed support |

**Accountable owner:** Head of Admissions (product default, SME-81; the institution names the holder, A-108)

**System of record:** SRS for the student-record outcome; specialist systems retain their governed source evidence.

## Preconditions

1. Canonical person, programme/period and source identifiers are available where applicable.
2. The current policy/rule version and decision authority are configured.
3. Required interfaces use stable identifiers, provenance and reconciliation controls.

## Trigger

An eligible applicant seeks a place on a course with a declared vacancy.

## Main flow

1. **Clearing Adviser** confirm the applicant's current Clearing eligibility and retrieve the authoritative application.
2. **Clearing Adviser** check live course/intake capacity and essential entry requirements.
3. **Admissions Officer** record the discussion and time-limited provisional permission.
4. **UCAS** issue the applicant instruction to add the Clearing choice.
5. **Clearing Adviser** receive and match the formal UCAS choice.
6. **Admissions Officer** make and return the confirmation decision, then reconcile the place and vacancy.

## Alternative flows

### A1 — Variant

- **A1.1** Direct-to-Clearing applicants complete and submit a UCAS application before adding the choice.

### A2 — Variant

- **A2.1** A changed-course proposition records explicit consent.

## Exception flows

### E1 — Control exception

- **E1.1** A verbal indication is not a confirmed place.

### E2 — Control exception

- **E2.1** Expired permission, missing choice or exhausted capacity returns to review without oversubscription.

## Postconditions

### Successful

- The Clearing contact, permission, choice and confirmed place is authoritative, effective-dated and linked to its evidence and decision authority.
- Each required consumer has acknowledged the correct version or has an owned reconciliation item.

### Unsuccessful or incomplete

- No unapproved outcome is represented as final; the case retains reason, owner and next action.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Apply the current authoritative requirement and provider regulation for the person, level, mode and nation | UK/configured | SRC-051–SRC-052 |
| BR-2 | INSTITUTION | Decision roles, deadlines, evidence and permitted discretion are policy-versioned | Provider | Provider regulations |
| BR-3 | REVELATION | No durable provisional-permission/capacity reservation and UCAS reconciliation workflow exists. | Revelation | SRC-015–SRC-019 |
| BR-4 | PROPOSED | Proposed, approved, rejected and superseded states remain distinguishable | Revelation target | Process control |
| BR-5 | PROPOSED | Corrections append provenance and trigger impact/reconciliation; they do not silently overwrite | Revelation target | Data governance |

## National and institutional variations

### England

UCAS cycle rules and provider admissions policy apply; qualification and safeguarding routes may differ by applicant.

### Scotland

Qualifications Scotland result dates, Scottish qualifications and typically four-year degree entry patterns must be configurable.

### Wales

Welsh-language service and communication preferences, Welsh qualifications and provider policy must be preserved.

### Northern Ireland

Northern Ireland qualifications, cross-border applicants and provider admissions policy must be supported.

### Institutional policy points

Terminology, authority, deadlines, evidence, thresholds, communication, appeals/reviews, partner responsibility and target-system ownership.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| Clearing contact, permission, choice and confirmed place | Create/version | SRS or governed specialist source | Policy, actor, evidence, decision and effective/transaction times | Personal; may be sensitive |
| Workflow/case evidence | Append | Owning service | Immutable source and restricted access | Personal/confidential |
| Integration exchange | Append/update | SRS integration ledger | Contract version, correlation, attempts and acknowledgement | Personal |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS ↔ UCAS | Connected system | application, choice and decision | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |
| SRS ↔ curriculum/capacity | Connected system | vacancy | Versioned/idempotent contract | Retry, quarantine, acknowledge and reconcile |

## Sequence diagram

```mermaid
sequenceDiagram
    actor A1 as Prospective Student
    participant A2 as Clearing Adviser
    participant A3 as Admissions Officer
    participant A4 as UCAS
    A1->>A2: 1. confirms the applicant's current Clearing eligibility and retrieves the authoritative application
    A2->>A3: 2. checks live course/intake capacity and essential entry requirements
    A3->>A1: 3. records the discussion and time-limited provisional permission
    A4->>A1: 4. issues the applicant instruction to add the Clearing choice
    A2->>A3: 5. receives and matches the formal UCAS choice
    A3->>A1: 6. makes and returns the confirmation decision, then reconciles the place and vacancy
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
| [SRC-051–SRC-052](../source-register.md) | External process, regulatory or sector evidence |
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
