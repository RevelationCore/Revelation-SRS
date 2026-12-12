# Delegate dry run 1: registry manager, Journey B (registry operational review)

| Item | Detail |
|---|---|
| Date | 2026-11-28, 18:41 to 18:51 GMT |
| App version | commit `bda94fe` (branch `phase-1-security-isolation`); the demo data was reset at about 18:42, **before** the BL-516 fix (`e603b4b`, committed 18:50:50) |
| Profile | Registry manager at a mid-sized English university. Uses web apps every day, is not a developer, and does not read code or stack traces |
| Pack and journey | [TRY.md](../../../TRY.md), then the [appraisal pack](../README.md), Journey B "Registry operational review", persona `registry` |
| Environment | The shared local evaluation stack (`pnpm evaluate`, scenario `module-selection`, "S3 — Module Selection Peak", data v0023, demo date 14 November 2025). Headless Chromium driven by Playwright at 1366×900. macOS, OrbStack |
| Evidence | Screenshots `s1-*.png` in the session scratchpad (not committed) |

> AI delegate evaluation under the product owner's delegation, following the evaluator pack as a newcomer would. It is not a session with an independent human evaluator.

## Summary

- **Journey B: completed, through the "explain why no decision is available" route.** I could state one enrolled student's enrolment (2025-26, full-time, BSc Psychology, Enrolled) and module position (one module Withdrawn, one Registered). Every staff queue for module work was empty, so there was nothing eligible to decide. Profile confidence: 3/5. The empty queues were stated clearly, but the scenario is called "Module Selection Peak", so I was unsure whether "nothing pending" was the intended state or missing data.
- **Time:** about 10 minutes of session wall-clock, including a 62-second reset. Several minutes of that went on my browser automation, not on the evaluator's task; a person would take roughly 15 to 20 minutes.
- **Findings:** 0 Blocker, 2 Major, 5 Minor, 4 Observation.

## Step log

| # | Instruction (from the pack) | What happened | Time | Result |
|---|---|---|---|---|
| 1 | Read TRY.md and the pack's five-minute orientation | Clear and short. The pack says to choose one journey and confirm the Demo/Alpha banner and scenario | 1 min | Pass |
| 2 | Clean start: `pnpm evaluate:status`, then `pnpm evaluate:reset` | Status passed after 31 s. Reset succeeded in 62 s (11/11 validations), but printed "KEYCLOAK_ADMIN_URL not set — skipping persona provisioning" | 1.5 min | Pass, with a warning (F1-09) |
| 3 | Open the admin console at <http://localhost:5173> and sign in as `registry` / `Demo-2026!` | The login page lists all demo accounts with their roles and the password, which is helpful. "Sign in with institutional account" goes to Keycloak and then the dashboard | 0.5 min | Pass |
| 4 | Confirm the Demo/Alpha banner and scenario | After sign-in the banner shows "ALPHA DEMO · S3 — Module Selection Peak · Scenario: module-selection · Data v0023 · Demo date: 14 November 2025 · Data resets every 24 hours". The login page itself has no banner | 0.2 min | Pass (F1-10, F1-11) |
| 5 | Goal: find an enrolled student | First try: the dashboard's "Quick student search". Typing `SN0000271`, `Norwick`, `Alice` or `Smith` and pressing View (or Enter) does nothing: no navigation, no message. I went to **Students** in the sidebar instead, where search and the "Enrolled student" filter work | 2 min | Workaround (F1-01) |
| 6 | Understand the authoritative record | SN0000271 "DEMO - Lyrath Norwick". The Identity tab shows lifecycle status "Enrolled student". The Enrolments tab shows 2025-26 · Full-time · BSc Psychology · Enrolled; fee status not recorded. The Registrations tab shows EC301 International Trade (Autumn, Withdrawn, 2025-09-23) and LW301 Public Law (Spring, Registered, 2026-01-20) | 2 min | Pass, with data doubts (F1-04, F1-05) |
| 7 | Find whether module work is waiting for staff | **Tasks**: "No tasks found." **Module selection**: "No proposals found.", with the filter defaulting to *Waitlisted* although the heading says "awaiting … approval decision"; *Submitted* and *All* also empty. **Registration requests**: "No pending requests." **Credit & exception approvals**: 0 and 0. **Selection windows**: none configured. The dashboard's "Pending tasks" tile shows "—" | 2 min | Pass: no decision available (F1-02, F1-03) |
| 8 | Check the decision authority and consequence (feedback prompt 2) | On the Registrations tab, "Withdraw" turns into an inline "Withdraw? Confirm / Cancel". It asks for no reason and says nothing about the consequences (fees, credit, visa, HESA). I did not confirm. "Complete" is not explained either | 1 min | Observation (F1-06) |
| 9 | Recovery (feedback prompt 3), and checking the capability matrix | Sidebar navigation and the browser Back button recovered every wrong route. The banner's "Known limitations" link opens the GitHub `main` copy of the capability matrix in a new tab | 0.5 min | Pass (F1-07) |

## Findings

| ID | Step | Severity | Where | What happened | Evidence | Suggested change |
|---|---|---|---|---|---|---|
| F1-01 | 5 | Major | Product | The dashboard's "Quick student search", the first search box a registry user sees, silently does nothing for a student number or a name | `s1-08-search-SN.png`. The handler is a stub ("Stub — full search wired in Stage 5a") in `apps/admin/src/pages/DashboardPage.tsx` | Wire it to the student search, or remove it until it works. Its placeholder `STU-0001` also doesn't match the real number format `SN0000271` |
| F1-02 | 7 | Major | Pack and data | Journey B's completion condition expects either a decision or an explanation of why none exists. In `module-selection` no proposals, registration requests, tasks or exception approvals are seeded, so the "decide" half of the journey can't be exercised. The pack doesn't say which student to look at. The scenario does have story students (SN0000002 has a "waitlisted" Spring module, SN0000003 has an "override"), but a newcomer has no way to know that | `s1-06-*`, `s1-07-*`, `s1-10-SN000000*.png` | Seed at least one submitted proposal and one pending registration request in `module-selection`, and have the pack name a starting student (for example "start from SN0000002") |
| F1-03 | 7 | Minor | Product | The Module selection proposals list defaults to the "Waitlisted" filter, while its heading says "Proposals awaiting a programme or teaching-unit approval decision" | `s1-07-proposals-default.png` | Default to "Submitted" (the items that need a decision) |
| F1-04 | 6 | Minor | Data | A BSc Psychology student is registered on Law and Economics modules (EC301, LW301), and a Spring registration is dated 2026-01-20, after the 14 November 2025 demo date. A registry manager reads this as wrong data | `s1-05-Registrations.png` | Generate modules from the student's programme, and keep registration dates on or before the demo date |
| F1-05 | 6 | Minor | Product | Raw lowercase status codes ("waitlisted", "override") appear next to proper labels ("Registered", "Withdrawn"). Waitlisted and override rows have no actions and no explanation | `s1-10-SN0000002.png`, `s1-10-SN0000003.png` | Map the codes to value-set labels, and say what happens next for a waitlisted registration |
| F1-06 | 8 | Observation | Product | Staff "Withdraw" on a module registration is a two-click inline confirmation with no reason field and no consequence statement | `s1-11-withdraw-click.png` | Use a dialog that states the effect and asks for a reason (feedback prompt 2) |
| F1-07 | 9 | Minor | Product | "Known limitations" opens the GitHub `main` copy of the capability matrix, not the version that matches the running build, and needs internet access | `s1-12-known-limitations.png` | Link to the matrix for the running commit, or serve it locally |
| F1-08 | 6 | Minor | Product | The Identity tab shows "Updated 9/23/2025", a US date format in a UK product. Other dates on the page use ISO or UK formats | `s1-04-student-detail.png` | Use en-GB formatting throughout |
| F1-09 | 2 | Observation | Environment | Reset printed "KEYCLOAK_ADMIN_URL not set — skipping persona provisioning". The personas still worked because they had been provisioned earlier, but a newcomer can't tell whether this matters | `s1-reset.log` | Say whether the warning is expected on reset, or set the variable in `.env.example` |
| F1-10 | 4 | Observation | Product | The pack says to confirm that "both applications show a Demo/Alpha context banner"; the banner only appears after sign-in | `s1-01-landing.png` | Show the banner on the login page too, or reword the pack |
| F1-11 | 4 | Observation | Product | The banner says "Data resets every 24 hours", but `pnpm evaluate:status` says "Next reset: not scheduled" | `s1-02-after-login.png`, status output | Make the banner reflect the real reset schedule |

## Feedback-template answers (as the profile)

- **Which information did you treat as authoritative?** The Enrolments tab (programme, year, mode, status) and the Registrations tab, because they carry status and dates. The Identity tab's "Lifecycle status" agreed with them.
- **Were decision authority and consequence clear?** No. Withdraw is offered with no statement of its effect or of who may use it.
- **Could you recover after a wrong route?** Yes, easily.
- **What would you need before deciding in a real institution?** The student's programme diet and rules, the request's reason and history, any fee or visa implications, and who else must approve.

## BL-516 note

This session used only the admin console, which showed 1,000 students in the data loaded before the fix. Searching the Students list for "Alice" or "Bob" returned "No students found", so the portal personas could not be cross-checked from the staff side. That is not the BL-516 404 itself. Session 2 covers BL-516.

## Questions the profile would ask the facilitator

1. Is "no pending requests" the intended state of "Module Selection Peak", or should I be seeing a queue?
2. Which student should I look at? Is there a story student?
3. Is "Withdraw" on this tab safe to try, and will the reset undo it?
4. What does "Complete" on a module registration mean?

## Still needs real evaluators

- Whether a real registry manager trusts the student-detail tabs as the authoritative record, and finds the 15-tab layout workable. That is a judgement and trust question, which a delegate cannot answer.
- The time a real person takes, and where they hesitate. The times above are delegate wall-clock times.
- Feedback prompt 4 ("what would you need before deciding"), answered from real institutional practice.
