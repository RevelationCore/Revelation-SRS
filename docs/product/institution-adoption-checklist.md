# Institution Adoption Checklist

> Status: Current (2026-11-28; A-23 to A-74 added from the delegate reviews; earlier: A-15 for ADR-034, A-18 to A-22 for ADR-035 and ADR-036)
> Sources: [SME delegate decisions, 2026-11-23](../decisions/sme-delegate-decisions-2026-11-23.md); [ADR-030](../decisions/ADR-030-malware-scanning-of-uploaded-documents.md), [ADR-031](../decisions/ADR-031-governed-identity-merge-and-propagation.md), [ADR-033](../decisions/ADR-033-authority-for-recording-a-core-adjustment.md), [ADR-034](../decisions/ADR-034-authority-for-withdrawing-a-core-adjustment.md), [ADR-035](../decisions/ADR-035-service-metrics-and-alerts-that-can-fire.md), [ADR-036](../decisions/ADR-036-default-deny-egress-and-a-named-host-egress-proxy.md); [Phase 5 D-35](../decisions/phase-5-gap-closure-decisions.md)

An institution adopting Revelation SRS must supply these facts and settings itself. No one outside the institution can know them, so the product does not invent them.

Each row gives:
- who supplies the item, and when: before go-live, or before a feature is enabled;
- the safe default the product uses until it is supplied;
- how the product enforces it, if it can.

"Planned" means the enforcement is a backlog item that is not yet built. Outstanding engineering work is tracked in the [backlog](backlog.md), not here.

## Deployment and security

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-1 | The secret key for the public-verification IP hash: OpenBao `kv/srs/api/public-verify`, field `ip_key`, at least 32 characters (BL-184). The [security incident runbook](../runbooks/08-security-incident.md) shows how to generate it | Platform operator | Before go-live | None. Outside development and test there is no fallback key | The API refuses to start in production without a key of at least 32 characters. If the worker's copy of the routes has no key, they answer 503 |
| A-3 | The address of the `srs-security` alert receiver for `DocumentMalwareDetected`: the institution's information security team or SOC (SME-2, BL-344) | Information security lead | Before go-live | The platform operator's on-call receives it | Planned: `check:k8s` fails a production build with no `srs-security` address |
| A-4 | Only if the institution wants to accept encrypted files or files with Office macros: a recorded risk acceptance (SME-1). Not recommended | Information security lead | Before the change is deployed | Both are refused (`AlertEncrypted yes`, `AlertOLE2Macros yes`) | Planned: `check:k8s` fails a production build that turns either off without the risk-acceptance annotation |
| A-5 | Another way for a student to send evidence the upload refuses, for example a password-protected letter from a third party, and the contact to name in the message (SME-1) | Head of disability services; EC and appeals owners | Before go-live | The message tells the student to remove the password or macros and upload again | Not enforced. The portal message is BL-346 |
| A-13 | The retention period for the public verification log, stated in the privacy notice (BL-389) | DPO | Before go-live | Rows are kept, holding only the IP HMAC | Planned: a scheduled job clears older rows (BL-389) |
| A-18 | The `platform-oncall` alert receiver: where the operator's on-call is paged (webhook, email via the SMTP relay, or a paging service), with credentials in the Secret `srs-alertmanager-receivers` (ADR-035) | Platform operator | Before go-live | Alerts are evaluated and shown in Alertmanager and Grafana, but sent nowhere | Planned (BL-424): `check:alerts` fails a production build whose `platform-oncall` receiver has no integration |
| A-19 | A dead man's switch for the `watchdog` receiver: an external service that pages when the always-firing `Watchdog` alert stops arriving (ADR-035) | Platform operator | Before go-live | `Watchdog` goes nowhere, so a dead alerting pipeline is not noticed | Planned (BL-424): `check:alerts` fails a production build whose `watchdog` receiver has no integration |
| A-20 | A backup-recency series, `srs_last_backup_timestamp_seconds`, from the database operator's backup tooling, scraped or pushed into Prometheus (ADR-035) | Platform operator; database operator | Before go-live | `BackupStale` fires (critical) until the series exists: no evidence of a backup is treated as no backup | Planned (BL-423): the rule's `absent()` branch |
| A-21 | The external hosts each service may reach, as exact host names in the overlay's `srs-egress-allowlist`: the VLE host from `VLE_ENDPOINT_URL` (`vle-adapter`); the email provider's API host or SMTP submission host, once BL-079 is built (`api`, `worker`); alert webhook hosts (`alertmanager`); a private ClamAV mirror if used (`clamav`); and whether to keep `www.gov.uk` (`api`) (ADR-036) | Platform operator, with each integration's owner | Before go-live, and before each integration is enabled | Only `www.gov.uk` and `database.clamav.net` are allowed; the egress proxy refuses everything else (403, `EgressDenied` alert) | Planned (BL-432): `check:k8s` refuses IP literals and wildcards, and a VLE host missing from the list |
| A-22 | The cluster's network facts: pod and service CIDRs (excluded from the proxy's egress and denied by it); the Kubernetes API address (for Prometheus and the log collector); the PostgreSQL and Keycloak addresses or namespaces (to narrow today's `0.0.0.0/0` rules on 5432 and 8080); the DNS service's labels if not `k8s-app: kube-dns`; and an upstream proxy, if the institution's network requires one (ADR-036) | Platform operator | Before go-live | Base placeholders, which a production build refuses | Planned (BL-432, BL-433): `check:k8s` fails a production build with placeholder CIDRs or wide 5432 and 8080 rules |

## Academic rules

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-2 | The academic rules for each programme from its own regulations: pass mark, classification boundaries, classification algorithm, resit cap, progression and compensation rules, and any discretion zone (BL-179, BL-390, SME-9, SME-10). An administrator may apply the starter rule set (UG pass 40 and 70/60/50/40; PGT pass 50 and distinction 70, merit 60; resit cap at the pass mark), then adjust it. The starter set has no algorithm and no values for integrated masters, Scottish or research programmes | Academic registrar; academic standards committee | Before any result is calculated for that programme | Calculation for an unconfigured programme is refused (422 `RuleNotConfiguredError`). Built-in defaults are refused for every tenant that is not a demo tenant | Built: the refusal, and `rules.builtInDefaults = 'allow'` refused outside demo tenants (SME-9, BL-391). Planned: the starter rule set (SME-10, BL-392); a rule-readiness report and go-live check (BL-390) |

## Identity resolution

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-6 | The people who hold `identity-resolution-officer`: at least two senior student-records staff, not IAM administrators (SME-4) | Registry process owner | Before identity merges are used | Nobody holds the role, so no merge can be decided | Built: each case needs two different people (BL-353). The number of holders is not checked |
| A-7 | How its IAM handles a merged account: binding it to the survivor, or ending it at once, and telling the student which account to use (SME-5, F-SIS-IAM-01) | IAM owner | Before identity merges are used | The ledger items wait as manual tasks for the IAM target | Planned: the `rebind` and `ended`/`merged` instructions (BL-357) |
| A-14 | Its lawful-basis assessment for resolving duplicate records, and a line in the student privacy notice saying that duplicate records are merged and how a student can query a merge | DPO | Before identity merges are used | Not applicable | Not enforced |

## Reasonable adjustments

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-8 | The people who hold `adjustment-approver`: the head of the disability service, or disability advisers with delegated authority (SME-6). The role also decides early withdrawals of manual, migrated and legacy adjustments (SME-11) | Head of disability services | Before the manual path is enabled, before migrated adjustments are released, or before any case-less adjustment needs to be withdrawn early | Nobody holds the role, so no manual adjustment is approved, no migration batch is released, and no case-less adjustment is withdrawn early (it stays in force until its end date or the end of the enrolment) | Built: the role, `adjustment:approve-manual` (BL-378) and `adjustment:approve-withdrawal` (BL-408); release with BL-379 |
| A-9 | The people who hold `adjustment-proposer`, if disability-service administrators outside registry will enter manual adjustments (SME-6) | Head of disability services | Before the manual path is enabled | Only `registry-administrator` may propose | Built (BL-378) |
| A-10 | Which route records adjustments: the wellbeing module, or the manual path (`adjustments.manual-proposals.enabled`), or both (SME-7) | Head of disability services; academic registrar | Before go-live | The manual path is off | Planned: the go-live check fails when a tenant has neither a registered wellbeing service client nor the flag on |
| A-11 | Any manual reason codes beyond the four seeded, none of which may describe a condition (SME-7) | Head of disability services | Before the manual path is enabled | The four seed codes | The value set validates every code |
| A-12 | For each migrated adjustment batch: the legacy system's report, its reference and its count, recorded in the cut-over plan (SME-8) | Data migration lead | Before a batch is released | Migrated adjustments apply to late penalties and board indicators, but are not sent to the VLE or exams | Built (BL-379): `POST /adjustment-migration-batches/:batchId/release` refuses a count that does not match (409 `migration-count-mismatch`) and requires `reconciliationReference`, recorded in the audit row; the importer prints the batch id |
| A-15 | For the notice a student receives when an adjustment is withdrawn early: the disability service's contact (address or portal page) and the review route to name, normally the disability service and then the complaints procedure. Optionally, a line in its withdrawal-from-study letter saying that support arrangements end with the enrolment (SME-15) | Head of disability services | Before go-live | The notice is still sent, naming "your disability service" and "the complaints procedure in your student handbook" | Planned (BL-412): the template uses the tenant's contact when set |
| A-16 | The people who hold `conferment-authority`: the officer who confers awards under the institution's regulations, normally the Academic Registrar or a Senate delegate (BP-06 pre-review G5) | Academic Registrar | Before any award is conferred | Only registry administrators may confer; tenant administrators may not | Built: the role, and `award:confer` no longer held by `tenant-administrator` (BL-279) |
| A-17 | Whether the institution holds a UKVI Student sponsor licence (`ukvi.holdsSponsorLicence`), and its right-to-study scope (`rightToStudy.scope`: `all` or `sponsored`; `none` only without a licence) (D-17, institution-confirmations pre-review F-5) | Head of UKVI compliance | Before initial registration opens | Treated as a licence holder: scope `all`, every entrant checked; `none` is refused and a stored `none` is ignored | Built (BL-182); British and Irish citizens are exempt through the `rightToStudyExempt` flag on their nationality codes |

## From the delegate reviews (2026-11-28)

The AI nominated reviewer's reviews of 2026-11-28 (in [delegate-reviews/](../business-processes/delegate-reviews/)) found these facts that only an institution holds. Each keeps the reviewer's safe default; where two reviews named the same fact it appears once. The source ID in each row (N-A, L) is the record's own. None is enforced yet unless the row says so; the engineering work is in the backlog.

### Curriculum, engagement, support and assessment (BP-03 to BP-05)

From the [delegate reviews](../business-processes/delegate-reviews/review-bp-04-001-006.md) of this area.

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-23 | EC decision body (officer or panel); panel number, voting rule, whether panels see names | Academic Registrar | Before go-live | Delegated officer; panel unavailable until BL-173 | Not enforced |
| A-24 | EC review or appeal body and notice wording (OIA, SPSO or NIPSO) | Academic Registrar | Before go-live | Notice names the institution's complaints page only | Not enforced |
| A-25 | EC evidence and narrative retention period | DPO | Before go-live | Kept, restricted, no disposal | Not enforced |
| A-26 | Holders of research-supervisor, minimum supervisory team rule | PGR Director | Before go-live | Nobody; approval needs >=1 principal supervisor | Not enforced |
| A-27 | What the HR feed supplies for supervisor eligibility | HR owner | Before go-live | No HR data assumed; eligibility needs a recorded result | Not enforced |
| A-28 | Late-withdrawal rule when marks/submissions/entries exist | Academic Registrar | Before go-live | Refuse and route to records governance | Not enforced |
| A-29 | Correction authority matrix by error category | Academic Registrar | Before go-live | Every correction needs a second person; academic judgement refused | Not enforced |
| A-30 | Board terms of reference and external-examiner appointments | Academic standards committee | Before go-live | Ratification refused until quorum and sign-off recorded | Not enforced |
| A-31 | Academic engagement policy thresholds vs Sponsorship duties 10/2026 | UKVI compliance lead | Before go-live | Policy cannot be approved beyond 60 days (30 remote) | Not enforced |

### Admissions, awards and statutory returns (BP-01, BP-06, BP-07)

From the [delegate reviews](../business-processes/delegate-reviews/review-bp-06-001-006.md) of this area.

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-32 | Authority that revokes or amends an awarded qualification | Academic Registrar | Before go-live | Nobody can amend; correction case refused | Not enforced |
| A-33 | Attempt limits and referral/resit terminology (add to A-2) | Academic Registrar | Before go-live | No plan beyond the limit; student listed for board | Not enforced |
| A-34 | Graduation debt-hold policy | Academic Registrar | Before go-live | No hold | Not enforced |
| A-35 | Certificate and HEAR content: awarding body, signatories, crest; HEDD | Registry documents lead | Before go-live | Neutral template; no HEDD | Not enforced |
| A-36 | Owner of thesis restriction review | PGR Director | Before go-live | Restriction kept until reviewed | Not enforced |

### Registration and status (BP-02)

From the [delegate reviews](../business-processes/delegate-reviews/review-bp-02-001-005.md) of this area.

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-37 | Entrants needing identity verification and methods | Academic Registrar | Before go-live | Verified identity check or passport right-to-study check for every new entrant | Not enforced |

### Identity, rights, retention and the evidence boundary (BP-08)

From the [BP-08 review](../business-processes/delegate-reviews/review-bp-08-001-006.md) (L-1 to L-7) and the [evidence-boundary review](../business-processes/delegate-reviews/review-evidence-boundary.md) (L-8 to L-11).

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-38 | Retention period and trigger event per record class, from the institution's adoption of the Jisc HE retention schedule (L-1) | Records Manager | Before go-live | No disposal plan is prepared: the product keeps everything rather than guess a period | Not enforced |
| A-39 | The data-protection casework store that holds disclosure bundles, redactions and correspondence (L-2) | DPO | Before go-live | Bundles are assembled outside the SRS; the SRS holds the case and manifest only | Not enforced |
| A-40 | How long rights-request cases are kept (L-3) | DPO | Before go-live | 6 years after closure (P-3) | Not enforced |
| A-41 | At least two holders of the role that approves disposal (`dpo`, or `records-manager` if P-2 is adopted), and who reviews the DPO's own actions (L-4) | DPO | Before go-live | Disposal cannot be approved with one holder (fails closed) | Not enforced |
| A-42 | Which public-records regime applies (PRSA 2011 records management plan, NI public records, none) (L-5) | Records Manager | Before go-live | None assumed; the archive selection step stays manual | Not enforced |
| A-43 | Where audit seal hashes are anchored, and the verification cadence (L-6) | Information Security Lead | Before go-live | Daily verification once C9 is built; anchor in the platform log stack | Not enforced |
| A-44 | Whether DP complaints are handled in the SRS or the institution's complaints system, and the contact named to complainants (L-7) | DPO | Before go-live | Recorded in the SRS with a 30-day acknowledgement deadline once C8 is built | Not enforced |
| A-45 | The Art. 6 and Art. 9 conditions it relies on for statutory sensitive fields, in its appropriate policy document (DPA 2018 Sch. 1 Part 4), and the privacy-notice wording (L-8) | DPO | Before go-live | Fields are collected with "information refused" always offered, and not used for any purpose beyond the statutory return and equality monitoring | Not enforced |
| A-46 | How long a full inbound application payload is kept after the cycle's final decision (L-9) | DPO; Head of Admissions | Before go-live | 12 months after the final decision, unless a hold or open complaint applies; the hash is kept | Not enforced |
| A-47 | How long submitted statutory return payloads are kept (L-10) | DPO; Head of Planning | Before go-live | 6 years after the reference year closes, then hash and receipt only | Not enforced |
| A-48 | Staff guidance for free-text fields, and who checks samples (L-11) | DPO | Before go-live | The product's on-screen guidance (E-C2); no local sampling | Not enforced |

### Gap-closure confirmations (D-1 to D-46)

From the [institution-confirmations review](../business-processes/delegate-reviews/review-institution-confirmations.md) (N-A1 to N-A26).

| ID | What the institution supplies | Who | When | Safe default until then | How the product enforces it |
|---|---|---|---|---|---|
| A-49 | At least two holders of `status-case:decide` (registry officer grade), plus a deputy (D-1) (N-A1) | Academic registrar | Before status cases are used | Only `registry-administrator` holds it and the opener cannot decide; with one holder, cases they open wait | Not enforced |
| A-50 | Contacts named in the visa and funding notices: the international advice team and the student funding team (D-2) (N-A2) | Head of international compliance; student funding manager | Before go-live | Notices name "your international student advice team" and "your student funding team" | Not enforced |
| A-51 | Who decides fraud-based award revocation (D-4) (N-A3) | Academic registrar | Before any revocation | Revocation needs a decision by a different registry officer; fraud cases wait for that decision | Not enforced |
| A-52 | The UK GDPR Article 10 condition and appropriate policy document for fraud flags, and who holds the flag permission (D-6) (N-A4) | DPO; head of admissions | Before the fraud flag is used | Nobody holds the flag permission once BL-188 ships; until then, record it as a scope note | Not enforced |
| A-53 | Any published debt policy, if tuition debt is ever to have a consequence (D-8) (N-A5) | Director of finance | Before any hold is configured | `registration.financialHoldBlocks = none` | Not enforced |
| A-54 | The terms and conditions text and its version, given before acceptance (D-10) (N-A6) | Academic registrar | Before registration opens | Not enforced: the version stored is whatever `registrationTermsVersion` holds, so set it before registration opens | Not enforced |
| A-55 | Holders of `clearing:decide` and published Clearing criteria per programme (D-13) (N-A7) | Head of admissions | Before Clearing opens | Held by programme approvers and registry administrators; 48-hour verbal-offer hold | Not enforced |
| A-56 | Link agreements and test environments for UCAS, SMS, finance and IAM, and the named operator plus deputy for each manual file transfer (D-14) (N-A8) | Director of IT; each process owner | Before each link goes live | `manual-file` mode; `liveTrafficApproved` false | Not enforced |
| A-57 | The UCAS crosswalk confirmed each cycle before UCAS opens; near-miss policy per programme (D-15) (N-A9) | Head of admissions | Before each cycle | Placeholder crosswalk codes; confirmations not sent live | Not enforced |
| A-58 | CAS preparer and approver holders (at least two of each, all on the SMS user list), and the licence scope (D-16) (N-A10) | Authorising Officer | Before CAS are assigned | Approver must differ from preparer | Not enforced |
| A-59 | Who refers and who decides right-to-study ineligibility (D-17) (N-A11) | Head of UKVI compliance | Before registration opens | Registration is blocked until a check is completed | Not enforced |
| A-60 | Fee-status assessment policy and appeal route, by nation of the provider (D-18) (N-A12) | Director of finance; head of admissions | Before offers are made | Reassessment decided by a different finance administrator; no tuition hold | Not enforced |
| A-61 | Alumni email policy and any longer grace period (D-19) (N-A13) | Director of IT | Before the first leavers | 30 days withdrawn, 90 graduated (or the sme-decision-maker's default) | Not enforced |
| A-62 | Signing-key custody: owner, OpenBao transit operator, yearly rotation, written compromise procedure, and template approval (D-20) (N-A14) | Academic registrar; head of IT security | Before any award document is issued | Once C3 ships: issuing refused in production without OpenBao transit | Not enforced |
| A-63 | Lawful basis for public verification, the privacy-notice wording, and whether it joins HEDD (D-21) (N-A15) | DPO | Before verification is enabled | Facts disclosed only to a holder of the code; IP stored as HMAC only | Not enforced |
| A-64 | The master system for each curriculum object type, and who approves corrections that affect students (D-22) (N-A16) | Head of quality | Before curriculum import is enabled | As the sme-decision-maker decides; proposed fail-closed | Not enforced |
| A-65 | Timetabling system and export, uploader, which programmes block on clashes, and the reconciliation SLA (D-24 to D-26) (N-A17) | Head of timetabling | Before selection windows open | Advisory clashes, tolerance 0, staleness flag at 168 hours | Not enforced |
| A-66 | Subject areas (HECoS-aligned) and the bounds per combination and year (D-27) (N-A18) | Head of quality | Before joint-honours rules are used | Rules evaluated only when configured | Not enforced |
| A-67 | Selection window dates per cohort, resubmission period, and allocation priority tiers (D-29, D-30) (N-A19) | Academic registrar | Before selection opens | `when-configured`; late submission by registry only | Not enforced |
| A-68 | Allowed study intensities and the fee recalculation rule for a change of intensity (D-31) (N-A20) | Academic registrar; finance | Before intensity changes are used | 25% SLC warning and UKVI check; no fee recalculation sent | Not enforced |
| A-69 | RPL credit cap and whether final-stage credit may be recognised (D-32) (N-A21) | Head of quality | Before RPL is recorded | No cap enforced; warn-only once built | Not enforced |
| A-70 | IAM provisioning of applicant, guest and examiner accounts with `srs_person_id`; federation membership; the HR feed for staff and `research-supervisor` (D-38, D-40) (N-A22) | Director of IT | Before go-live | Accounts as provisioned by hand; 90-day applicant and 30-day examiner ends are not swept until N2 | Not enforced |
| A-71 | Whether a CRM rather than the SRS portal is the applicant channel (D-39) (N-A23) | Head of admissions | Before applications open | SRS portal on | Not enforced |
| A-72 | Holders of `ec-decision-maker` and `ec-case-officer` (different people), and whether a panel is used (D-41, BL-174) (N-A24) | Process owner for BP-04-005 | Before EC claims are decided | Nobody holds the roles, so claims are recorded but not decided | Not enforced |
| A-73 | The bank-holiday division of the provider's nation (`calendar.division`) (D-42) (N-A25) | Head of UKVI compliance | Before go-live | England and Wales | Not enforced |
| A-74 | The institution's named reviewers for each register role, and its ratifiers for the AI delegate reviews (D-44, D-45) (N-A26) | Academic registrar; pro vice-chancellor (education) | Before any process page is marked Approved | Delegate outcomes recorded as AI delegate reviews, not approvals | Not enforced |
