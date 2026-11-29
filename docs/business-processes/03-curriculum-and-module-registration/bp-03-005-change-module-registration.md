# BP-03-005 — Change a module registration

> Status: Draft
> Domain: 03 — Curriculum and module registration
> Owner: TBC
> Version: 0.1
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-03-004](bp-03-004-validate-and-approve-module-selection.md) · [Domain index](README.md) · [Next: BP-03-006](bp-03-006-provision-confirmed-registrations.md) · [Library home](../README.md)

## Applicability

| Dimension | Applies |
|---|---|
| Common | UK |
| Nations | England; Scotland; Wales; Northern Ireland |
| Provider types | All modular provision |
| Levels and modes | UG; PGT; part-time and flexible provision particularly affected |
| Exclusions | Correction of erroneous historic registration after assessment/award lock |

## Traceability

| Type | References |
|---|---|
| Revelation workflows | Gap — no durable add/drop approval workflow |
| Reference-model flows | F-SIS-TTB-01, F-SIS-FIN-01, F-EWP-SIS-01, F-SIS-AM-01, F-SIS-VLE-01 |
| Functional requirements | REG-001–REG-007; ENR-003 |
| Data entities | `module_registration`, `module_offering`, `fee_liability`, assessment/exam entities where already created |
| Domain events | Module registered/registration withdrawn events |
| Integration contracts | Portal, Finance, Timetabling, Attendance and VLE contracts |

## Purpose and outcome

After a student's module registration is confirmed, they sometimes need to add a module, drop one, swap one for another, or correct a mistake in what was registered. This process applies whatever time-window, academic, fee, funding and assessment consequences follow from that kind of change — a late add might need special permission, a drop might affect fee liability or funding eligibility — and keeps a complete, dated history of every registration state the student has actually held, rather than overwriting the record of what they were registered for before the change.

## Scope

**Starts when:** Student/staff requests a change or an error/cancellation requires one.

**Ends when:** Change is rejected or all affected registration and downstream states are reconciled.

**In scope:** Add/drop/substitute, offering cancellation, semester correction and approved late change.

**Out of scope:** Post-ratification correction and programme transfer.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Enrolled Student | Requests change and acknowledges consequences |
| Rules Engine | Evaluates academic, capacity and timing constraints |
| Academic and Finance Approvers | Authorise academic, capacity and financial effects |
| Registry Administrator | Confirms effective date and late/error correction |
| SRS | Validates, versions and coordinates downstream deltas |
| VLE, Timetable and Attendance | Apply the authorised registration change |

**Accountable owner:** Registry/programme owner (TBC)

**System of record:** SRS for module registration; Finance for liability.

## Preconditions

1. Current confirmed registration set exists.
2. Change window/late authority and target offering are known.
3. Existing attendance, assessment, marks and downstream access can be assessed.

## Trigger

Change request, module cancellation or identified registration error.

## Main flow

1. **Student/authorised actor** specifies add, drop or substitution, requested effective date and reason.
2. **SRS** identifies window status and current academic, attendance, assessment, fee and downstream state.
3. **SRS/Rules Engine** validates the resulting complete module set, not only the requested module.
4. If required, **Academic Approver** and **Finance Administrator** assess exception, capacity and financial consequences.
5. **Registry Administrator** approves/rejects and determines effective date/authority.
6. **SRS** versions withdrawn and new registrations atomically, preserving original registration dates and correction provenance.
7. **SRS** publishes add/drop events and recalculates roster, access, timetable, assessment/exam and fee consequences.
8. **Target Systems** acknowledge; SRS reconciles failures and informs the student of the final set.

## Alternative flows

### A1 — Provider cancels/replaces module

- **A1.1** Offer valid alternatives, preserve provider-caused reason and avoid unfair student consequences.

### A4 — Late drop only

- **A4.1** Apply provider rules on credit load, mode classification, fees and assessment record; do not permit an add merely because a drop is allowed.

### A6 — Administrative correction

- **A6.1** Use claimed effective date only with evidence/authority and retain transaction-time history.

## Exception flows

### E3 — Marks/submissions already exist

- **E3.1** Stop automatic change and route to assessment/records governance; never orphan evidence.

### E8 — Partial downstream update

- **E8.1** Keep per-target add/drop state and reconcile from the authoritative final registration set.

## Postconditions

### Successful

- The effective module set remains rule-valid and all consequences are traceable.

### Unsuccessful or incomplete

- Existing set remains authoritative; request/decision and pending target failures remain visible.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Module changes are deadline-controlled and require the formal record to be correct | UK | SRC-043–SRC-046 |
| BR-2 | INSTITUTIONAL | Late add/drop, approval, refund and mode consequences vary | UK | SRC-043–SRC-046 |
| BR-3 | REVELATION | Current service versions `registered` to `withdrawn` and emits an event | Revelation | Registration service |
| BR-4 | PROPOSED | Substitution must be atomic and assess assessment/fee/downstream consequences | Revelation target | Process analysis |

## National and institutional variations

### England

Providers commonly use early-semester change windows and school approval.

### Scotland

Course changes may be adviser-led and use Scottish “course enrolment” terminology.

### Wales

Programme approval and CQFW credit/load rules govern resulting validity.

### Northern Ireland

Ulster illustrates two-week windows and distinct after-deadline add/drop and fee/mode consequences.

### Institutional policy points

Window, late authority, effective date, fee/refund, assessment handling, substitution and cancellation remedy.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| Module registration | Version/add | SRS | Requested/effective/recorded dates, authority | Personal |
| Existing assessment | Read/reference | SRS/VLE | Prevent orphaning | Sensitive |
| Fee liability | Update | Finance | Change reference/date | Financial |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| Portal | SRS | Change request | `portal-self-service-update.v1` | Durable decision task |
| SRS | VLE/Timetable/Attendance/Finance | Registration delta/final state | Existing contracts | Event retry plus snapshot reconciliation |

## Sequence diagram

```mermaid
sequenceDiagram
    actor Student as Enrolled Student
    participant SRS
    participant Rules as Rules Engine
    actor Approver as Academic and Finance Approvers
    participant Targets as VLE, Timetable and Attendance
    Student->>SRS: 1. Request add/drop/substitution
    SRS->>Rules: 2–3. Validate window and resulting set
    alt Approval required
        SRS->>Approver: 4. Request decision
        Approver-->>SRS: 5. Approve/reject and date
    end
    SRS->>SRS: 6. Version registrations atomically
    SRS->>Targets: 7. Publish final changes
    Targets-->>SRS: 8. Acknowledge/reconcile
    SRS-->>Student: Confirm final set
```

## Open questions and decisions

| ID | Question/decision | Owner | Status |
|---|---|---|---|
| OQ-1 | Add reason/authority/request date to module-registration history? | Data architect | **Resolved** (2026-11-29, AI delegate architecture decision; ratifiable by the data architect) — yes, build (BL-260): every `module_registration` version records a reason code, an authority code, a decision reference, when it was requested and who recorded it, and the effective date is the version's valid-from date, not a separate column; see [ADR-037](../../decisions/ADR-037-effective-dated-changes-as-valid-time-split-versions.md) |
| OQ-2 | Implement atomic substitution and assessment-impact guard? | Product owner | **Resolved** (2026-11-29, AI delegate decision; ratifiable by the Academic Registrar) — yes, build (BL-261): a withdrawal with marks, submissions or entries is refused (409) and routed to a case a second person decides, marks are never deleted, and whether they count is the institution's rule (SME-17, A-28); see [delegate review of BP-03](../delegate-reviews/review-bp-03-001-007.md) and [SME delegate decisions, 2026-11-28](../../decisions/sme-delegate-decisions-2026-11-28.md) (SME-17) |

## Sources

| Source | Supported content |
|---|---|
| [SRC-043–SRC-046](../source-register.md) | Four-nation change patterns |
| [SRC-015–SRC-019](../source-register.md) | Revelation baseline |

## Related processes

[BP-03-004](bp-03-004-validate-and-approve-module-selection.md); [BP-03-006](bp-03-006-provision-confirmed-registrations.md); BP-05-001; BP-08-002.

## Review record

| Review | Reviewer | Date | Outcome |
|---|---|---|---|
| Research/documentation | Codex implementation role | 2026-07-26 | Drafted |
| Required reviews | TBC | — | Pending |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-07-26 | Codex | Initial draft |
