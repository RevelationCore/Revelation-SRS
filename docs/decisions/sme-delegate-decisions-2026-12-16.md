# SME Delegate Decisions, 2026-12-16

> Status: Decided (2026-12-16); open to ratification
> Date: 2026-12-16
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Context (SME-76): BL-612, from [ADR-041](ADR-041-staff-hear-of-case-deadlines-through-a-role-scoped-deadlines-queue.md) "To be confirmed": who is told when a `restriction-statutory-release` deadline is missed, and whether pull-only warnings are acceptable.
> Context (SME-77, SME-78): BL-671 and BL-672, from the [BL-650 settings-text review](../business-processes/delegate-reviews/review-bl-650-settings-text.md) P-4 and P-5.
> Context (SME-79): BL-721, from [SME-74](sme-delegate-decisions-2026-12-13.md#sme-74-what-a-pre-registration-student-may-use-before-registering).
> Context (SME-80): BL-726, from BL-213 and pre-review F2 ([pre-review-bp-02-006-009.md](../business-processes/pre-reviews/pre-review-bp-02-006-009.md)).
> Context (SME-81): BL-156, OQ-1 on 44 process pages in domains 01, 04, 05, 06, 07 and 08.
> Numbering: SME-76 to SME-81, continuing [SME-75](sme-delegate-decisions-2026-12-13.md).

Roles taken: data protection officer, with the head of UKVI compliance (SME-76); head of admissions, with the data protection officer (SME-77); data protection officer, with the head of planning (SME-78); UK HE academic registrar, with the data protection officer (SME-79); head of UKVI compliance acting for the Authorising Officer (SME-80); UK HE academic registrar, as the owner of the process library (SME-81).

Work may proceed before ratification. New adoption checklist items: A-107 (SME-76) and A-108 (SME-81).

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation`, working tree, 2026-12-16: `packages/db/migrations/0002_regulatory_audit_and_restrictions.sql` lines 577-585 (`restriction-statutory-release`, owner `dpo`, `escalateToRoleCode` `tenant-administrator`, warn 2 working days); `0003_rights_retention_and_progression.sql` line 151 and `0006_sponsor_status_reports.sql` line 42 (the other two statutory types also escalate to `tenant-administrator`); `apps/api/src/platform/privacy/regulatory-holds.ts` lines 13-40 (held flows: UKVI, SLC, UCAS, HESA and other returns); `packages/domain/src/permissions.ts` (`case-deadline:read` includes `regulatory-officer`; `case-deadline:read:all` is `tenant-administrator`, `registry-administrator`, `dpo`; `regulatory:read`/`write` include `regulatory-officer`) | SME-76 |
| Backlog | `docs/product/backlog.csv`, 2026-12-16: BL-584 (`StatutoryDeadlineMissed` alert) is Open; BL-503 (account-ending sweep) is Open | SME-76, SME-77 |
| Code | `apps/api/src/platform/delivery/producers/access.ts` lines 54 and 87 (`TERMINAL_APPLICATION = ['rejected','withdrawn']`; the period runs from `updated_at`); `apps/api/src/platform/admissions/application-service.ts` lines 312-330 (a decline sets the offer to `declined`; `expired` is written only when a late reply arrives); `applicant-portal-service.ts` lines 237-254 (confirmation `unsuccessful`); `packages/domain/src/settings-catalogue.ts` line 454 (`access.applicantAccountEndDays`, default 90) | SME-77 |
| Code | `apps/api/src/platform/privacy/aggregates.ts`; settings catalogue line 705 (`privacy.aggregate.minimumCellSize`, default 5, A-92) | SME-78 |
| HESA, [Rounding and suppression to anonymise statistics](https://www.hesa.ac.uk/node/6205) | Not readable on 2026-12-16 (HTTP 403). Its rule as quoted in the search index the same day: "All numbers are rounded to the nearest multiple of 5. Any number lower than 2.5 is rounded to 0", with percentages based on small populations suppressed (22.5 is the threshold users of HESA data report) | SME-78 |
| Code | `apps/api/src/platform/access/pre-registration-guard.ts` (allow list, `refusedBeforeRegistration`); `access.ts` `ACCESS_MATRIX` (`withdrawn`: account `limited` until leaver closure) | SME-79 |
| Home Office, [Student sponsor guidance, Document 2: Sponsorship duties (accessible)](https://www.gov.uk/government/publications/student-sponsor-guidance/sponsorship-duties-accessible) | Version 10/2026, "to be used from 8 October 2026", page updated 6 November 2026, read 2026-12-16. Table 7.5: row (f) deferral, "within 10 working days of agreeing to the student's deferral", no report for 60 calendar days or less with sponsorship kept; row (g) withdrawing a student, "within 10 working days of you knowing about the issue"; row (i) significant change including change of course, "within 10 working days of you knowing about it"; 7.4, sponsors "must inform UKVI if anything they have reported through the SMS is incorrect". No row sets a clock from the effective date | SME-80 |
| Code | `apps/api/src/platform/status-cases/status-case-service.ts` lines 198-216 and 642-672 (`#raiseUkviReport`: `dueAt` = decision time + 10 working days; type map withdrawal, change-of-course, deferral); `packages/db/src/schema/status-case.ts` (`initiated_by_code`, `created_at`); `case-deadline-service.ts` `set` (a past `dueAt` is swept as missed) | SME-80 |
| Pre-reviews | `docs/business-processes/pre-reviews/pre-review-bp-01-001-007.md`, `-bp-04-001-006.md`, `-bp-05-001-011.md`, `-bp-06-001-006.md`, `-bp-07-001-008.md`, `-bp-08-001-006.md`: the OQ-1 row of each page (boundary and mapping proposals, and who should be named) | SME-81 |
| Settings catalogue | `OWNERS` (line 85): the office names the product already uses for setting owners | SME-81 |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-76 | Who is told when a `restriction-statutory-release` deadline is missed; are pull-only warnings acceptable (BL-612) | Escalate to `regulatory-officer`, not `tenant-administrator`. Pull-only warnings are the product default; each institution's DPO records before go-live whether that is acceptable (A-107) | Product decision; one organisation fact |
| SME-77 | When the applicant account period starts after a declined or lapsed offer (BL-671) | An application ends for account purposes when its last offer ends without a place: declined, past its expiry date with no reply, withdrawn, or confirmation unsuccessful. `access.applicantAccountEndDays` (90) runs from that date. No extra 30 days | Product decision |
| SME-78 | Offer HESA rounding as an alternative to `minimumCellSize` (BL-672) | No. One method (hide below the threshold) for Beta; the setting text already says to apply HESA's method to anything published from HESA data | Product decision |
| SME-79 | What a student withdrawn before ever registering may use until leaver closure (BL-721) | A narrower read-mostly set: profile and contact details, own enrolment and status-case reads, notifications, their own disability declarations (read and withdraw), reference reads. Everything that starts something new is refused | Product decision |
| SME-80 | Which date starts the UKVI 10-working-day report clock (BL-726) | The date the institution knew (Doc 2 rows g and i) or agreed (row f), never the effective date. Default: a student's withdrawal request date; otherwise the decision date; the decider may record an earlier awareness date, never a later one. Future-dated changes are reported at once; cancelling or moving one raises a correction report | Product decision |
| SME-81 | Owner, boundary and mapping for 44 process pages (BL-156) | The pre-review boundary and mapping answers stand. Each page's owner is a named office (table below) as the product default; naming the person is A-108 | Product decision; one organisation fact |

## SME-76: Who is told when a restricted person's held regulator line misses its statutory date

Decided by the AI SME delegate (role: data protection officer, with the head of UKVI compliance) on 2026-12-16, under the product owner's delegation. Ratifiable by: the DPO, or the senior information risk owner; the Authorising Officer for the escalation to the UKVI compliance team.

- **Question.** BL-612, from ADR-041 "To be confirmed". A `restriction-statutory-release` deadline is owned by `dpo`: a processing-paused person's line to UKVI, SLC, UCAS or a statutory return is held, and the DPO must release it, or decide not to, by the exchange's statutory date. On a miss the sweep sets `escalated_to_role_code` from the value-set metadata, seeded as `tenant-administrator`. Also open: whether warnings that staff must pull from the Deadlines queue are acceptable.
- **Kind.** Product decision for the default role. Whether pull-only warnings are acceptable to a given institution is an organisation fact (A-107).
- **Decision.**
  1. The seeded `escalateToRoleCode` for `restriction-statutory-release` becomes `regulatory-officer`. A tenant may still change it in the value-set metadata.
  2. Pull-only warnings (Deadlines queue and navigation count) are the product default for Beta. Pushed warnings stay the deferred digest. Each institution's DPO records, before go-live, whether that is acceptable or the digest is needed first (A-107).
- **Rationale and evidence.**
  - A miss means a regulator has not received a line it is owed: a late UKVI report (Doc 2 table 7.5), a late SLC or UCAS update, or a return missing a record. The consequence lands on the regulatory relationship, which `regulatory-officer` owns: it holds `regulatory:read` and `regulatory:write`, owns the `ukvi-status-report` deadline (0006), and already holds `case-deadline:read`, so the escalated row reaches its queue with no permission change.
  - `tenant-administrator` is a configuration role. It cannot release a held line, has no part in the regulator relationship, and is often held by IT staff; telling it adds a reader without adding anyone who can act.
  - The disclosure is minimal and needed: the queue row carries no name or reason (ADR-041 item 5), and the regulatory officer must know the line is held, or they will believe the report went.
  - A senior information risk owner is the right escalation in governance terms, but the product has no such role and the DPO's own role already sees every deadline (`case-deadline:read:all`). Tenants that want the SIRO told can add a role and point the metadata at it.
  - Pull-only is acceptable as a default only because a miss is escalated to a second role. Note: the pushed `StatutoryDeadlineMissed` alert ADR-041 relies on is BL-584, still Open, so today a miss is also pull-only. A-107 makes the institution face this before go-live.
- **Options rejected.**
  - *Keep `tenant-administrator`:* cannot act and is not accountable for the regulator relationship.
  - *`registry-administrator`:* already sees all deadlines; does not own regulator reporting.
  - *A new `siro` role now:* a new role with no permissions beyond reading the queue; tenants can add one through metadata if they need it.
  - *Make pushed warnings mandatory before go-live:* the digest is not built, and a mandatory gate would block go-live on work ADR-041 deliberately deferred.
- **Configuration point.** `case-deadline-type-code` member metadata `escalateToRoleCode` (existing; any code in `ROLES`). Changing it is a value-set metadata change by a holder of the value-set write permission, audited.
- **Safe default and adoption checklist.** A-107 below.
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - New: "Escalate a missed restriction-statutory-release deadline to the regulatory officer". Migration 0007 updates the member's `source_metadata.escalateToRoleCode` from `tenant-administrator` to `regulatory-officer` only where it still holds the seeded value (a tenant change is kept); update the comment in `0002` and ADR-041 item 7 wording; `case-deadlines.int.test.ts` checks that a miss is listed for a caller holding only `regulatory-officer`. Done when the migration, comment and test are in and `check:backlog` passes. Improvement, Identity & rights, Compliance, P2, S.
  - New: "Decide the escalation roles of the other statutory deadline types": `rights-complaint-acknowledgement` and `ukvi-status-report` are also seeded to `tenant-administrator`, for the same reason SME-76 rejects. Done when a delegate decision names each and the seeds follow. Decision, Workflow, Compliance, P3, S.
- **Ratification.** Work may proceed before ratification.

## SME-77: When the applicant account period starts after a declined or lapsed offer

Decided by the AI SME delegate (role: head of admissions, with the data protection officer) on 2026-12-16, under the product owner's delegation. Ratifiable by: the Head of Admissions; the DPO for the retention effect.

- **Question.** BL-671, review P-4. `access.applicantAccountEndDays` runs from the last application becoming `rejected` or `withdrawn`. A declined or lapsed offer leaves the application `offered`, so the period never starts and the applicant role is kept indefinitely. The reviewer proposed treating an application as ended 30 days after its last offer ends.
- **Kind.** Product decision. The length of the period is already an institution setting (D-39).
- **Decision.**
  1. For account purposes an application ends on the date its last offer ends without a place:
     - the offer is `declined` (end date: the reply's `responseSourceAt`, as recorded);
     - the offer is `made` and its `expiresOn` has passed with no reply (end date: the day after `expiresOn`, in the tenant's time zone), whether or not the offer row has been marked `expired`;
     - the offer is `expired` or `withdrawn` (end date: when it was marked);
     - the confirmation is `unsuccessful` and no other offer on the application is live (end date: the confirmation).
     `rejected` and `withdrawn` applications keep their current rule.
  2. `access.applicantAccountEndDays` (default 90) runs from that date. No extra 30 days.
  3. An application with a live offer (`made` and not past expiry, or `accepted` awaiting confirmation) keeps the account. A new application, or a new offer on the same application, restarts it.
  4. The application status is not changed: the admissions record keeps `offered` with the offer's own outcome. Only the account derivation reads the offer state.
- **Rationale and evidence.** A declined or lapsed offer is the end of that applicant's relationship with the application as surely as a rejection is; UCAS treats a decline as final, and a later attempt in Clearing is a new application, which restarts the period (item 3). The 90-day default was chosen to cover "questions after a rejection or withdrawal, including during Clearing" (settings catalogue line 456); adding 30 days on top would keep accounts for 120 days for no stated purpose (UK GDPR Art. 5(1)(e)). Expiry must be read from the date, because `application-service.ts` marks an offer `expired` only when a late reply arrives.
- **Options rejected.**
  - *The reviewer's 30 days then the period:* double-counts the grace the 90 days already gives.
  - *Change the application status to a terminal `offer-ended`:* alters the admissions record and UCAS reconciliation to serve an account rule.
  - *Leave it:* applicants who decline keep access indefinitely.
- **Configuration point.** None new; `access.applicantAccountEndDays` (0 to 3660 days) as now.
- **Safe default and adoption checklist.** No organisation fact is needed.
- **Consequences (backlog-ready lines; the backlog was not edited).**
  - New: "Start the applicant account period when the last offer ends". `computeAccountState` derives an end date per application as in item 1 (reading `admissions_offer` and confirmation); the settings text for `access.applicantAccountEndDays` (`effect`) says "after the applicant's last application is rejected or withdrawn, or its last offer is declined, lapses, is withdrawn or is not confirmed"; BL-503's sweep uses the same end date. Tests: declined, lapsed unmarked, withdrawn, unsuccessful confirmation, a live offer elsewhere keeps the role, a new application restarts. Done when the tests pass and the settings text is updated. Defect, Admissions, Compliance, P2, S.
- **Ratification.** Work may proceed before ratification.

## SME-78: HESA rounding as an alternative for outgoing summary figures

Decided by the AI SME delegate (role: data protection officer, with the head of planning) on 2026-12-16, under the product owner's delegation. Ratifiable by: the DPO; the Head of Planning.

- **Question.** BL-672, review P-5. `privacy.aggregate.minimumCellSize` hides counts below the threshold. HESA's method rounds counts to the nearest five. Should the product offer rounding as a choice?
- **Kind.** Product decision.
- **Decision.** No. For Beta the product keeps one method, hiding counts and rates below `minimumCellSize` (default 5, A-92). The setting's rationale keeps telling institutions to apply HESA's method to anything they publish from HESA data. BL-672 is closed; it can be reopened if an institution produces HESA-derived publications from the SRS itself.
- **Rationale and evidence.** The figures the SRS sends out (OfS B3 and participation figures, estates occupancy, curriculum counts; settings catalogue line 709) are the institution's own data, not publications of HESA data, so HESA's rounding is not a condition on them. Two methods in one product invite mixing: the same cohort rounded in one output and suppressed in another can be differenced back to small numbers. Suppression is the stricter of the two at small counts (rounding still shows a 3 as 5). Planning teams that publish HESA-derived tables do so in their own tools, under their HESA data agreement.
- **Options rejected.**
  - *A method choice (`suppress` or `round-5`):* more configuration, a differencing risk, no output that needs it.
  - *Round and suppress together:* the HESA approach is not quoted for these outputs; no requirement asks for it.
- **Configuration point.** None new.
- **Safe default and adoption checklist.** No organisation fact; A-92 already covers the threshold.
- **Consequences.** None.
- **Ratification.** Work may proceed before ratification.

## SME-79: What a student withdrawn before ever registering may use until leaver closure

Decided by the AI SME delegate (role: UK HE academic registrar, with the data protection officer) on 2026-12-16, under the product owner's delegation. Ratifiable by: the Academic Registrar; the DPO for item 3.

- **Question.** BL-721, from SME-74. A student whose enrolment went from `pre-registration` straight to `withdrawn` keeps a `limited` account until leaver closure (D-19 note). The BL-208 guard applies only to `pre-registration` enrolments, so this student now falls under the general student rules and can reach routes they could not before (exceptional circumstances, award documents, graduation, PGR).
- **Kind.** Product decision.
- **Decision.**
  1. **Who.** An enrolment is "withdrawn before registration" when its current status is `withdrawn` and no version of it was ever `enrolled`, `intermitting` or `suspended`. The guard treats such an enrolment like a pre-registration one for scoping (SME-74 item 4): person-scoped routes are restricted only when every current enrolment is pre-registration or withdrawn before registration; enrolment-scoped routes follow that enrolment.
  2. **Allowed** (paths under `/api/v1`):
     - profile: `GET /students/:id`, `/identity-change-requests` (GET, POST), `/addresses` (GET, POST, DELETE): they may need a refund, a deposit return or correspondence about the decision;
     - own enrolments, read only: as SME-74 (`enrolments`, `:id`, history, transitions, fee-liabilities);
     - status cases, read only: `GET /enrolments/:id/status-cases`, `GET /enrolments/:id/pending-changes`: they see the decision they may challenge (A-104);
     - notifications: `/notifications`, `/notifications/stream`, `/notifications/:id/read`;
     - their own disability declarations and adjustments, read, and withdrawing a declaration (`POST .../disability-declarations/:id/withdrawal`);
     - reference reads: `/fields/:entity/:field/value-set`.
  3. **Refused** with 403 `place-withdrawn`: registration confirmation, the right-to-study share code, module choice (whatever the setting), new status-case requests and `status-case-options`, new or edited disability declarations, `PATCH /identity` (changes go through an identity change request), the programme, period and module-offering reads, and everything SME-74 already refuses. The allow list stays fail-closed.
  4. **Message:** "Your place for this year has been withdrawn, so this is no longer available. You can still read your record and messages, update your contact details and see the decision. If you think the decision is wrong, follow the procedure in your decision notice or contact the registry."
- **Rationale and evidence.** Nothing new can start on an enrolment that never began: no registration, no study, no assessments. What the student still needs is to see the decision and the record behind it, to be reachable, and to withdraw special-category data they gave (UK GDPR Art. 7(3), Art. 5(1)(c)). Falling back to the general student rules (today's behaviour) opens EC, award and graduation routes that have no purpose for them, which SME-74 refused for the same reason. A student who had registered and then withdrew keeps the general rules: they may have results, appeals and an exit award.
- **Options rejected.**
  - *General student rules (as now):* opens routes with no purpose, against SME-74's reasoning.
  - *The full pre-registration set:* would let a withdrawn student confirm registration, share a right-to-study code or choose modules.
  - *End the account at withdrawal:* the student loses the decision notice and the review route during the time limit (SME-72, A-104).
- **Configuration point.** None. `access.preRegistration.moduleSelection` does not apply to this set.
- **Safe default and adoption checklist.** No organisation fact is needed.
- **Consequences (backlog-ready lines; the backlog was not edited).**
  - New: "Limit a student withdrawn before registration to the SME-79 set". `pre-registration-guard.ts` gains the withdrawn-before-registration predicate (from enrolment history), a second allow list, and the `place-withdrawn` refusal; `pre-registration-access.int.test.ts` sweeps every OpenAPI route for this state as it does for pre-registration, and checks that a student who registered and then withdrew is unaffected. The portal hides refused areas for them. Done when the sweep passes for both states. Defect, Registration & status, Functionality, P3, S.
- **Ratification.** Work may proceed before ratification.

## SME-80: Which date starts the UKVI 10-working-day report clock

Decided by the AI SME delegate (role: head of UKVI compliance, acting for the Authorising Officer) on 2026-12-16, under the product owner's delegation. Ratifiable by: the Authorising Officer.

- **Question.** BL-726, from BL-213. `#raiseUkviReport` sets the `ukvi-status-report` deadline 10 working days after the decision. A future-dated approval (ADR-037) is reported before the change happens; a retrospective one starts the clock at the decision, which may be later than Doc 2 allows. Which date starts the clock?
- **Kind.** Product decision on how the product applies Doc 2; the institution's Authorising Officer may ratify it.
- **Decision.**
  1. **The clock starts when the institution knew, never at the effective date.** Doc 2 version 10/2026, table 7.5: row (f) deferral, from "agreeing to the student's deferral"; row (g) withdrawal, from "knowing about the issue"; row (i) change of course, from "knowing about it". No row counts from the effective date.
  2. **The awareness date (`sponsorAwareOn`), recorded on the decision of every sponsored case:**
     - a student-requested withdrawal: defaults to the date the request was received (the case's `created_at` in the tenant's time zone), because the student's notice is when the institution knows;
     - any other case (interruption or suspension over 60 days, transfer, institution-initiated withdrawal): defaults to the decision date;
     - the decider may enter an earlier date when the institution knew earlier (for example the student emailed before the case was opened, or stopped attending), and must give it in a retrospective case where the effective date is before the case was opened; it may never be later than the default.
     The deadline is due 10 working days (D-42 calendar) after `sponsorAwareOn`. The alert records the date.
  3. **Future-dated changes.** The report is raised at the decision, carrying the future effective date, and is due from the awareness date, not the effective date. If the pending change is cancelled or its date moved before it takes effect, a `correction` report is raised (Doc 2 7.4: report what was reported incorrectly), due 10 working days from the cancellation or move.
  4. **Retrospective changes.** A due date already in the past at approval is kept as it is; the sweep marks the deadline missed and escalates it. The record shows the report was late rather than resetting the clock.
- **Rationale and evidence.** Doc 2 rows (f), (g) and (i) are quoted above (version 10/2026, read 2026-12-16). A student's withdrawal request is the plainest case of "knowing about the issue"; counting from the decision lets an institution make a report late by deciding slowly. Counting from the effective date would report a future withdrawal late and a past one impossibly early. Reporting a future-dated change at once is what the knowledge rule requires; 7.4 covers the case where it does not then happen.
- **Options rejected.**
  - *The decision date for every case (as built):* late for student withdrawals and retrospective cases.
  - *The effective date:* no Doc 2 row counts from it; future changes would be reported late.
  - *Reporting at the effective date for future changes:* contradicts the knowledge rule.
  - *The case-open date for every type:* a transfer or interruption request is not a change until agreed (rows f and i).
- **Configuration point.** None. This is the sponsor duty, not an institutional choice.
- **Safe default and adoption checklist.** No organisation fact. (A-102 and A-31 already cover who acts for UKVI compliance.)
- **Consequences (backlog-ready lines; the backlog was not edited).**
  - New: "Start the UKVI report clock at the awareness date". Decide input `sponsorAwareOn` (date, optional, not after the default, required when the effective date is before the case's creation) for sponsored cases; defaults as item 2; `ukvi_compliance_alert` stores it; `dueAt` = 10 working days after it; the admin decision form shows it prefilled. Tests: student withdrawal requested earlier than decided; institution withdrawal; a retrospective case whose due date is already past is swept as missed; a future-dated approval is due from the decision. Done when those tests pass. Defect, CAS & sponsor, Compliance, P2, S.
  - New: "Raise a UKVI correction report when a reported future-dated change is cancelled or moved". Cancelling or moving a pending (ADR-037) status change that already raised a `ukvi_compliance_alert` raises a `correction` alert (new `ukvi-alert-type` member if absent) with its own 10-working-day deadline. Done when cancel and move are both tested. Feature, CAS & sponsor, Compliance, P3, S.
- **Ratification.** Work may proceed before ratification.

## SME-81: Process owners, boundaries and requirement mapping for 44 process pages

Decided by the AI SME delegate (role: UK HE academic registrar, as owner of the process library) on 2026-12-16, under the product owner's delegation. Ratifiable by: the Academic Registrar for the owner offices; the solutions architect for the boundary and mapping answers.

- **Question.** BL-156: OQ-1 on 44 pages, "Confirm the authoritative owner, workflow boundary and detailed requirement/contract mapping". The 2026-11-21 pre-reviews answer the boundary and mapping on each page; naming the owner stays open.
- **Kind.** Product decision for the owner office. Which person holds the office is an organisation fact (A-108). The boundary and mapping answers describe what is built; they are architecture and stay ratifiable by the architect.
- **Decision.**
  1. The boundary and mapping answer of each page is the one its pre-review OQ-1 row proposes. Where the pre-review left a part open, that part stays on its own backlog row: BP-01-006 vacancy mastering is BL-197; BP-05-003 F15 (result codes, marker scope, anonymous marking) is BL-471.
  2. Each page's owner is the office in the table below, the product default. The page's `> Owner:` line and its "Accountable owner" line name the office; OQ-1 is marked decided.
  3. The operating role is the product role whose queues carry the process's work by default. It does not change permissions.
  4. The named person holding each office is A-108. Pages never name a person.

| Process | Owner office (product default) | Operating role(s) | Pre-review's proposal |
|---|---|---|---|
| BP-01-001 Receive an application | Head of Admissions | `registry-administrator` | Head of Admissions |
| BP-01-002 Assess an application | Head of Admissions | `programme-approver` | Head of Admissions |
| BP-01-003 Make and manage an offer | Head of Admissions | `programme-approver` | Head of Admissions |
| BP-01-004 Confirm offer conditions | Head of Admissions | `programme-approver`, `registry-administrator` | Head of Admissions |
| BP-01-005 Create and assign a CAS | Authorising Officer (UKVI sponsor licence) | `regulatory-officer` | Authorising Officer / Head of Compliance |
| BP-01-006 Place an applicant through Clearing | Head of Admissions (Head of Planning consulted on vacancies) | `programme-approver`, `registry-administrator` | Head of Admissions with Planning |
| BP-01-007 Convert an accepted applicant | Academic Registrar | `registry-administrator` | Academic Registrar |
| BP-04-001 Record attendance and engagement evidence | Academic Registrar | `engagement-officer` | Institution names |
| BP-04-002 Investigate and respond to non-engagement | Academic Registrar (Authorising Officer for Student-route students, A-102) | `engagement-officer` | Process owner |
| BP-04-003 Review PGR progress and milestones | Head of the Doctoral College | `pgr-administrator`, `pgr-director` | Process owner |
| BP-04-004 Manage a reasonable adjustment case | Head of Disability Services | `adjustment-approver`, `wellbeing-advisor` | Head of disability services |
| BP-04-005 Manage exceptional circumstances | Academic Registrar | `ec-case-officer`, `ec-decision-maker` | Academic Registrar |
| BP-04-006 Distribute an approved support outcome | Head of Disability Services | `registry-administrator`, `engagement-officer` | Process owner |
| BP-05-001 Establish assessment structures | Head of Academic Quality | `registry-administrator` | Process owner |
| BP-05-002 Examination entries and accommodations | Head of Examinations and Awards | `registry-administrator` | Process owner |
| BP-05-003 Receive or enter marks | Head of Examinations and Awards | `module-tutor` | Module Leader |
| BP-05-004 Moderate and confirm marks | Head of Academic Quality | `module-tutor` | Process owner |
| BP-05-005 Determine a module result | Head of Examinations and Awards | `registry-administrator` | Process owner |
| BP-05-006 Investigate academic misconduct | Academic Registrar | `integrity-officer` | Close |
| BP-05-007 Prepare an exam board and data pack | Head of Examinations and Awards | `registry-administrator` (board secretary) | Process owner |
| BP-05-008 Complete external examiner review | Head of Academic Quality | `external-examiner` | External-examining lead |
| BP-05-009 Ratify and publish results | Head of Examinations and Awards | `exam-board-chair` | Close |
| BP-05-010 Submit and examine a PGR thesis | Head of the Doctoral College | `pgr-administrator` | PGR Director |
| BP-05-011 Correct a ratified academic outcome | Academic Registrar | `registry-administrator`, `exam-board-chair` | Registrar |
| BP-06-001 Determine progression | Head of Examinations and Awards | `exam-board-chair` | Process owner |
| BP-06-002 Reassessment, referral or repeat study | Head of Examinations and Awards | `registry-administrator` | Process owner |
| BP-06-003 Determine and confer an award | Academic Registrar (as the conferring authority's delegate, A-16) | `conferment-authority` | Registrar |
| BP-06-004 Issue award documentation and HEAR | Academic Registrar (Head of IT Services for signing-key custody) | `registry-administrator`, `tenant-administrator` | Registrar; IT security |
| BP-06-005 Graduation eligibility and attendance | Academic Registrar | `registry-administrator` | Close |
| BP-06-006 Record successful PGR completion | Head of the Doctoral College | `pgr-administrator`, `pgr-director` | PGR Director |
| BP-07-001 HESA student data | Head of Planning | `regulatory-officer` | Registry/Planning |
| BP-07-002 Student finance bodies | Academic Registrar | `registry-administrator` | Process owner |
| BP-07-003 Student sponsor reporting and compliance | Authorising Officer (UKVI sponsor licence) | `regulatory-officer` | Process owner and AO |
| BP-07-004 OfS regulatory extracts | Head of Planning | `regulatory-officer` | OfS compliance and process owner |
| BP-07-005 SFC returns (Scotland) | Head of Planning | `regulatory-officer` | SFC reviewer |
| BP-07-006 Medr returns (Wales) | Head of Planning | `regulatory-officer` | Medr reviewer |
| BP-07-007 DfE NI returns | Head of Planning | `regulatory-officer` | DfE NI reviewer |
| BP-07-008 Statutory data quality issue | Head of Planning | `regulatory-officer` | Process owner |
| BP-08-001 Duplicate or uncertain identity | Academic Registrar (DPO consulted) | `identity-resolution-officer` | Registry and DPO |
| BP-08-002 Correct personal or enrolment data | Academic Registrar | `registry-administrator` | Process owner |
| BP-08-003 Data subject access request | Data Protection Officer | `dpo` | DPO |
| BP-08-004 Restriction, rectification or erasure | Data Protection Officer | `dpo` | DPO |
| BP-08-005 Retain, archive and dispose of records | Records Manager | `records-manager` | Records manager |
| BP-08-006 Audit access and material record changes | Information Security Lead | `dpo`, `system-administrator` | Information-security lead |

- **Rationale and evidence.** Every office above follows its pre-review's proposal where one was named; where the pre-review said only "process owner", the office is the one that already owns that domain's settings in the settings catalogue (`OWNERS`), so a page and its settings name the same owner. One departure: BP-05-003's pre-review proposes the Module Leader, who runs marking for one module but cannot own the institution-wide process; the module leader stays the operator (`module-tutor`). Statutory returns sit with Planning, which owns the HESA, OfS, SFC, Medr and DfE submissions and their sign-off routes; sponsor duties sit with the Authorising Officer because Doc 2 holds that office accountable. The owner is accountable for the page and its decisions; operating roles are who does the work. The existing "Accountable owner" lines named actors ("Enrolled Student service owner") that cannot be accountable.
- **Options rejected.**
  - *Leave OQ-1 open until each institution names people:* no institution exists to name them; the pages need an owner to be reviewed against.
  - *Name a product role as owner:* a role is a permission set, not an accountable office.
  - *One owner for the whole library:* hides the accountability split between admissions, examinations, compliance and data protection.
- **Configuration point.** None in the product; the office titles are institution-local and A-108 records the local title and holder.
- **Safe default and adoption checklist.** A-108 below.
- **Consequences (backlog-ready lines; the backlog was not edited).**
  - The 44 pages are updated in this change (Owner, Accountable owner, OQ-1 status). BL-156 closes with this record; `check:backlog` requires it.
  - New: "Add Head of Disability Services, Records Manager and Information Security Lead to the settings-catalogue OWNERS", so settings for those areas name the same office as their process pages. Done when OWNERS has the three and settings in those areas use them. Documentation, Platform, Functionality, P3, S.
- **Ratification.** Work may proceed before ratification.

## Adoption checklist

Two new items, in [the institution adoption checklist](../product/institution-adoption-checklist.md):

- **A-107** (SME-76): who is told of a missed restricted-release deadline, and whether pull-only warnings are acceptable before go-live.
- **A-108** (SME-81): the person who holds each process-owner office, with the institution's own title for it.
