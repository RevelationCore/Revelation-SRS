# BP-02-009 — Withdraw from studies

> Status: Draft
> Domain: 02 — Registration and student status
> Owner: TBC
> Version: 0.2
> Last reviewed: 2026-07-26
> Review by: 2027-01-26

[Previous: BP-02-008](bp-02-008-return-from-interruption.md) · [Domain index](README.md) · [Next: BP-02-010](bp-02-010-complete-annual-re-registration.md) · [Library home](../README.md)

## Applicability

| Dimension | Applies |
|---|---|
| Common | UK |
| Nations | England; Scotland; Wales; Northern Ireland |
| Provider types | All |
| Levels and modes | UG; PGT; PGR; all modes |
| Exclusions | Award completion and provider-to-provider transfer intake |

## Traceability

| Type | References |
|---|---|
| Revelation workflows | W007 partial |
| Reference-model flows | F-SIS-CRM-01, F-LIB-SIS-01, F-SIS-LIB-01, F-SIS-FIN-01, F-FIN-SIS-01, F-SIS-VLE-01, F-SIS-IAM-01, F-SIS-EDRMS-01, F-SIS-CRIS-01, F-SIS-SLC-01, F-SIS-UKVI-01 |
| Functional requirements | ENR-002–ENR-003, ENR-006; regulatory and audit requirements |
| Data entities | `enrolment`, `fee_liability`, `student_obligation`, `slc_notification`, `ukvi_compliance_case`, `student_document` |
| Domain events | `srs.student.status-changed` |
| Integration contracts | Finance, CRM, Library, VLE, IAM, SLC, UKVI and EDRMS contracts |

## Purpose and outcome

Withdrawal permanently ends a student's enrolment, whether the student chooses to leave or the institution ends it for them — after repeated academic failure or non-payment, for example. This process fixes exactly when the withdrawal takes effect and works through every consequence that follows from it — fee liability, funding, visa status, system access — while protecting whatever the student has already achieved: someone who withdraws partway through a programme may still be entitled to an interim award (a Certificate or Diploma below the full degree, for instance) or at minimum a transcript of the credit they've earned, and this process checks whether that applies rather than letting a withdrawal silently erase it.

## Scope

**Starts when:** The student gives clear notice or an authorised institutional process supplies a withdrawal outcome.

**Ends when:** Withdrawal is recorded/notified and closure work passes to BP-02-012.

**In scope:** Voluntary, non-registration, non-engagement and institution-required outcomes after due process.

**Out of scope:** The underlying disciplinary/fitness/appeal process and graduation.

## Actors and responsibilities

| Actor/system | Responsibility |
|---|---|
| Enrolled Student | Gives informed notice where voluntary |
| Academic, Finance and Compliance Reviewers | Provide advice and confirm academic, finance and sponsor context |
| Registry Administrator | Verifies authority/effective date and records outcome |
| SRS | Versions status and coordinates downstream closure |
| Downstream Systems | Apply authorised finance, sponsor, award and entitlement changes |

**Accountable owner:** Registry owner (TBC)

**System of record:** SRS for withdrawal; Finance/regulatory systems for their resulting decisions.

## Preconditions

1. Identity and authority of the requester/decision are verified.
2. Advice, alternatives and consequences are available.
3. The effective date can be supported by notice, engagement and policy evidence.

## Trigger

Voluntary notice or authorised institutional outcome.

## Main flow

1. **Student or authorised decision-maker** submits withdrawal outcome and proposed effective date.
2. **Registry Administrator** confirms informed intent/authority and explains alternatives, academic record, fees, funding, visa and service consequences.
3. **Registry Administrator** establishes the effective date from applicable policy and evidence; retrospective dates require explicit authority.
4. **Academic Approver** identifies completed credit, pending assessments and exit-award/ transcript treatment.
5. **Finance Administrator** recalculates liability and **UKVI Compliance Officer** determines sponsor action where applicable.
6. **Registry Administrator** authorises withdrawal.
7. **SRS** creates a `withdrawn` enrolment version with reason category, authority and effective date, preserving prior academic facts.
8. **SRS** notifies the student and publishes applicable SLC, UKVI, Finance, IAM, Library, VLE and CRM changes.
9. **SRS** records acknowledgements and starts BP-02-012.

## Alternative flows

### A1 — Institution-required withdrawal

- **A1.1** Reference the completed authorised process and review/appeal rights.
- **A1.2** Do not expose or duplicate unnecessary case evidence in the enrolment record.

### A2 — Student chooses interruption

- **A2.1** If viable and requested, stop withdrawal and continue under BP-02-007.

### A4 — Exit award possible

- **A4.1** Route achieved credit through the applicable board/award process before issuing documents.

## Exception flows

### E1 — Ambiguous intent or third-party request

- **E1.1** Do not withdraw; verify direct authority or a valid representative basis.

### E3 — Effective date disputed

- **E3.1** Retain proposed dates/evidence and route for authorised decision/review.

### E8 — Regulatory exchange rejected

- **E8.1** Retain provider outcome, repair/replay the message and reconcile the external record.

## Postconditions

### Successful

- Withdrawal is effective-dated, auditable and communicated.
- Prior results/credits remain intact.
- Closure, exit-award and downstream tasks are owned.

### Unsuccessful or incomplete

- Existing status remains until authority and intent/date are resolved.

## Business rules and controls

| ID | Classification | Rule/control | Applicability | Source |
|---|---|---|---|---|
| BR-1 | SECTOR | Providers advise on alternatives and academic/financial consequences | UK | SRC-020–SRC-025 |
| BR-2 | INSTITUTIONAL | Effective-date and fee rules vary and must be published | UK | SRC-020, SRC-023–SRC-025 |
| BR-3 | MANDATED/contractual | Applicable SLC and sponsor changes must be reported | Applicable students | SRC-001–SRC-003 |
| BR-4 | PROPOSED | A status-ending decision requires explicit authority and reason; no destructive overwrite | Revelation | SRC-018 |
| BR-5 | IMPLEMENTED | The decision notice (step 8) gives the outcome, a reason written for the student (required on refusal, on a case the institution started and on changed dates), the dates, any conditions, the funding, visa, fees and account consequences, the review route with an "ask by" date when the institution has set one, and the ombudsman as the last step. It never holds the staff reason, advice, names or evidence. The email only says a decision has been made (SME-72, BL-223) | Revelation | [SME-72](../../decisions/sme-delegate-decisions-2026-12-11.md#sme-72-decision-notices-to-students-and-the-review-route-they-name) |

## National and institutional variations

### England

Provider withdrawal and fee policies govern dates; Student Finance England reporting is separate.

### Scotland

Withdrawal is distinct from authorised interruption; PGR and sponsor processes may differ.

### Wales

Welsh examples state that notice/effective dates, partner reporting and exit awards require explicit treatment.

### Northern Ireland

Temporary and permanent withdrawal are distinct; provider contact/due-process rules govern presumed withdrawal.

### Institutional policy points

Notice method, cooling-off/advice, retrospective date, fee liability, exit award, appeal and access end dates.

## Data impact

| Data concept | Action | System of record | Effective/provenance requirement | Sensitivity |
|---|---|---|---|---|
| Enrolment | Version withdrawn | SRS | Effective/recorded date, authority, category | Sensitive |
| Academic history | Preserve/read | SRS | No deletion/rewrite | Sensitive |
| Fee/funding/sponsor | Update/report | Owning systems | Message evidence and acknowledgement | Regulatory |

## Integration impact

| From | To | Information/purpose | Contract/pattern | Failure and reconciliation |
|---|---|---|---|---|
| SRS | Finance/SLC/UKVI | Status/effective date | Existing contracts | Validate/replay |
| SRS | IAM/Library/VLE/CRM | End/change entitlement | Existing contracts | Snapshot reconcile |
| SRS | EDRMS | Archive final documents | Existing contract | Retry/confirmation |

## Sequence diagram

```mermaid
sequenceDiagram
    actor Student as Enrolled Student
    actor Registry as Registry Administrator
    participant SRS
    participant Reviewers as Academic, Finance and Compliance Reviewers
    participant External as Downstream Systems
    Student->>Registry: 1. Give withdrawal notice
    Registry-->>Student: 2. Explain alternatives and consequences
    Registry->>Reviewers: 3–5. Confirm date and consequences
    Reviewers-->>Registry: Return decisions
    Registry->>SRS: 6–7. Authorise and record withdrawal
    SRS-->>Student: 8. Confirm outcome
    SRS->>External: 8–9. Publish, reconcile and start closure
```

## Open questions and decisions

| ID | Question/decision | Owner | Status |
|---|---|---|---|
| OQ-1 | Separate voluntary/institutional withdrawal workflows and reason visibility? | Registry/product/DPO | **Resolved** (2026-11-29, AI delegate decision; ratifiable by the DPO) — one `withdrawal` case type with `initiated_by_code`; the reason category is visible to registry, the decider and the assessors on the case, notes to registry, the decider and the academic assessor, finance sees status, dates and last attendance, personal tutors only their own tutees' status and dates, and reads are audited (SME-31, BL-221); see [delegate review of BP-02-006 to 009](../delegate-reviews/review-bp-02-006-009.md) (Q4) and [SME delegate decisions, 2026-11-28](../../decisions/sme-delegate-decisions-2026-11-28.md) (SME-31) |

## Sources

| Source | Supported content |
|---|---|
| [SRC-020–SRC-025](../source-register.md) | Four-nation withdrawal rules/patterns |
| [SRC-001–SRC-003, SRC-015–SRC-019](../source-register.md) | Regulatory/Revelation baseline |

## Related processes

[BP-02-007](bp-02-007-interrupt-or-suspend-studies.md); [BP-02-011](bp-02-011-resolve-failure-to-register.md); [BP-02-012](bp-02-012-close-leaver-record.md); BP-06-003.

## Review record

| Review | Reviewer | Date | Outcome |
|---|---|---|---|
| Research/documentation | Codex implementation role | 2026-07-26 | Drafted |
| Required reviews | TBC | — | Pending |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-07-26 | Codex | Initial draft |
| 0.2 | 2026-12-12 | Claude | BR-5 added: what the student's decision notice contains (SME-72, BL-223). |
