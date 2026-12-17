# Delegate dry run 2: student-experience lead, Journey A (student module choice)

| Item | Detail |
|---|---|
| Date | 2026-11-28. Attempt 1 ran 18:51 to 18:54 GMT; attempt 2 ran 18:57 to 19:00 GMT |
| App version | Commit `e603b4b` (includes the BL-516 fix) for both attempts. Attempt 1 ran on services started at 13:13, before the fix, with demo data reset after the fix. Attempt 2 ran on services freshly restarted by `pnpm evaluate` in session 3 |
| Profile | Student-experience lead at a UK university, evaluating the student portal journeys. Comfortable with web apps; not a developer |
| Pack and journey | [TRY.md](../../../TRY.md), then the [appraisal pack](../README.md), Journey A "Student module choice", persona `alice.demo` (with a look at `bob.demo`) |
| Environment | The shared local evaluation stack, scenario `module-selection` ("S3 — Module Selection Peak", data v0023, demo date 14 November 2025). Headless Chromium driven by Playwright at 1366×900 |
| Evidence | Screenshots `s2-*.png` (attempt 1) and `s2b-*.png` (attempt 2) in the session scratchpad (not committed) |

> AI delegate evaluation under the product owner's delegation, following the evaluator pack as a newcomer would. It is not a session with an independent human evaluator.

## Summary

- **Attempt 1: not completed. The environment prevented appraisal.** Both `alice.demo` and `bob.demo` signed in, but the dashboard and profile showed "An error occurred. Student '…' not found" (HTTP 404, BL-516). "My modules" and "Timetable" showed a loading spinner forever. A `pnpm evaluate:reset` run **after** the BL-516 fix did **not** clear this, because the API services had been started before the fix.
- **Attempt 2, after a full `pnpm evaluate` restart: completed.** Alice's record loaded, and through "Add module" a registration request was "awaiting staff approval before it takes effect". The pack's other route, "Module selection" (a selection proposal), failed with an internal error message. Profile confidence: 3/5.
- **Time:** about 3 minutes for attempt 1 and about 2 minutes for attempt 2 (delegate wall-clock; a person would need 15 to 25 minutes).
- **Findings:** 1 Blocker, 3 Major, 4 Minor, 3 Observation.

## Step log

| # | Instruction (from the pack) | What happened | Time | Result |
|---|---|---|---|---|
| 1 | Clean start: `pnpm evaluate:reset` (after the BL-516 fix landed) | 63 s. The reset printed "Retired demo tenant "DEMO" (6d225e7a-…) … Created demo tenant "DEMO" (00000000-…-0001)", and validation passed 11/11 | 1 min | Pass |
| 2 | Open the portal at <http://localhost:5174> and sign in as `alice.demo` / `Demo-2026!` | The login page lists Alice, Bob and Carol with story cards. Alice's card says "Full-time Year 1 BSc Computer Science student. All module registrations confirmed, marks submitted and ratified, progressed to Year 2", which doesn't match a module-*choice* journey | 0.5 min | Pass (F2-07) |
| 3 | Confirm the banner and scenario | "ALPHA DEMO · S3 — Module Selection Peak · Scenario: module-selection" | — | Pass |
| 4 | Begin at the dashboard | **Attempt 1:** "An error occurred. Student 'd4450eea-…' not found", with student number, programme and status all "—". | 0.5 min | **Blocked** (F2-01) |
| 5 | Find current modules | **Attempt 1:** "My modules" and "Timetable" showed a spinner, still there after 15 s. "Enrolments" said "No results found." "Registration" said "There is nothing for you to register for at the moment." `bob.demo` showed the same 404 | 1.5 min | **Blocked** (F2-01, F2-02) |
| — | *Facilitator action* | Session 3 stopped the stack and ran a fresh `pnpm evaluate` (ready in 108.8 s). The person row existed in the new tenant; the long-running API had been the problem | — | — |
| 6 | Attempt 2: dashboard | SN0000001, "DEMO - MEng Computer Science", Enrolled, 2025-26 | 0.2 min | Pass |
| 7 | Understand current modules | "My modules": CS103 Computer Systems (Autumn, 20 credits, Registered) and CS104 Discrete Mathematics (Spring, 20 credits, Registered). That is 40 credits for a full-time year. The Timetable page is clear, with lectures and seminar options | 0.5 min | Pass (F2-08) |
| 8 | Try the "Module selection" route (prepare a selection proposal) | Chose a period (Spring) and pressed "Start module selection". Got the alert "An error occurred. No programme rule set is configured for this enrolment's programme" (HTTP 422). The scenario's rule set is on BSc Computer Science; Alice is on the MEng | 0.5 min | Fail (F2-03) |
| 9 | Try the "Add module" route | A flat list of every Autumn module in the institution, including Law, History and level-7 modules, with "Capacity 30" but no places remaining and no way to change the period. Chose CS101 Introduction to Programming. The inline prompt asked "Register for this module? Confirm / Cancel" | 0.5 min | Pass, with confusion (F2-04, F2-05) |
| 10 | Completion condition: a request is visibly pending | "Registration request submitted. It is awaiting staff approval before it takes effect." A "Pending requests" card says "Awaiting personal tutor or registry approval", but the card shows only "Registration request · Submitted 28 Nov 2026", not the module name | 0.3 min | **Pass** (F2-06) |
| 11 | *Facilitator cross-check, outside the profile:* is the request decidable by staff? | As `registry`, the request appeared under Registration requests, but showed raw UUIDs for enrolment and module, with Approve and Reject buttons. After I approved it, Alice's "My modules" showed CS101 as Registered, dated 28 Nov 2026 (the real date, not the demo date). Alice received no notification | 0.5 min | Works end to end (see dry run 1, Journey B) |
| 12 | `bob.demo`, attempt 2 | Dashboard OK: SN0000002, BSc Mathematics. "My modules" shows CS202 Database Systems with the raw status "waitlisted" and no explanation or position | 0.3 min | Observation (F2-09) |

## Findings

| ID | Step | Severity | Where | What happened | Evidence | Suggested change |
|---|---|---|---|---|---|---|
| F2-01 | 4–5 | Blocker | Environment and product (BL-516) | Every portal persona got "Student '…' not found" (404). A post-fix `pnpm evaluate:reset` did **not** clear it while the API processes started before the fix were still running. Only a full stop and `pnpm evaluate` cleared it | `s2-02-dashboard.png`, `s2-05-bob-dashboard.png`; after the restart, `s3-alice-dashboard.png` | When closing BL-516, tell evaluators of an already-running stack to stop and start, not only reset. Consider having reset check that the API's tenant matches the personas' tenant |
| F2-02 | 5 | Major | Product | When the student lookup fails, "My modules" and "Timetable" spin forever. There is no error and no empty state, so a student can't tell "no modules" from "broken" | `s2-04-modules-15s.png`, `s2-04-timetable-15s.png` | Time out to an error or empty-state message |
| F2-03 | 8 | Major | Data and product | The pack's own goal ("prepare a selection proposal") fails for the named persona. The scenario's rule set is on BSc Computer Science, but Alice is on the MEng. The message is internal jargon ("programme rule set … this enrolment's programme"), with no next step for a student | `s2b-03-selection-started.png` | Put the rule set on Alice's programme (or move Alice to BSc CS). Rewrite the message for students: "Module choices for your programme aren't open online yet. Contact …" |
| F2-04 | 9 | Major | Product | "Add module" lists every module in the institution for the period (other subjects, and level 7 offered to a first-year student). The period is fixed to Autumn with no selector, and "Capacity" shows the total, not places left | `s2b-04-add-module.png` | Filter by programme and level, or label modules as optional or out of programme. Add a period choice. Show places remaining |
| F2-05 | 9 | Minor | Product | The confirmation says "Register for this module?", but the result is a *request* awaiting approval. The pack itself warns that "a request is not the same as an effective registration" | `s2b-05-add-click.png` | Say "Request this module? Staff approval is needed before it takes effect." |
| F2-06 | 10 | Minor | Product | The pending-request card doesn't name the module. It shows the real date (28 Nov 2026) while the banner says the demo date is 14 November 2025 | `s2b-06-after-confirm.png` | Show the module code and title. Use demo-clock dates in the demo |
| F2-07 | 2 | Minor | Data | The login story cards contradict the scenario. Alice is "BSc Computer Science … progressed to Year 2", but the record says MEng, Year 1, choosing modules. Bob is "Intermitting", but the record shows him Enrolled on BSc Mathematics with Computer Science modules | `s2-01-landing.png`, `s2b-12-bob-My_modules.png` | Generate the cards from the loaded scenario, or make them scenario-neutral |
| F2-08 | 7 | Observation | Data | A full-time student holds 40 credits for the year. No warning or credit total appears on "My modules" | `s2b-01-My_modules.png` | Show the credit total against the expected 120 |
| F2-09 | 12 | Minor | Product | A raw "waitlisted" status (lowercase code) with no explanation of what waitlisting means, the student's position or what happens next. The pack names this as a known limitation for ranked windows, but the student sees no explanation | `s2b-12-bob-My_modules.png` | Use the value-set label and a one-line explanation |
| F2-10 | 11 | Observation | Product | No notification reached the student when the request was approved | `s2b-11-alice-after-approval.png` | Notify on decision, or say in the pack that no notification is sent |
| F2-11 | 8 | Observation | Product (accessibility) | The "My modules" back control is a `<button>` nested in a link (`link "My modules" > button "My modules"`), which is nested interactive content | ARIA snapshot in step 8 | Use a single link |

## Feedback-template answers (as the profile, attempt 2)

1. **What status is the module choice in?** A request awaiting personal tutor or registry approval, not yet a registration.
2. **What must another person do next?** A personal tutor or registry must approve it. I'm not told who, or how long it will take.
3. **Hardest rule, term or message?** "No programme rule set is configured for this enrolment's programme."
4. **Confidence (1–5):** 3. The request is visibly pending, but I couldn't tell whether "Add module" or "Module selection" was the intended route, and the list of modules gave no guidance.

## BL-516 note

- **Seen:** yes, the 404 for both `alice.demo` and `bob.demo` in attempt 1.
- **A reset after the fix:** did **not** clear it on a stack whose services were started before the fix (13:13). The person row was present in the new tenant (facilitator check), so the running API was still resolving the old tenant.
- **A full `pnpm evaluate:stop` then `pnpm evaluate`** (in session 3) cleared it. Both personas then loaded, and a later reset on the restarted stack kept working.

## Questions the profile would ask the facilitator

1. Which is the intended route: "Module selection" or "Add module"? What is the difference for a student?
2. Should a first-year student really be able to request a level-7 Law module?
3. Who is my personal tutor, and how will I hear about the decision?
4. Is "waitlisted" something I can act on?

## Still needs real evaluators

- Whether real students understand "request" versus "registration", and trust the pending state. That is a comprehension and trust question.
- Assistive-technology use of the portal journey, such as screen readers and keyboard-only use. The delegate saw only the ARIA tree.
- Whether the "Add module" catalogue is usable at the scale of a real institution. That needs real students with real programme diets.
