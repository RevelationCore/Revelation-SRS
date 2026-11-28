# Delegate review: the evidence boundary on 43 process pages (BL-158)

> Date: 2026-11-28
> Backlog item: BL-158
> Items reviewed: the open question owned by "Data protection/data owner" on 43 pages in areas 01 and 04 to 08 (OQ-3: "Which evidence stays in a specialist system and what minimum outcome enters the SRS?"). [BP-04-004](../04-learning-engagement-and-support/bp-04-004-manage-a-reasonable-adjustment-case.md) answered it on 2026-08-15 and is excluded. Areas 02 and 03 do not carry the question. All pages are at v0.1 or v0.2 and unchanged since the pre-review.
> Pre-review verified: [pre-review-evidence-boundary.md](../pre-reviews/pre-review-evidence-boundary.md) (2026-11-21)
> Roles taken (from the [SME review register](../sme-review-register.md)): **Data protection and records reviewer**, acting as Data Protection Officer, records manager and data owner
> Nomination: Reviewed by the AI nominated reviewer (Data protection and records; data owner) under the product owner's nomination, 2026-11-28. This is an AI delegate review. No named person has reviewed, approved or signed off anything in this record.
> Code read: branch `phase-1-security-isolation` at 90956d9, 2026-11-28
> Companion record: [BP-08-001 to BP-08-006 review](review-bp-08-001-006.md) (BL-122)

## Sources consulted

| Source | Version or date | Used for |
|---|---|---|
| The 43 process pages | As above | The question under review |
| [ADR-017](../../decisions/ADR-017-minimum-necessary-outcomes-and-restricted-evidence.md), [ADR-022](../../decisions/ADR-022-cas-and-sponsor-compliance-evidence-boundary.md), [ADR-023](../../decisions/ADR-023-pgr-supervision-and-examination-authority.md), [ADR-028](../../decisions/ADR-028-exceptional-circumstances-decision-authority.md), [ADR-029](../../decisions/ADR-029-tenant-bound-service-identity-for-wellbeing-hand-offs.md), [ADR-031](../../decisions/ADR-031-governed-identity-merge-and-propagation.md), [ADR-033](../../decisions/ADR-033-authority-for-recording-a-core-adjustment.md); [SME delegate decisions 2026-11-23](../../decisions/sme-delegate-decisions-2026-11-23.md) | Accepted | Decided positions, respected below |
| `git log --since=2026-11-21` | 65 commits; relevant: 3203200 (BL-243, no free-text notes in the adjustment hand-off), 2b19b8f (BL-376/377), d6d7a9d and e944f0d (ADR-029), 55ee0f2 (BL-214, SLC codes only) | Whether findings were fixed since the pre-review |
| UK GDPR Arts 5(1)(c), 5(1)(e), 6, 9; DPA 2018 Sch. 1 paras 4, 6, 8 and Part 4 (appropriate policy document) | As amended by the DUAA 2025 | Minimisation, storage limitation, special-category conditions |
| [HESA: data protection guidance for the HESA records](https://www.hesa.ac.uk/node/444); [HESA collection notices](https://www.hesa.ac.uk/about/regulation/data-protection/notices) | Search summary 2026-11-28 | Jisc's own basis for HESA's special-category processing is Art. 9(2)(j) |
| [ICO UK GDPR guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/) (SRC-070) | Read 2026-11-21 by the pre-review; not re-read | Minimisation and special-category data |
| Gender Recognition Act 2004 s.22 | As enacted | Protected information |

## Outcome

**Accepted with conditions.** Reviewed by the AI nominated reviewer (Data protection and records; data owner) under the product owner's nomination, 2026-11-28. Outcome: Accepted with conditions. Ratifiable by the institution's Data Protection Officer, with the process owners named per area below.

ADR-017's two-layer rule is the right answer for every one of the 43 pages, and I adopt it as the answer to OQ-3 for all of them (the **standard answer**, below). The pre-review proposed holding six pages open; I settle all six, because each is answerable from the law and the product's decided positions. What is left is local facts (periods, the casework store), recorded as checklist lines with safe defaults. The conditions are where the code does not yet keep to the answer.

| # | Condition (testable) | Who acts | Backlog |
|---|---|---|---|
| E-C1 | The student's EC narrative is sent to the wellbeing EC case and not stored in `exceptional_circumstances.notes`; `ec_determination.reason` becomes a coded reason with an optional classified note; a test shows the portal submission leaves no narrative in core (EB-1). Blocks approval of BP-04-005, BP-05-005 and BP-06-001 | Engineering | BL-253 |
| E-C2 | Every free-text column on an outcome or decision table has a visibility class, a length limit and on-screen guidance ("no diagnosis, allegation or third-party detail"), and is listed in the DPIA; a schema test fails on an unclassified free-text column (EB-2, extended below) | Engineering; DPO for the DPIA | BL-301 |
| E-C3 | Free text typed by staff is never copied into `audit_record.reason_text`; the audit row carries a code and a reference to the source row (EB-N2) | Engineering | New |
| E-C4 | `assessment_submission.raw_payload` accepts only an allow-listed metadata schema (EB-N1) | Engineering | New |
| E-C5 | Special-category outcome rows (`exceptional_circumstances`, `disability_declaration`) carry the source case reference and visibility class (EB-4) | Engineering | New |

E-C1 and E-C2 are Go-live tier 1. E-C3 to E-C5 are before go-live but do not block page approval.

## The standard answer (applies to every page unless its row says otherwise)

1. **Stays in the specialist system:** evidence (documents, medical, financial and identity documents, recordings, scripts), narrative (the student's account, interview and panel notes, third-party statements), detailed reasoning and correspondence. The specialist system is the one the page names; where it names none, the documents store under its own access rules.
2. **Enters the SRS:** the coded outcome; its scope (programme, module, assessment, period); effective dates; the decider and the authority; the source case or evidence reference (opaque, access-checked when dereferenced, with a content hash where the evidence is a document); the rule or guidance version; provenance and supersession state.
3. **Free text in the SRS** is allowed only where an academic or administrative decision needs a stated reason, is classified, limited in length, and must not contain diagnosis, allegation, third-party or safeguarding detail (E-C2). It never travels to targets, events, board packs or the audit trail (E-C3).
4. **Targets** receive only their own minimum schema (ADR-017), never the SRS free text.
5. **Retention** of the evidence follows the specialist system's schedule; the SRS reference outlives the evidence only as a reference.

## Pre-review findings, verified

| ID | Severity | Verdict | Evidence |
|---|---|---|---|
| EB-1 | Major | **Upheld** | Unchanged since aec92b3. The portal submission still writes `body.description` (up to 4,000 characters) to `notes` ([circumstances.ts route](../../../apps/api/src/routes/circumstances.ts) lines 105 and 141); `circumstances:read` now also includes `ec-case-officer` ([permissions.ts](../../../packages/domain/src/permissions.ts) line 179); `ec_determination.reason` is required free text up to 2,000 characters. The board pack still drops `notes`. BL-253. |
| EB-2 | Major | **Upheld, changed** | BL-243 (3203200) stopped free-text notes in the adjustment hand-off to core, so `reasonable_adjustment.notes` is no longer filled from wellbeing; the column remains. The list is extended by columns added or missed: `ec_determination.reason` and `decision_reason`, `regulatory_signoff.commentary` ([regulatory.ts](../../../packages/db/src/schema/regulatory.ts) line 410), `rights_request_scope.scope_description`, `audit_review_finding.description`, and decision reasons on identity merge and unmerge cases. None has a visibility class. BL-301. |
| EB-3 | Minor | **Upheld** | `application_received_payload.payload` holds the whole application with no separate period ([admissions-application.ts](../../../packages/db/src/schema/admissions-application.ts) line 12). It is worse than stated: applicants who never enrol are never eligible for disposal at all (BL-122 record, N-4). BL-302; I recommend raising it to P2. |
| EB-4 | Minor | **Upheld** | Neither `exceptional_circumstances` ([circumstances.ts schema](../../../packages/db/src/schema/circumstances.ts)) nor `disability_declaration` ([identity.ts](../../../packages/db/src/schema/identity.ts) line 104) has a source case reference or visibility class. No backlog row; new line below. |
| EB-5 | Observation | **Upheld** | Still true, and stronger: the adjustment hand-off now refuses free text (BL-243), core adjustments need an authority with provenance (BL-376/377), wellbeing hand-offs authenticate as a tenant-bound service (ADR-029), and SLC is sent confirmation-type codes only, never reasons (55ee0f2). |

Counts: 4 Upheld, 1 Upheld changed, 0 Resolved since, 0 Not upheld.

## New findings

| ID | Severity | What is wrong | Evidence | What to change |
|---|---|---|---|---|
| EB-N1 | Minor | **The marks payload is unbounded.** `POST /marks` accepts `rawPayload` as any JSON object and stores it in `assessment_submission.raw_payload`, so a VLE or e-assessment feed can push feedback text or script content into the SRS. | [marks.ts](../../../apps/api/src/routes/marks.ts) line 46; [assessment.ts](../../../packages/db/src/schema/assessment.ts) line 69 | Allow-list the payload: source ids, attempt, submitted and late flags, mark and grade, similarity *score* only. Reject other keys. |
| EB-N2 | Major | **Free text leaks into the audit trail, which cannot be erased.** Several services copy staff-typed reasons into `audit_record.reason_text`, for example the unmerge decision reason and mark-change reasons. The application role cannot update or delete audit rows (by design), so a narrative written there outlives the source record's retention and every disposal, and must be disclosed on access. | [identity-unmerge-service.ts](../../../apps/api/src/platform/identity/identity-unmerge-service.ts) line 178; [marks.ts](../../../apps/api/src/routes/marks.ts) line 171; [business-case-service.ts](../../../apps/api/src/platform/cases/business-case-service.ts) line 216 | Audit rows carry a reason code and a reference to the decision row; the free text stays on the decision row, where retention and disposal reach it. A lint or test guards it. |
| EB-N3 | Observation | **Merged people's evidence references move with the person.** A merge moves `case_evidence_reference` and similar rows to the survivor by `PERSON_REFERENCES`, which is correct; an unmerge restores them. No change needed, noted because the boundary depends on it. | [person-references.ts](../../../packages/db/src/person-references.ts) | None. |

## Answers per process area

Each row is the answer for that page's OQ-3. "Closed" means the standard answer applies as stated, and the page's OQ-3 can be marked Answered with a link to this record. "Closed, condition" means the answer is settled but the page should not be approved until the named condition is met. Organisation facts are the L-lines at the end.

### Area 01: recruitment and admissions (ratify: DPO and Head of Admissions)

Area rule: the admissions system (UCAS, the direct portal or CRM) keeps the application's content; the SRS keeps the canonical application, decisions, offers and conditions with evidence references; criminal-conviction and fitness declarations never enter the SRS beyond a coded outcome.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-01-001](../01-recruitment-and-admissions/bp-01-001-receive-an-application.md) | Personal statement, references, supporting documents, criminal-conviction and fitness declarations | Canonical application, choices, received-payload hash (kept with the record). The full payload is kept only until the cycle's final decision plus the complaint window (L-9), then cleared, keeping the hash | **Closed, condition** BL-302 and the applicant record class (BL-122 C2). Settles the pre-review's open point |
| [BP-01-002](../01-recruitment-and-admissions/bp-01-002-assess-an-application.md) | Interview notes, portfolios, test scripts, DBS and fitness-to-practise evidence | Assessment outcome, assessor, `evidence_ref`, version; `note` classified | **Closed, condition** E-C2 |
| [BP-01-003](../01-recruitment-and-admissions/bp-01-003-make-and-manage-an-offer.md) | Contextual-admissions source evidence (for example care-experience proof) | Offer, conditions, contextual flag and its basis code | **Closed** |
| [BP-01-004](../01-recruitment-and-admissions/bp-01-004-confirm-offer-conditions.md) | Certificates and transcripts | `condition_evidence` reference, matcher suggestion, decision | **Closed** |
| [BP-01-005](../01-recruitment-and-admissions/bp-01-005-create-and-assign-a-cas.md) | Passport, financial, ATAS, English-language evidence (ADR-022) | CAS case, eligibility results with guidance version and `evidence_ref`, assigned-payload hash, SMS receipt | **Closed** |
| [BP-01-006](../01-recruitment-and-admissions/bp-01-006-place-an-applicant-through-clearing.md) | Call notes and recordings | Offer and decision; any clearing note classified | **Closed, condition** E-C2 |
| [BP-01-007](../01-recruitment-and-admissions/bp-01-007-convert-an-accepted-applicant-to-a-prospective-student-record.md) | Identity document images (verification provider) | Verification status, fraud flag, provider reference, right-to-study outcome | **Closed** |

### Area 04: learning, engagement and support (ratify: DPO, Head of Student Support, EC process owner)

Area rule: raw engagement events stay in the attendance module; welfare, health and EC content stays in the wellbeing module; the SRS keeps outcome codes, windows and hashes.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-04-001](../04-learning-engagement-and-support/bp-04-001-record-attendance-and-academic-engagement-evidence.md) | Swipe, register and VLE events (attendance module) | `engagement_outcome` with window and hash; UKVI snapshot when referred | **Closed** |
| [BP-04-002](../04-learning-engagement-and-support/bp-04-002-investigate-and-respond-to-non-engagement.md) | Welfare conversations and referral content | Outcome code, severity, referral flag; sponsor reporting a separate decision | **Closed** |
| [BP-04-003](../04-learning-engagement-and-support/bp-04-003-review-pgr-progress-and-milestones.md) | Panel and supervisor reports, the student's submission | Review type, outcome, panel, milestone dates | **Closed** |
| [BP-04-005](../04-learning-engagement-and-support/bp-04-005-manage-exceptional-circumstances.md) | The claim narrative, medical and third-party evidence, evidence reviews (wellbeing EC case, ADR-028) | Outcome code, scope, effective date, source case reference, coded reason. **The student sees their own narrative through the EC case's self-service, not a copy in core**; core shows the student only the outcome and status | **Closed, condition** E-C1 and E-C5. Settles the pre-review's open point; the student-visible view is a reviewer judgement from minimisation, ratifiable by the EC process owner |
| [BP-04-006](../04-learning-engagement-and-support/bp-04-006-distribute-an-approved-support-outcome.md) | Case and evidence (wellbeing) | Per target: type, scope, amount, validity only | **Closed** |

### Area 05: assessment and results (ratify: DPO and Academic Registrar; Quality lead for BP-05-008)

Area rule: scripts, feedback, moderation samples, misconduct evidence and examiner reports stay in the VLE, e-assessment, QA and case systems; the SRS keeps marks, attempts, decisions, codes and references.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-05-001](../05-assessment-and-results/bp-05-001-establish-assessment-structures.md) | Not applicable (configuration, not personal data) | Not applicable | **Closed (not applicable)** |
| [BP-05-002](../05-assessment-and-results/bp-05-002-create-examination-entries-and-accommodations.md) | Disability category and evidence (wellbeing) | Accommodation type and amount only, never a diagnosis or category | **Closed** |
| [BP-05-003](../05-assessment-and-results/bp-05-003-receive-or-enter-marks.md) | Scripts, submissions, feedback, similarity reports | Marks, attempts, submission metadata on an allow-list (similarity score allowed, report content not) | **Closed, condition** E-C4. Settles the pre-review's open point |
| [BP-05-004](../05-assessment-and-results/bp-05-004-moderate-and-confirm-marks.md) | Moderator commentary and samples | Sample selection, reason codes, mark changes, confirming actor | **Closed** |
| [BP-05-005](../05-assessment-and-results/bp-05-005-determine-a-module-result.md) | EC and misconduct evidence | Result plus EC and misconduct outcome codes | **Closed, condition** E-C1 |
| [BP-05-006](../05-assessment-and-results/bp-05-006-investigate-academic-misconduct.md) | Allegations, similarity reports, interview notes, panel minutes | Case reference, status, penalty code and structured effect; `penalty_detail` describes the effect, never the allegation | **Closed, condition** E-C2 |
| [BP-05-007](../05-assessment-and-results/bp-05-007-prepare-an-exam-board-and-data-pack.md) | Reasons behind indicators | Outcomes and indicator codes only | **Closed** |
| [BP-05-008](../05-assessment-and-results/bp-05-008-complete-external-examiner-review.md) | External examiner reports (QA system) | Sign-off, scope, date, report reference; `commentary` optional, classified, for decision-relevant text that names no student | **Closed, condition** E-C2. Settles the pre-review's open point; whether to drop `commentary` altogether is left to the quality lead, and the default keeps it classified |
| [BP-05-009](../05-assessment-and-results/bp-05-009-ratify-and-publish-results.md) | None | Ratification record, published results (SRS authoritative) | **Closed** |
| [BP-05-010](../05-assessment-and-results/bp-05-010-submit-and-examine-a-pgr-thesis.md) | Thesis (`storage_ref`), examiner reports (`report_ref`) | Submission facts, appointments, outcome, corrections; `restriction_reason_text` classified | **Closed, condition** E-C2 |
| [BP-05-011](../05-assessment-and-results/bp-05-011-correct-a-ratified-academic-outcome.md) | Appeal and complaint evidence | Case, error category, `evidence_ref`, before/after amendment | **Closed** |

### Area 06: progression, awards and graduation (ratify: DPO and Academic Registrar)

Area rule: circumstances behind decisions stay in the EC and misconduct cases; the SRS keeps decisions, rule versions and the academic rationale only.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-06-001](../06-progression-awards-and-graduation/bp-06-001-determine-progression.md) | EC and misconduct reasons | Progression decision and rule version | **Closed, condition** E-C1 |
| [BP-06-002](../06-progression-awards-and-graduation/bp-06-002-manage-reassessment-referral-or-repeat-study.md) | Medical or EC reasons | Reassessment plan and outcome; `outcome_note` classified | **Closed, condition** E-C2 |
| [BP-06-003](../06-progression-awards-and-graduation/bp-06-003-determine-and-confer-an-award.md) | Circumstances behind discretion | Recommendation, conferment; `discretion_reason` holds academic rationale only | **Closed, condition** E-C2 |
| [BP-06-004](../06-progression-awards-and-graduation/bp-06-004-issue-award-documentation-and-hear.md) | None. Special-category data and misconduct history are excluded from the HEAR unless the institution's policy and the student's consent say otherwise | Content snapshot, hash, verification events, consent reference | **Closed** |
| [BP-06-005](../06-progression-awards-and-graduation/bp-06-005-determine-graduation-eligibility-and-attendance.md) | Ceremony access needs and guest details (events system) | Eligibility, invitation, allocation | **Closed** |
| [BP-06-006](../06-progression-awards-and-graduation/bp-06-006-record-successful-pgr-completion.md) | Final thesis (repository) | Deposit confirmation, completion outcome | **Closed** |

### Area 07: regulatory and statutory reporting (ratify: DPO and Head of Planning or Statutory Returns)

Area rule: statutory fields are SRS data, not specialist evidence; returns carry only what the specification requires; reasons never go to regulators or funders unless the specification asks for a code.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-07-001](../07-regulatory-and-statutory-reporting/bp-07-001-prepare-and-submit-hesa-student-data.md) | None external. Disability is the HESA category only, never DSA or clinical evidence | The submitted payload, hash and receipt. **Art. 9 condition:** the provider's collection and return of sensitive fields rests on Art. 6(1)(e) or (c) (statutory return) with Art. 9(2)(g) and DPA 2018 Sch. 1 para 6 (statutory purposes) or para 8 (equality of opportunity), and Art. 9(2)(j) with para 4 for statistics, under an appropriate policy document; Jisc's own processing of HESA data relies on Art. 9(2)(j). Every sensitive field keeps the "information refused" option. **Payload retention:** keep the submitted payload until the return can no longer be amended or audited (default: 6 years after the reference year closes, L-10), then keep only the hash and receipt | **Closed.** Settles the pre-review's open point. The institution records its own conditions in its appropriate policy document (L-8) |
| [BP-07-002](../07-regulatory-and-statutory-reporting/bp-07-002-exchange-registration-attendance-and-changes-with-student-finance-bodies.md) | Reasons for suspension or withdrawal (status cases); entitlement (SLC, SAAS) | Scheme reference, confirmation or change, effective date, response; SLC codes only | **Closed** |
| [BP-07-003](../07-regulatory-and-statutory-reporting/bp-07-003-manage-student-sponsor-reporting-and-compliance.md) | Immigration documents; welfare detail | Report version, evidence snapshot hash, decision, authorisation (ADR-022) | **Closed** |
| [BP-07-004](../07-regulatory-and-statutory-reporting/bp-07-004-produce-ofs-regulatory-extracts.md) | None | Aggregates with rounding and suppression applied before release | **Closed** |
| [BP-07-005](../07-regulatory-and-statutory-reporting/bp-07-005-produce-scottish-funding-council-returns.md) | None | As BP-07-001, per the SFC specification | **Closed** |
| [BP-07-006](../07-regulatory-and-statutory-reporting/bp-07-006-produce-medr-regulatory-and-funding-returns.md) | None | As BP-07-001, per the Medr specification | **Closed** |
| [BP-07-007](../07-regulatory-and-statutory-reporting/bp-07-007-produce-department-for-the-economy-returns.md) | None | As BP-07-001, per the DfE specification | **Closed** |
| [BP-07-008](../07-regulatory-and-statutory-reporting/bp-07-008-resolve-a-statutory-submission-data-quality-issue.md) | None | Issue, classification, before/after values, acceptance | **Closed** |

### Area 08: record governance and lifecycle (ratify: DPO; Records Manager for BP-08-005; Information Security Lead for BP-08-006)

Area rule: rights, identity and audit evidence stays in the DP casework store, the identity-verification provider and the HR or incident systems; the SRS keeps cases, manifests, decisions, links and certificates, never a copy of disclosed or disposed content.

| Page | Stays in the specialist system | Enters the SRS | Verdict |
|---|---|---|---|
| [BP-08-001](../08-record-governance-and-lifecycle/bp-08-001-resolve-a-duplicate-or-uncertain-identity.md) | Identity documents; identity-theft or safeguarding detail (restricted case) | Match basis, candidates, proposal, decision, links, redirects, move records (ADR-031) | **Closed, condition** E-C3 (the unmerge reason must not be copied into audit) |
| [BP-08-002](../08-record-governance-and-lifecycle/bp-08-002-correct-personal-or-enrolment-data.md) | Certificates and deed polls (documents store). A gender recognition certificate is not asked for and not copied; if shown, only "legal change evidenced" is recorded | New bitemporal version, reason code, evidence reference | **Closed** |
| [BP-08-003](../08-record-governance-and-lifecycle/bp-08-003-fulfil-a-data-subject-access-request.md) | Disclosure bundle, redactions, correspondence (DP casework store, L-2) | Request case, clock, search manifest per system, decision with reasons and exemption codes, dates; never a copy of the disclosed data | **Closed.** Settles the pre-review's open point; the store is a local fact with a safe default |
| [BP-08-004](../08-record-governance-and-lifecycle/bp-08-004-assess-restriction-rectification-or-erasure-rights.md) | Detailed reasoning and correspondence (DP case) | Decision with reasons and exemption codes, restriction marker, propagation certificate | **Closed** |
| [BP-08-005](../08-record-governance-and-lifecycle/bp-08-005-retain-archive-and-dispose-of-student-records.md) | Transferred records (archive) | Disposal or transfer certificate: class, count, targets, approver; never the content | **Closed** |
| [BP-08-006](../08-record-governance-and-lifecycle/bp-08-006-audit-access-and-material-record-changes.md) | Investigation evidence (HR, discipline, incident systems) | Append-only audit; review findings reference audit rows | **Closed, condition** E-C3 |

Tally: 43 pages answered: 29 Closed (one of them not applicable), 14 Closed with a condition, none left open.

## Open questions

| ID | Question | Answer | Kind | Confidence | Who ratifies |
|---|---|---|---|---|---|
| OQ-3 on the 37 pages the pre-review proposed to close | Evidence and minimum outcome | The standard answer, as in each row above | Reviewer judgement | High (medium for BP-01-006, BP-04-003, BP-05-004, BP-07-005 to BP-07-007, which rest on specifications not re-read) | DPO, once for all |
| BP-01-001 OQ-3 | Application payload retention | Hash kept with the record; full payload until the cycle's final decision plus the complaint window; the period is L-9 | Reviewer judgement; organisation fact | Medium | DPO; Head of Admissions |
| BP-04-005 OQ-3 | Narrative in core; student-visible summary | No narrative in core; the student sees their own claim through the EC case | Reviewer judgement | High | DPO; EC process owner |
| BP-05-003 OQ-3 | What the raw payload may hold | An allow-listed metadata schema only (EB-N1) | Reviewer judgement | High | DPO; Assessment lead |
| BP-05-008 OQ-3 | Commentary in the SRS | Optional, classified, names no student; reports stay in QA | Reviewer judgement; the quality lead may remove the field | Medium | Quality lead |
| BP-07-001 OQ-3 | Art. 9 condition; payload retention | As in the BP-07-001 row; the appropriate policy document and period are L-8 and L-10 | Reviewer judgement; organisation fact | Medium | DPO |
| BP-08-003 OQ-3 | Where the bundle lives | The DP casework store, named locally (L-2); never in the SRS | Reviewer judgement; organisation fact | High | DPO |

Nothing is passed to the decision-maker from this record.

## Organisation facts

These are for the [adoption checklist](../../product/institution-adoption-checklist.md); the numbers continue from the [BL-122 record](review-bp-08-001-006.md) and are assigned when merged.

| # | Fact | Owner | Safe default until supplied |
|---|---|---|---|
| L-8 | The Art. 6 and Art. 9 conditions it relies on for statutory sensitive fields, in its appropriate policy document (DPA 2018 Sch. 1 Part 4), and the privacy-notice wording | DPO | Fields are collected with "information refused" always offered, and not used for any purpose beyond the statutory return and equality monitoring |
| L-9 | How long a full inbound application payload is kept after the cycle's final decision | DPO; Head of Admissions | 12 months after the final decision, unless a hold or open complaint applies; the hash is kept |
| L-10 | How long submitted statutory return payloads are kept | DPO; Head of Planning | 6 years after the reference year closes, then hash and receipt only |
| L-11 | Staff guidance for free-text fields, and who checks samples | DPO | The product's on-screen guidance (E-C2); no local sampling |

## Ratification

- **Data Protection Officer:** the standard answer for all 43 pages; the BP-07-001 conditions; E-C1 to E-C5; L-8 to L-11; the DPIA entry for the free-text columns.
- **EC process owner:** the BP-04-005 student-visible view.
- **Head of Admissions, Assessment lead, Quality lead:** BP-01-001, BP-05-003 and BP-05-008 respectively.

Each page's OQ-3 may be marked Answered with a link to this record now; pages with a condition should not move to Approved until it is met.
