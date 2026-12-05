# Assistive-technology testing, AI delegate run (BL-104)

> Date: 2026-11-28
> App version: commit `90956d9` (branch `phase-1-security-isolation`), the shared evaluation stack, scenario `module-selection` (S3, data v0023).
> Journeys: the seven in the [accessibility pre-review](../../business-processes/pre-reviews/pre-review-accessibility.md#test-plan-for-bl-104-manual-assistive-technology-testing): J1 student record, J2 exam-board authority, J3 module approval, J4 sign-in, J5 results, J6 exceptional circumstances, J7 adjustment request.
> Tools: Playwright 1.65.1 driving Chromium 159.0.8154.6 (headless), Chrome DevTools Protocol `Accessibility` domain, `locator.ariaSnapshot()`, @axe-core/playwright 4.14.0 (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`), macOS 26.6.2.
> VoiceOver: **not driven.** VoiceOver is installed, but "Allow VoiceOver to be controlled with AppleScript" is off on this machine (`SCREnableAppleScript` is not set). Turning it on, and starting VoiceOver, would change system settings and speak on a shared desktop, so it was left alone.
> Personas: `registry` and `chair` (admin), `alice.demo` and `bob.demo` (portal).
>
> AI delegate assistive-technology testing under the product owner's delegation. Observed results come from the accessibility tree, keyboard and visual checks of the live app; inferred results are marked. It is not testing by people who use assistive technology, and does not replace it.

## Summary

- Most of the pre-review's code findings hold on the live app: generic page titles and no route-change announcement, the admin's 96 px content column at 320 px, the portal's non-modal mobile menu, field borders at 1.48:1, unlinked hints, placeholder-only labels and messages without live regions.
- New, from running the journeys: focus drops to the page body whenever an inline edit, decision or submit replaces the control the user was on. The New enrolment dialog cannot be read at 400% zoom. The portal's Results page shows "Loading…" forever for a student with no enrolment.
- Some things work well: the Radix tabs and dialog, the skip link, the Keycloak labels and its error live region, paste into the sign-in fields, reduced motion, and the `Problem` alert component.
- **On the shared stack, the student journeys were blocked by data.** `alice.demo` and `bob.demo` get 404 "Person … not found" responses. J5 to J7 were run on the live portal UI with the API answers stubbed in the browser, which also kept test submissions out of shared data.
- **Findings: 27.** By severity: 0 Blocker, 11 Major, 12 Minor, 4 Observation. By kind: 24 observed, 3 inferred.

## Results by journey

Kinds: **O** = observed, **I** = inferred (not observed), **S** = observed on the live UI with stubbed API answers.

### J1 Student record update (admin, `registry`)

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Search the students | Labelled field; the result count is announced | Field is named only by its placeholder "Name or student number…". The table has column headers (`scope=col`) but no caption. No result count is announced. Every row's link is named "View →". | O | Fail (F-19, F-21, F-22) |
| Open the record | Title and `h1` announced | Title stays "Revelation SRS — Administration". Focus is on `body`. The `h1` "DEMO - Lyrath Norwick" is present but not announced. | O | Fail (F-01) |
| Tabs, arrow keys | "tab, selected, n of m" | Right/Left/Home/End move and select (automatic activation). `aria-selected` is set. There are 15 tabs in one tablist, and Tab moves into the panel. | O (tree); I (speech) | Pass |
| Identity edit, invalid email | Error announced and linked to its field | Native validation blocked submit and focused the field with Chrome's message. No `aria-invalid`. | O | Pass (browser) |
| Identity edit, server error | Error announced | **No server error.** A date of birth of 2099-01-01 was accepted and saved (it was restored to 1989-08-20 straight away). On Edit and on Save, focus fell to `body`. | O | Fail (F-06); functional defect noted |
| New enrolment dialog | Focus moves in, is contained, Escape closes, focus returns | Focus moves to the first field ("Mode of study"). Tab cycles the 8 controls. Escape closes and focus returns to "New enrolment". Named `dialog "New enrolment"`. | O | Pass |
| Dialog at 400% (320×225 CSS px) | Every field reachable and visible | Dialog top at −176 px, `overflow-y: visible`, no `max-height`. The title and "Mode of study" stay off-screen when focused, and "Fee band" and the buttons sit below the viewport. | O | Fail (F-03) |
| Record at 320 px | Content reflows | `main` starts at x = 224 and is 96 px wide. | O | Fail (F-02) |
| Text spacing (1.4.12) | No clipping | No clipped text on the record page. | O | Pass |
| Forced colours, reduced motion | State visible; no motion | Under forced colours every tab draws the same 2 px border, so the selected tab is not distinguishable (screenshot `fc-admin-student.png`). With reduced motion, 0 running animations. | O | Observation (F-24) |

### J2 Exam-board authority (admin, `chair`)

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Open board, Board authority tab | Named panel, labelled fields | `tabpanel "Board authority"`. Every field is labelled. "Conflict type" is free text, with the placeholder `personal-relationship`. | O | Pass, with notes |
| Required fields | Required state exposed | `required` is false and there is no `aria-required` on Conflict type, Required count or Attending count. The asterisk is `aria-hidden`. | O | Fail (F-07) |
| Declare conflict with invalid values | Specific error, announced, near the form | "An unexpected error occurred" appears in a plain `<p>` at the top of the tab, with no live region. Focus is on `body`. | O | Fail (F-05, F-06, F-15) |
| Record quorum, then decision and ratify | Quorum result spoken, not colour only | Not run. It would write governance records to a shared board, and the decision needs a data pack. The code shows the result is "Quorum met/not met" in a plain `<p>`, with text as well as colour. | I | Not run |
| Enrolment ID field (A-24) | Understandable | Asks for a raw enrolment UUID. | O | Observation (pre-review A-24 stands) |

### J3 Module approval (admin, `registry`)

The live data had no proposals (all statuses: "No proposals found.") and no curriculum publications. So the decision controls were rendered from one fictional proposal served by a stubbed list endpoint.

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Read the row | Student name and warnings conveyed | Row name "3f2a9c1e-… CS201Algorithms⚠ Submitted …". The first cell is an enrolment UUID, the code and title run together with no space, and the ⚠ has no text. | S | Fail (F-10, F-19) |
| Press Decide | Focus moves to the decision controls | Focus falls to `body` because the Decide button is removed. | S | Fail (F-06) |
| Reason field | Visible label | `textbox "Decision reason"`, named from the placeholder (CDP name source `placeholder`). | S | Fail (F-10) |
| Approve button | Text contrast 4.5:1 | White on #059669 at 12 px is 3.77:1. axe also reports `color-contrast` on a `.bg-primary-600` element in this state. | S | Fail (F-09) |
| Return with an error | Error announced | "A reason is required to record a decision." appears in a plain `<p>`. No live region. Focus stays on Return. | S | Fail (F-05) |
| Publications at 320 px | Reflow | Content column 96 px. | O | Fail (F-02) |

### J4 Sign in (portal and Keycloak)

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Portal sign-in page | One clear action | `h1`, then the button "Sign in with institutional account". axe clean. | O | Pass |
| Keycloak page | Language, labels, autocomplete | Title "Sign in to Revelation SRS". `<html>` has **no `lang`** (axe `html-has-lang`). Labels "Username or email" and "Password". `autocomplete` is `username` and `current-password`. The username field has initial focus. | O | Fail (F-12) |
| Paste the password | Paste allowed | The paste event is not cancelled. | O | Pass |
| Wrong password | Error announced and linked | "Invalid username or password." is in an `aria-live="polite"` region. The password field gets `aria-invalid="true"` but no `aria-describedby` to the error, and focus goes back to username. | O (tree); I (speech) | Minor (F-13) |
| Keycloak at 320 px | Reflow | No horizontal scroll. | O | Pass |
| MFA and OTP paste | Copyable code, paste works | The demo realm asks for no second factor, so this could not be run. | — | Not checked |
| After sign-in | Title and focus on the dashboard | Title "Revelation SRS — Student Portal". Focus on `body`. The dashboard shows an alert "Student '<uuid>' not found" (stack data). | O | Fail (F-01) |
| Skip link | First Tab, moves to content | The first Tab is "Skip to main content". After Enter, the next Tab lands on the first link in `main`. `main` has no `tabindex="-1"`. | O | Pass (Chrome); see F-26 |
| Phone menu (375 px) | Modal, focus in, Escape closes, focus returns | `aria-expanded` but no `aria-controls`. No dialog role. Focus stays on the menu button, and the next Tab goes to the page behind ("Known limitations", then the Quick links). The menu's own links come after about 8 more Tabs. Escape does not close it. `main` is not inert. | O | Fail (F-04) |
| Sign out target | At least 24 px | 66 × 16 px. | O | Minor (F-14) |

### J5 View results (portal)

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Live data (`alice.demo`, `bob.demo`) | Table or empty state | The enrolments call returns `[]` and the page stays on `status "Loading…"` forever (still loading after 15 s). | O | Fail (F-11) |
| Table (stubbed) | Named table, headers with cells | Column headers have `scope=col`. No caption or name. Cells read "CS101Programming Fundamentals", "68", "P". The result is a bare code, "P" or "F". | S | Fail (F-18, F-19, F-25) |
| Results at 320 px (stubbed) | Reflow, or a keyboard-scrollable table | A 306 px table in a 270 px `overflow-x:auto` wrapper that cannot be focused. | S | Fail (F-18) |
| Error state (stubbed 500 on each result) | Error announced | Shows "No published results are available yet." The error is reported as an empty state. | S | Fail (F-11) |
| axe | Floor | Clean. | O | Pass |

### J6 Exceptional circumstances claim (portal)

Live: "You must have an active enrolment to submit…" plus the alert "Person '<uuid>' not found", so there was no Submit claim button. The steps below used stubbed answers.

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Open the form | Focus moves to the form | Focus stays on the toggle, which is renamed "Cancel". | S | Fail (F-17) |
| Hint read with Description | Hint is the description | CDP: name "Description", description empty, `required=true`. The hint "Explain what happened…" is not linked. | S | Fail (F-07) |
| Submit empty | Error explains what to fill | Submit is `[disabled]` with no reason given. Tab skips it. | S | Fail (F-16) |
| Submit fails (422) | Specific error announced | `role="alert"` inserted with "Bad request". The API's detail ("The description is too short.") is not shown. | S | Partial (F-15) |
| Submit succeeds | Success announced; focus kept | A `role="status"` element is inserted already holding "Your exceptional circumstances claim has been submitted." The form is removed and focus falls to `body`. | S; I (announcement) | Fail (F-06, F-27) |
| Outcome card | Readable | `h2` "Exceptional circumstances— determined 20 Oct 2025" (no space before the dash). The outcome is shown as the text "upheld". The term and definition pairs read well. | S | Pass, with a note |
| Session timeout mid-entry (A-23) | Warning | Not run. The realm's idle timeout is 8 hours. | — | Not checked |

### J7 Request an adjustment (portal)

| Step | Expected | Observed | Kind | Result |
|---|---|---|---|---|
| Adjustments list | One control per action | "Request an adjustment" is a `<button>` inside an `<a>`: two nested interactive elements. | O | Fail (F-20) |
| Request form | Required announced, hint linked | The type select has `aria-required="true"` and a default value. The rationale hint is not linked (description empty). | O | Fail (F-07) |
| Submit (live, `alice.demo`) | — | The submit went to the API and came back with the alert "The service is unavailable; try again", which was announced (`role=alert`). Nothing was created. | O | Pass (alert) |
| Submit (stubbed), next page | "Request submitted" announced | Navigates to the case page. Title unchanged, focus on `body`. "Request submitted." is a plain `<p>` with no live region. Under the `h1` the type shows as the raw code "extra-time". | S | Fail (F-01, F-05, F-25) |
| Evidence upload | Labelled input; result heard | `button "File"`, still named only "File" after a file is chosen. Upload gives no success message. Each evidence row's buttons are named just "Download" and "Remove". | S; I (speech) | Minor (F-21, F-23) |
| File input focus (A-11 pattern) | Visible focus | The portal uses a native file input with the browser focus ring. A-11 is in the admin timetable page, which no journey covers. | O | Pass |

Welsh (A-12): not run. No Welsh language switch was offered on the journey pages.

## Findings

| ID | Journey, step | WCAG 2.2 | Severity | Kind | What happened | Expected | Evidence | Fix |
|---|---|---|---|---|---|---|---|---|
| F-01 | All, every route change | 2.4.2, 4.1.3 | Major | O | The title never changes ("Revelation SRS — Administration" or "— Student Portal"). After navigation focus is on `body` and nothing is announced. | A per-page title; focus on the `h1` or an announcement | No `document.title` in `apps/*/src`; `apps/*/index.html` | BL-317 (pre-review A-04) |
| F-02 | J1, J3 at 320 px | 1.4.10 | Major | O | The admin content column is 96 px wide at 320 px. | Reflow without loss | `apps/admin/src/components/Layout.tsx` (`w-56`/`ml-56`); `j1-320.png` | BL-316 (A-03) |
| F-03 | J1, New enrolment at 400% | 1.4.10, 2.4.11 | Major | O | The dialog is 578 px tall in a 225 px viewport, with its top at −176 px and no scrolling. The title and first field cannot be seen. | Dialog scrolls within the viewport | `packages/ui/src/components/Dialog.tsx`; `j1-dialog-400.png` | `max-h-[calc(100vh-2rem)] overflow-y-auto` (BL-323, A-13; severity raised from Minor) |
| F-04 | J4, phone menu | 2.4.3, 2.1.2, 4.1.2 | Major | O | Focus stays on the menu button and Tab goes into the page behind. Escape does nothing. No dialog role and no `aria-controls`. | A modal sheet with contained focus | `apps/portal/src/components/Layout.tsx`; `j4-mobile-menu.png` | BL-321 (A-09) |
| F-05 | J2, J3, J1, J7 | 4.1.3 | Major | O | Errors and notices are plain `<p>` elements with no live region: the exam-board "An unexpected error occurred", the module-approval error, the identity-edit error and the "Request submitted." notice. | `role=alert` or `status` | `ExamBoardDetailPage.tsx` (`AuthorityTab`), `ModuleSelectionProposalsPage.tsx`, `StudentDetailPage.tsx` (identity form), `AdjustmentCaseDetailPage.tsx` (`notice`) | BL-319 (A-06) |
| F-06 | J1 Edit and Save, J3 Decide, J6 submit, J2 declare | 2.4.3 | Major | O | When the focused control is removed (Edit becomes a form, Decide becomes controls, a submitted form closes), focus falls to `body`. A screen-reader user is thrown to the top of the page. | Focus moves to the new content or the result | `StudentDetailPage.tsx` (`setEditing`), `ModuleSelectionProposalsPage.tsx` (`setDeciding`), `CircumstancesPage.tsx` (`setShowForm(false)`) | Move focus on every inline state change. **New** (wider than A-16) |
| F-07 | J2, J6, J7 | 1.3.1, 3.3.2 | Major | O | Hints are not in the accessible description (CDP description empty), and required fields built with `LabelledField required` expose no required state. | Hint as the description; required exposed | `packages/ui/src/components/Input.tsx` (`LabelledField`) | BL-320 (A-07) |
| F-08 | All forms | 1.4.11 | Major | O | The computed field border is `rgb(203,213,225)` on white, 1.48:1. | At least 3:1 | `Input.tsx` (`fieldBorder`) | BL-318 (A-05) |
| F-09 | J3, decision state | 1.4.3 | Major | S | The Approve button is white on #059669 at 12 px (3.77:1). axe reports `color-contrast` on a `.bg-primary-600` element in the same state. | At least 4.5:1 | `ModuleSelectionProposalsPage.tsx` | BL-318 (A-08) |
| F-10 | J3 | 3.3.2, 1.1.1 | Major | S | "Decision reason" is named by its placeholder, and the warning ⚠ is part of the name with no text. | A visible label; "Has warnings" text | `ModuleSelectionProposalsPage.tsx` | BL-322 (A-10) |
| F-11 | J5 | 4.1.3, 3.3.1 | Major | O | With no enrolment, Results says "Loading…" forever, because `useApiData(null)` never clears `loading`. A failed result fetch is shown as "No published results". | An empty state or an error | `apps/portal/src/hooks/useApiData.ts`; `apps/portal/src/pages/ResultsPage.tsx` | Clear `loading` when there is no fetcher; show errors. **New** |
| F-12 | J4, Keycloak | 3.1.1 | Minor | O | The Keycloak login `<html>` has no `lang`. | `lang="en-GB"` | axe `html-has-lang` | BL-325 (A-20) |
| F-13 | J4, wrong password | 3.3.1, 1.3.1 | Minor | O | The error is in a polite live region, but the password field (`aria-invalid=true`) is not described by it, and focus returns to username. | `aria-describedby` to the error | Keycloak default theme | BL-325 |
| F-14 | J4 | 2.5.8 | Minor | O | Portal "Sign out" is 66 × 16 px. The spacing exception was not measured. | At least 24 px | `apps/portal/src/components/Layout.tsx` | BL-323 or A-19 |
| F-15 | J2, J6 | 3.3.1, 3.3.3 | Minor | O, S | Errors are generic: "An unexpected error occurred" for an invalid conflict type, and "Bad request" when the API returns a useful detail. | Say what is wrong and how to fix it | `ExamBoardDetailPage.tsx` (`ConflictCard`), `CircumstancesPage.tsx` (`err.message`) | Show `ApiError.detail`; validate input. **New** |
| F-16 | J6 | 3.3.1 | Minor | S | Submit stays disabled until there is a description, with no reason given. | Enabled, with a linked error | `CircumstancesPage.tsx` | A-17 |
| F-17 | J6 | 2.4.3 | Minor | S | Opening the form leaves focus on the toggle, which becomes "Cancel". | Focus on the form heading | `CircumstancesPage.tsx` | A-16 / BL-322 |
| F-18 | J1, J5 | 1.3.1, 2.1.1 | Minor | O, S | Tables have no caption or name. At 320 px the results table overflows a scroll wrapper that cannot be focused. | Caption; focusable scroll region | `packages/ui/src/components/Table.tsx` | BL-323 (A-18) |
| F-19 | J1, J3, J5 | 1.3.1 | Minor | O | The module code and title join with no space ("CS101Programming Fundamentals"), and the search field is named only by its placeholder. | A separator; a real label | `ResultsPage.tsx`, `ModuleSelectionProposalsPage.tsx`, `StudentsPage.tsx` | Add a space or punctuation. **New** |
| F-20 | J7 | 4.1.2 | Minor | O | "Request an adjustment" nests a `<button>` inside an `<a>`. | One link styled as a button | `apps/portal/src/pages/AdjustmentsPage.tsx` | **New** |
| F-21 | J1, J2, J7 | 2.4.6, 2.4.4 | Minor | O, S | Repeated vague names: "View →" and "Open →" in each row, and "Download" and "Remove" for each piece of evidence. | Names that include the item | `StudentsPage.tsx`, `ExamBoardsPage.tsx`, `AdjustmentCaseDetailPage.tsx` | Visually hidden context. **New** |
| F-22 | J1, J2 | 3.3.2 | Minor | O | The Students search and the Exam boards year filter rely on their placeholders. | Visible labels | `StudentsPage.tsx`, `ExamBoardsPage.tsx` | **New** (with F-19) |
| F-23 | J7 | 4.1.2 | Observation | I | The file input is `button "File"`, and its name does not change once a file is chosen. What NVDA, JAWS and VoiceOver read for the chosen file varies by browser. | The chosen file name is announced | `AdjustmentCaseDetailPage.tsx` | Show the chosen file as text; test it with a person |
| F-24 | J1, forced colours | 1.4.11 (advisory) | Observation | O | In forced colours the selected tab looks the same as the others. | A selected indicator that survives forced colours | `packages/ui/src/components/Tabs.tsx` | A `forced-colors` style. **New** |
| F-25 | J5, J7, dashboard | 3.1.3 (AAA), cognitive | Observation | O | Raw codes and IDs are shown: "extra-time", "P" and "F", "Person '<uuid>' not found", and the US date "Updated 11/28/2026" on an en-GB admin. | Labels, and dates in the locale | `AdjustmentCaseDetailPage.tsx`, `ResultsPage.tsx`, `StudentDetailPage.tsx` | Use code labels and en-GB formatting. **New** |
| F-26 | J4, skip link | 2.4.1 | Observation | I | The skip link works in Chrome. `main` has no `tabindex="-1"`, so focus itself does not move to it. Older Safari with VoiceOver has not always moved its reading point in that case. | Focus moves to `main` | `packages/ui/src/components/SkipLink.tsx`; both `Layout.tsx` | Add `tabIndex={-1}` to `main` |
| F-27 | J6 success, spinners | 4.1.3 | Minor | I | Status elements are inserted with their text already inside them. NVDA and JAWS with Chrome usually speak these, but VoiceOver with Safari often does not, because the region did not exist before the change. | A persistent live region that is updated | `CircumstancesPage.tsx` (`successMsg`), `packages/ui/src/components/Spinner.tsx` | Keep the region mounted (BL-319) |

Not accessibility, but found on the way:
- `PATCH` identity accepted a date of birth of 2099-01-01. It was restored immediately.
- On this stack the portal personas' person records return 404 in the `module-selection` scenario: `GET /api/v1/students/{id}` for `alice.demo` and `bob.demo`.

## Still needs a person

Run on the real product with the stack's student data working (see the backlog line below).

| # | Check | Technology and platform | Journeys |
|---|---|---|---|
| 1 | Speech for each step: names, roles, states, the "n of 15" tab position, table header announcements, and verbosity. Confirm or reject F-05, F-06 and F-27 by ear. | NVDA (current) with Firefox and Chrome on Windows 11; JAWS (current) with Chrome and Edge | J1–J7 (JAWS: J1–J3) |
| 2 | Browse and focus mode switching in the tab panels, the New enrolment dialog and the exam-board forms | NVDA and JAWS | J1, J2 |
| 3 | Skip link, rotor landmarks and headings, live-region speech after EC submit and adjustment submit (F-26, F-27) | VoiceOver with Safari on macOS | J1, J4–J7 |
| 4 | Swipe order and the menu on a phone. Open the menu, swipe through it and close it with the back gesture (F-04). Read the results table. | VoiceOver with Safari on iOS; TalkBack with Chrome on Android | J4–J7 |
| 5 | Choose a file, upload it, and hear the chosen file and the result (F-23) | NVDA, VoiceOver iOS, TalkBack | J7 |
| 6 | "Click Sign In", "Click Submit request", "Click Decide", and dictation into the description fields (2.5.3) | Voice Control on macOS; Dragon on Windows | J4, J6, J7, J3 |
| 7 | MFA or OTP paste, and a password manager filling Keycloak (3.3.8) | Any, on a realm with OTP on | J4 |
| 8 | Real 400% browser zoom and Windows Magnifier, then Windows high-contrast themes (F-03, F-24) | Chrome and Edge on Windows | J1, J3, J5 |
| 9 | A session timeout part-way through an EC claim (A-23) | Any, on a realm with a short idle timeout | J6 |
| 10 | Welsh: `lang` and pronunciation (A-12) | NVDA and VoiceOver | J4–J7 |
| 11 | Whether the journeys are usable for disabled staff and students, including cognitive load (UUIDs, raw codes) | Sessions with disabled users (BL-105) | All |

## Not checked

- **VoiceOver output.** It could not be driven without changing system settings (see the header). There was no Windows or phone screen reader.
- **Data-blocked steps.** J2 quorum, decision and ratification were not run, because they would write to shared governance data and the board has no data pack. J3 had no live proposals, and J5 to J7 had no working student record, so these steps used stubbed answers on the live UI. Those rows are marked S.
- **Real browser zoom.** Zoom was emulated by viewport size (320 × 640 and 320 × 225). Text-only zoom (1.4.4) was not run.
- **Coverage.** Firefox and WebKit accessibility trees were not compared. Generated PDFs, and the admin timetable upload (A-11), were outside the journeys.
- **Harness.** The scripts and screenshots are in the session scratchpad (`at-testing/`), not in the repository. Rerun them with `node j1-student.cjs` and the other scripts.
