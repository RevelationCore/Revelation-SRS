# Accessibility audit (AI delegate): admin app, student portal, sign-in pages and generated documents (BL-105)

> **AI delegate accessibility audit under the product owner's delegation, following WCAG-EM against WCAG 2.2 AA. It is not a certified or third-party audit, and does not replace testing with disabled users.**

| | |
|---|---|
| Date | 2026-11-28 |
| Version audited | branch `phase-1-security-isolation`, commit `90956d9`; evaluation stack running scenario S3 "Module Selection Peak" (data v0023) |
| Conformance target | WCAG 2.2 Level A and AA (55 success criteria) |
| Scope | Admin app (`http://localhost:5173`), student portal (`http://localhost:5174`), the Keycloak 26.0.7 sign-in pages (stock `keycloak.v2` theme), both accessibility statements, generated award documents (PDF transcript, certificate, HEAR, award letter), and outbound email |
| Method | W3C WCAG-EM 1.0: scope, explore, sample, audit each criterion, report |
| Auditor | AI delegate (accessibility-auditor agent), independent of the builders and of the earlier pre-audit |

### Tools

- Playwright 1.65.1 with Chromium (headless), 1280×900, 640×450 (200%), 320×256 (400% reflow), forced colours emulated.
- `@axe-core/playwright` 4.14.0 (axe-core 4.12/4.14) with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice`. Treated as a floor, not as evidence of a pass.
- Custom in-page checks (scripts kept outside the repo): heading outline, landmarks, control labelling and `autocomplete`, form-control border contrast against the WCAG luminance formula, keyboard traversal (14 Tab presses a page, with a focus-indicator and an obscured-focus check), target sizes below 24 px, reflow at 320 CSS px, and clipping under the 1.4.12 text-spacing overrides.
- Token contrast measured with the WCAG relative-luminance formula from `packages/ui/src/theme/tokens.ts`.
- PDF structure: rendered a sample transcript with `PdfmakeRenderer` and inspected it for `/StructTreeRoot`, `/MarkInfo` and `/Lang`.
- Code reading of `packages/ui`, both `Layout.tsx`, the forms in the sample, the BFF session settings and the realm export.

### Sources

| Source | Version |
|---|---|
| W3C, Web Content Accessibility Guidelines (WCAG) 2.2 | W3C Recommendation, REC-WCAG22-20241212 (12 December 2024) |
| W3C, Website Accessibility Conformance Evaluation Methodology (WCAG-EM) | 1.0, Working Group Note, 10 July 2014 |
| The Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (SI 2018/952) | As in force |
| GOV.UK, *Make your website or app accessible and publish an accessibility statement* | Page updated 27 September 2024 (checks against WCAG 2.2 AA) |
| GOV.UK, *Sample accessibility statement* | Read for the required structure |

### Sample

The structured sample covers every page type (dashboard, list with filters, record detail with tabs, form, modal dialog, report, error page, statement, sign-in) and every state reachable without changing shared data (empty, error, loading, populated, validation errors, dialog open).

| App | Pages and states |
|---|---|
| Admin (signed in as `registry`, live data) | `/login`, `/dashboard`, `/tasks`, `/students`, `/students/:id` (15 tabs), `/exam-boards`, `/exam-boards/:id`, `/module-selection-proposals`, `/registration`, `/registration/checks`, `/applications`, `/graduation`, `/engagement`, `/tenant-admin/value-sets`, `/tenant-admin/audit`, `/reporting/enrolments`, `/regulatory/hesa`, `/email`, `/operations`, `/accessibility-statement`, a 404 page |
| Admin (mocked API, for states that would change shared data) | `/students` with the "New student" dialog open, submitted empty (validation error), closed with Escape; `/students/:id` tab keyboard behaviour; forced-colours focus on fields and buttons |
| Portal (signed in as `alice.demo`, live data) | `/dashboard`, `/profile`, `/profile/edit`, `/profile/addresses/new`, `/registration`, `/enrolments`, `/modules`, `/modules/select`, `/modules/add`, `/results`, `/timetable`, `/exams`, `/adjustments`, `/adjustments/request`, `/circumstances`, `/notifications`, `/documents`, `/graduation`, `/applications`, `/accessibility-statement`, a 404 page |
| Portal (mocked API, populated states) | the same 13 core routes populated, plus validation errors on `/profile/addresses/new` |
| Keycloak | sign-in page, error state (unknown user), 320 px reflow |
| Random sample | admin `/status-cases`, `/programme-rules`, `/tenant-admin/working-days`, `/governance/rights-requests`, `/curriculum-publications`; portal `/disability`, `/research` |
| Documents | a transcript rendered with the built-in template; outbound email (plain text) |

`alice.demo` has no student record in the S3 scenario, so most live portal pages showed the "An error occurred" or loading state. Populated portal states were therefore audited against the mocked API used by the project's own e2e suites.

## Summary

- **Of 55 criteria: 30 Pass, 15 Fail, 10 Not present.** The service does not meet WCAG 2.2 AA.
- **Findings: 1 Blocker, 13 Major, 10 Minor, 5 Observation.**
- The structure is sound: skip link, landmarks, Radix dialogs and tabs with correct keyboard behaviour, a modal focus trap with focus return, visible focus, and a portal that reflows at 320 px. axe found only 3 issues across 52 page states.
- The failures are the ones automated scans miss: the admin app cannot be used at 400% zoom; every page has the same title; form borders and some status text lack contrast; success messages are silent; the session ends after 30 idle minutes with no warning; and the issued PDFs are untagged.

## Results by success criterion

| Criterion | Level | Result | Pages or components | Evidence |
|---|---|---|---|---|
| 1.1.1 Non-text Content | A | Pass | All | Icons are `aria-hidden` and sit next to text; no informative images. The ⚠ in module-approval rows is a text character (see D-21). |
| 1.2.1 Audio-only and Video-only (Prerecorded) | A | Not present | | No media |
| 1.2.2 Captions (Prerecorded) | A | Not present | | No media |
| 1.2.3 Audio Description or Media Alternative | A | Not present | | No media |
| 1.2.4 Captions (Live) | AA | Not present | | No media |
| 1.2.5 Audio Description (Prerecorded) | AA | Not present | | No media |
| 1.3.1 Info and Relationships | A | **Fail** | Admin New student dialog; hints and errors; PDFs | D-05, D-08, D-09 |
| 1.3.2 Meaningful Sequence | A | Pass | All | DOM order matches visual order; single-column PDF content (inferred, since untagged) |
| 1.3.3 Sensory Characteristics | A | Pass | All | No instructions rely on shape or position |
| 1.3.4 Orientation | AA | Pass | All | No orientation lock |
| 1.3.5 Identify Input Purpose | AA | **Fail** | Portal profile, address; admin New student | D-10 |
| 1.4.1 Use of Colour | A | **Fail** | Admin `/email` | D-17 |
| 1.4.2 Audio Control | A | Not present | | No audio |
| 1.4.3 Contrast (Minimum) | AA | **Fail** | Success text, error boxes, placeholders, grey text | D-06 |
| 1.4.4 Resize Text | AA | Pass | All | At 200% (640×450) admin content is 416 px wide and usable; portal fine |
| 1.4.5 Images of Text | AA | Pass | All | None |
| 1.4.10 Reflow | AA | **Fail** | Admin, every page | D-01 |
| 1.4.11 Non-text Contrast | AA | **Fail** | Every text field and select | D-04 |
| 1.4.12 Text Spacing | AA | **Fail** | Admin sidebar user name | D-18 |
| 1.4.13 Content on Hover or Focus | AA | Pass | All | No custom hover or focus pop-ups; only native `title` |
| 2.1.1 Keyboard | A | Pass | Sample | Every control reached by Tab; tabs take arrow keys; dialogs open and close by keyboard |
| 2.1.2 No Keyboard Trap | A | Pass | Dialogs, Keycloak | Modal trap releases on Escape, with focus returned to "New student" |
| 2.1.4 Character Key Shortcuts | A | Not present | | No single-key shortcuts (code search) |
| 2.2.1 Timing Adjustable | A | **Fail** | Both apps | D-07 |
| 2.2.2 Pause, Stop, Hide | A | Pass | All | Only loading spinners, `motion-safe` |
| 2.3.1 Three Flashes or Below Threshold | A | Pass | All | No flashing |
| 2.4.1 Bypass Blocks | A | Pass | Both apps | Skip link is the first Tab stop (171×36 when focused); after it, the next Tab lands in `main` |
| 2.4.2 Page Titled | A | **Fail** | Every page | D-02 |
| 2.4.3 Focus Order | A | **Fail** | Portal mobile menu | D-11 (from the code; not driven at phone width) |
| 2.4.4 Link Purpose (In Context) | A | Pass | Sample | "View →" links are in a labelled table row |
| 2.4.5 Multiple Ways | AA | Pass | Both apps | Navigation, plus dashboard links and student search (admin) |
| 2.4.6 Headings and Labels | AA | Pass | Sample | One `h1` a page in every populated state |
| 2.4.7 Focus Visible | AA | **Fail** | Admin hidden file inputs | D-15. Elsewhere focus shows as an outline or ring; Tailwind 3 `outline-none` keeps a transparent outline, so focus also shows in forced colours |
| 2.4.11 Focus Not Obscured (Minimum) | AA | Pass | Sample | Hit test of each focused element; no sticky overlays |
| 2.5.1 Pointer Gestures | A | Not present | | No path or multipoint gestures |
| 2.5.2 Pointer Cancellation | A | Pass | All | Native click |
| 2.5.3 Label in Name | A | Pass | Sample | No mismatched `aria-label` seen (inferred from the sample) |
| 2.5.4 Motion Actuation | A | Not present | | None |
| 2.5.7 Dragging Movements | AA | Pass | All | No drag interactions (code search) |
| 2.5.8 Target Size (Minimum) | AA | Pass | Sign out link (67×16) | Meets the spacing exception; nothing else is a target within 24 px. See D-26 |
| 3.1.1 Language of Page | A | **Fail** | Keycloak; PDFs | D-03 (apps set `lang`) |
| 3.1.2 Language of Parts | AA | Pass | Sample | No other-language passages in the sampled UI (inferred) |
| 3.2.1 On Focus | A | Pass | Sample | |
| 3.2.2 On Input | A | Pass | Sample | Filters apply on submit |
| 3.2.3 Consistent Navigation | AA | Pass | Both apps | One shared layout |
| 3.2.4 Consistent Identification | AA | Pass | Both apps | Shared components |
| 3.2.6 Consistent Help | A | Not present | | No help mechanism is offered on several pages (see D-24) |
| 3.3.1 Error Identification | A | Pass | Forms sampled, Keycloak | Errors given in text; Keycloak sets `aria-invalid` and announces through a live region |
| 3.3.2 Labels or Instructions | A | **Fail** | Admin `/students` search, `/exam-boards` filter, module-approval reason | D-12 |
| 3.3.3 Error Suggestion | AA | Pass | Forms sampled | "Address line 1 is required." and similar |
| 3.3.4 Error Prevention (Legal, Financial, Data) | AA | Pass | Portal submissions | Inferred from the code: requests start a case that staff review. Not driven end to end. |
| 3.3.7 Redundant Entry | A | Pass | Sample | No multi-step re-entry seen (inferred) |
| 3.3.8 Accessible Authentication (Minimum) | AA | Pass | Keycloak | `autocomplete="username"` and `"current-password"`, paste allowed, Show password button |
| 4.1.2 Name, Role, Value | A | **Fail** | Admin New student dialog; portal mobile menu | D-05, D-11 |
| 4.1.3 Status Messages | AA | **Fail** | Success and error messages | D-13 |

Counts: 30 Pass, 15 Fail (1.3.1, 1.3.5, 1.4.1, 1.4.3, 1.4.10, 1.4.11, 1.4.12, 2.2.1, 2.4.2, 2.4.3, 2.4.7, 3.1.1, 3.3.2, 4.1.2, 4.1.3), 10 Not present (1.2.1 to 1.2.5, 1.4.2, 2.1.4, 2.5.1, 2.5.4, 3.2.6).

## Findings

Severity: **Blocker** prevents a group of users completing a core task; **Major**; **Minor**; **Observation**.

| ID | Criterion | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|---|
| D-01 | 1.4.10 | **Blocker** | Admin, every page | The sidebar is fixed at 224 px (`w-56`) and `main` is offset with `ml-56` at all widths. At 320 CSS px (1280 px at 400% zoom) `main` is 96 px wide and its content is 1,465 px, inside an `overflow-hidden` shell. At 320×256 the demo banner fills that column and no page content is visible. Low-vision staff who magnify cannot do any admin task. The statement calls this an "accepted exception", which WCAG does not provide for. | `apps/admin/src/components/Layout.tsx` (`ml-56`, `h-screen overflow-hidden`); measured `main` width 96 px, scroll width 1,465 px; screenshot `admin_students_320.png` | Collapse the sidebar into a disclosure or dialog below `lg`, as the portal does, and drop the fixed-height shell on narrow widths. **Resolved 2026-12-13 (BL-316):** below 768 px the navigation is a modal side sheet and `main` is full width; checked at 320×256 (content 320 px wide, no horizontal scroll). |
| D-02 | 2.4.2 | Major | Every page in both apps | Every title is "Revelation SRS — Administration" or "— Student Portal". No code sets `document.title`. Route changes are not announced. | Crawl: identical `title` on all 52 states | Add a route title hook ("Students – Revelation SRS Administration") and move focus to the `h1` (or announce) on navigation. |
| D-03 | 3.1.1 | Major | Keycloak sign-in (every journey); all issued PDFs | Keycloak's `<html>` has no `lang` (axe `html-has-lang`, also in the error state). The realm has no internationalisation settings. The PDFs have no `/Lang`. | `infra/compose/keycloak/srs-realm.json`; axe on `localhost:8081`; sample transcript | Set `internationalizationEnabled`, `supportedLocales` and `defaultLocale: "en"` in the realm (or a small login theme that sets `lang`). Set `lang` in the pdfmake definition. |
| D-04 | 1.4.11 | Major | Every text input and select (shared `Input`, `Select`, `Field`) | The `border-neutral-300` field border is 1.48:1 on white and 1.42:1 on the page background (3:1 needed). Fields have no other visible boundary. | Measured on every form in the crawl; `packages/ui/src/components/Input.tsx`, `packages/ui/src/form/Field.tsx` | Use `border-neutral-500` (4.76:1) for controls. |
| D-05 | 1.3.1, 4.1.2 | Major | Admin `/students`, New student dialog | The four fields (legal first name, family name, preferred name, email) have visible `<label>`s that are not tied to the inputs (no `htmlFor` or `id`), so they have no accessible name. axe reports `label` ×4 once the dialog is open. Required status is a literal "*". The empty-submit error is not linked to a field, and focus stays on Create. | `apps/admin/src/pages/StudentsPage.tsx` (local `Field`, around line 228); screenshot `admin-dialog-errors.png` | Use the shared `Field` or `LabelledField` with ids, `aria-required`, `aria-invalid` and `aria-describedby`. |
| D-06 | 1.4.3 | Major | Both apps | Text below 4.5:1 in states the scans rarely render: `text-success-600` success messages and statuses 3.77:1 (10 pages); `text-danger-600` on `danger-50` error boxes 4.28:1 and on `neutral-50` 4.49:1 (axe confirms on `/governance/rights-requests`); `text-warning-600` 3.07:1 (portal module-selection validation); `text-neutral-400` 2.56:1 for meaningful text (`RightsRequestsPage`, `ModerationPage`, `ModuleSelectionPage`); placeholder text `neutral-400` 2.56:1 where the placeholder is the only label (D-12); button hover `white` on `primary-500` 4.47:1. | Token measurements; files named | Use 700-shade text tokens; darken placeholders to `neutral-500`; use `primary-700` for hover. |
| D-07 | 2.2.1 | Major | Both apps | The BFF session ends after 30 idle minutes (`BFF_SESSION_IDLE_SECONDS` default 1800). Typing does not reach the server, so a student writing an EC claim or an adjustment request can lose the text with no warning and no way to extend. | `apps/bff/src/config.ts:69`; `packages/ui/src/auth/BffAuthProvider.tsx` | Warn at least 2 minutes before expiry with an "extend" control (one `GET /bff/session` call), and keep drafts. |
| D-08 | 1.3.1 | Major | Shared `LabelledField`; portal circumstances and adjustment forms; portal address form | Hints are not linked to their fields; the address-type error sets `aria-invalid` with no `aria-describedby`. | Mocked portal `/profile/addresses/new` after an empty submit: `addressTypeCode desc=null`; `packages/ui/src/components/Input.tsx` | Give hints and errors ids and pass `aria-describedby` to the control. |
| D-09 | 1.3.1, 3.1.1 | Major | Issued PDFs (transcript, certificate, HEAR, award letter) | The pdfmake output is untagged: no `/StructTreeRoot`, no `/MarkInfo`, no `/Lang`, no `DisplayDocTitle`. The module table and headings have no structure for screen readers. These are documents students must use. | `apps/api/src/platform/progression/document-renderer.ts`; sample render | Produce tagged PDF (PDF/UA): a renderer that tags, or HTML-to-PDF with tagging. Until then, offer an accessible HTML or tagged alternative on request and say so in the statement. |
| D-10 | 1.3.5 | Major | Portal `/profile/edit`, `/profile/addresses/new`; admin New student | No `autocomplete` on personal email, mobile phone, preferred name, address lines, city, postcode or country. | Crawl `ac=null` on every field | Add `email`, `tel`, `nickname`, `address-line1`, `address-line2`, `address-level2`, `postal-code`, `country`, `given-name`, `family-name`. |
| D-11 | 2.4.3, 4.1.2 | Major | Portal mobile menu (the main navigation below `md`) | The overlay is not a dialog: no `role="dialog"` or `aria-modal`, focus is not moved in or contained, and Escape and focus return are not handled (from the code; the overlay was seen at 320 px). | `apps/portal/src/components/Layout.tsx:110-150` | Build it on the Radix `Dialog` primitive. |
| D-12 | 3.3.2 | Major | Admin `/students` search, `/exam-boards` year filter, module-approval "Decision reason" | Placeholder is the only label; it vanishes on input and is 2.56:1. | `StudentsPage.tsx:68`, `ExamBoardsPage.tsx:56`, `ModuleSelectionProposalsPage.tsx` | Add visible labels. |
| D-13 | 4.1.3 | Major | Both apps | Success messages on 8 pages (`OfsPage`, `UcasPage`, `UkviPage`, `TenantConfigPage`, `GlobalisationPage`, `IntegrationsPage`, `NonWorkingDaysPage`, portal `AdjustmentCaseDetailPage`) and many inline errors are bare `<p>` elements with no live region. | grep `{success… && <p` without `role` | Route outcomes through `StatusNotice` (status) and `Problem` (alert). |
| D-14 | Regulations | Major | Both statements | See [Accessibility statement](#accessibility-statement). | Both statement pages | Rewrite as below. |
| D-15 | 2.4.7 | Minor | Admin student detail (adjustment outcome Upload); timetable upload | `sr-only` file inputs inside styled labels with no `focus-within` style, so focus is invisible. | `StudentDetailPage.tsx:1888`, `TimetablesPage.tsx:87` | `focus-within:outline` on the label. |
| D-16 | 1.3.1 | Minor | Admin `/governance/rights-requests` | Heading skips from `h1` to `h3` (axe `heading-order`). | Crawl | Use `h2`. |
| D-17 | 1.4.1 | Minor | Admin `/email` | A link inside text is told apart only by colour, 2.83:1 against the surrounding text (axe `link-in-text-block`). | Crawl | Underline it. |
| D-18 | 1.4.12 | Minor | Admin sidebar | The signed-in user's name is `truncate`d and loses text under the spacing overrides (it is available only through `title`). | Text-spacing check | Let it wrap. |
| D-19 | 4.1.2 | Minor | Portal "Open menu" | `aria-expanded` with no `aria-controls` (fixed by D-11). | Layout code | As D-11. |
| D-20 | 1.3.1 | Minor | Portal address form | The label reads "Address line 1 **": two asterisks. | Mocked crawl | Remove the duplicate. |
| D-21 | 1.1.1 (advisory) | Minor | Admin module-approval rows | A bare "⚠" marks a module with warnings and gives no reason. | `ModuleSelectionProposalsPage.tsx:109` | Text "Has warnings" with the warnings listed. |
| D-22 | 4.1.3 | Minor | `Spinner` | The status is named with `aria-label`, which live regions do not reliably announce. A portal page with no enrolment shows an endless spinner and no `h1` (seen live on `/modules`, `/results`, `/timetable`, `/exams`, `/modules/select`, `/modules/add`). | `packages/ui/src/components/Spinner.tsx`; live crawl | Visually hidden text in the status; show an empty or error state when there is no enrolment. |
| D-23 | 1.4.10, 2.4.11 | Minor | Shared `DialogContent` | No `max-height` or scroll, so long dialogs can be cut off at high zoom (from the code). | `packages/ui/src/components/Dialog.tsx` | `max-h-[calc(100vh-2rem)] overflow-y-auto`. |
| D-24 | Regulations | Minor | Both apps | Neither statement is linked from any page (no footer link; reachable only by URL). | grep of `apps/*/src` | Add a footer or account-menu link on every page, and on the sign-in page. |
| D-25 | Advisory | Observation | Both statements | Enforcement links open a new tab without warning. | Statement pages | Add "(opens in new tab)". |
| D-26 | 2.5.8 | Observation | Both apps, Sign out | 67×16 px. Passes by the spacing exception. | Crawl | Pad to 24 px. |
| D-27 | Test coverage | Observation | `e2e/*` | The project's axe scans do not use the `wcag22aa` tag, and do not open dialogs or render error, success or 320 px states. That is how D-01, D-05 and D-06 escaped. | `e2e/admin-a11y.spec.ts` | Add those states and tags. |
| D-28 | 1.3.1 | Observation | Admin sidebar | Navigation groups are `<p>` labels with no list structure. | `Layout.tsx` | `ul`/`li` with labelled groups. |
| D-29 | Content | Observation | Outbound email | Emails are plain text (`bodyText`), so most WCAG criteria do not apply. Templates should give link purpose in the text. | `apps/api/src/platform/email/email-service.ts` | Keep plain text; review template wording. |

Totals: 1 Blocker (D-01), 13 Major (D-02 to D-14), 10 Minor (D-15 to D-24), 5 Observation (D-25 to D-29).

## Reconciliation with the pre-audit

The [pre-audit](../../business-processes/pre-reviews/pre-review-accessibility.md) (2026-11-21, code reading only) was read after the results above were formed.

**Agreed, now confirmed on the live app:** A-01 (2.1 not 2.2), A-02 (statement content), A-04 (titles, D-02), A-05 (field borders, D-04; measured 1.42–1.48:1), A-06 (status messages, D-13), A-07 (hints and errors not linked, D-08), A-08 (text contrast, D-06), A-09 (mobile menu, D-11), A-10 (placeholder label and ⚠, D-12, D-21), A-11 (hidden file input, D-15), A-13 (dialog height, D-23), A-15 (spinner, D-22), A-19 (Sign out size, D-26: passes on spacing), A-20 (Keycloak in scope), A-21 (nav lists, D-28), A-22 (test coverage, D-27), A-25 (new tab, D-25).

**Disagreed:**
- **A-03, Reflow: Blocker, not Major.** On the live app no page content is visible at 320×256; this stops every admin task for staff who rely on magnification.
- **A-23, Timing: Fail (Major), not an Observation.** The pre-audit read the realm's 8-hour idle setting, but since ADR-026 the BFF session governs, and it ends after 30 idle minutes with no warning (D-07).
- **A-12, Language:** no UI language switch is exposed in either app, so the fixed `lang` is not a 3.1.1 failure today. It becomes one if Welsh is switched on. Kept as advice, not a finding.
- A-14 (`CodeLabel` title), A-16 (focus after inline reveal), A-17 (disabled EC Submit), A-18 (table captions) were not reproduced in the sample; they are plausible usability issues but not shown as failures here.

**Missed by the pre-audit:** Keycloak has no `lang` (D-03); the New student dialog fields have no accessible names (D-05); the issued PDFs are untagged (D-09); no `autocomplete` on the student's personal-data forms (D-10); `danger-600` error text fails on its own error box and on the page background (D-06); colour-only link on `/email` (D-17); heading order (D-16); text spacing (D-18); the address label typo (D-20); the endless spinner with no `h1` (D-22); and the statements not being linked from any page (D-24).

## Accessibility statement

Both statements (`apps/admin/src/pages/AccessibilityStatementPage.tsx`, `apps/portal/src/pages/AccessibilityStatementPage.tsx`) are honest but **do not meet the regulations' required content**:

| Requirement (regulation 8 and the GOV.UK model) | Now | Needed |
|---|---|---|
| Who the statement is for and what it covers | Product name only | "This accessibility statement applies to [institution]'s student portal at [URL]" (filled per tenant), including the sign-in pages and issued documents |
| Compliance status in the prescribed wording | "Designed to conform to WCAG 2.1 AA … substantially conforms" | "This website is **not compliant** with the Web Content Accessibility Guidelines version 2.2 AA standard, due to the non-compliances listed below." ("Substantially conforms" must go.) |
| Non-accessible content, each with the criterion failed | A generic list of gaps | List each failure: for the admin app D-01 (1.4.10), D-02 (2.4.2), D-03 (3.1.1, sign-in), D-04 (1.4.11), D-05 (1.3.1, 4.1.2), D-06 (1.4.3), D-07 (2.2.1), D-08 (1.3.1), D-12 (3.3.2), D-13 (4.1.3), D-15 (2.4.7), D-16, D-17 (1.4.1), D-18 (1.4.12); for the portal D-02, D-03, D-04, D-06, D-07, D-08, D-09 (PDFs: 1.3.1, 3.1.1), D-10 (1.3.5), D-11 (2.4.3, 4.1.2), D-13. Each in plain words, saying who it affects and when it will be fixed |
| Disproportionate burden | Admin calls the reflow failure an "accepted exception" | Remove "accepted exception". Either fix D-01 or publish a disproportionate-burden assessment; desktop-first is not a ground |
| Content not in scope | None | Say which documents predate 23 September 2018, if any |
| Alternative formats | None | How to request an accessible version of a transcript, HEAR, certificate or letter, and in how many days |
| Contact and response time | Project mailbox, 5 working days | The institution's contact (the public body), from tenant configuration |
| Enforcement procedure | EHRC and ECNI named | Keep; add "(opens in new tab)" |
| Preparation | "Last reviewed: August 2026" and a method | "This statement was prepared on [date]. It was last reviewed on 28 November 2026. The service was last tested on 28 November 2026 by an AI delegate audit against WCAG 2.2 AA, using a sample of [n] pages; it has not yet been tested by an independent human auditor or by disabled users." |
| Assessment wording | "axe … WCAG 2.1 … manual contrast review not carried out" | Replace with the line above; contrast has now been measured |
| Findability | Not linked from any page | Link from every page and the sign-in page (D-24) |

## Still needs an independent human auditor and disabled users

- Ratification of this audit by an independent human auditor, including a judgement on every Pass marked inferred (1.3.2, 2.5.3, 3.1.2, 3.3.4, 3.3.7) and on D-01's severity.
- Screen-reader testing (NVDA with Firefox and Chrome, JAWS, VoiceOver on macOS and iOS, TalkBack) of the target journeys: what is announced for route changes, tabs, dialogs, errors and status messages. This audit read the accessibility tree; it did not hear a screen reader.
- Real browser zoom at 200% and 400% in Chrome, Firefox, Edge and Safari, Windows High Contrast with real system colours, and voice control (Dragon, Voice Control).
- Testing with disabled staff and students, especially low-vision staff (D-01) and students completing EC and adjustment requests under time pressure (D-07).
- A PDF/UA check (PAC 2024 and a screen reader) of real issued documents once tagging is added.
- Cognitive accessibility review of the staff journeys (UUIDs shown instead of names, pre-audit A-24).

## Not checked

- **Populated live portal states.** `alice.demo` has no record in S3, and the shared stack must not be reset; populated states were audited against the project's mocked API instead.
- **Submitting forms on the live stack** (shared data). Submit and error states were checked on mocked data.
- **Keycloak multi-factor, password reset, account console and email verification pages.** Not enabled in the realm.
- **Real issued PDFs from the stack.** A transcript was rendered from the same renderer with test data.
- **The portal mobile menu at phone width.** Judged from the code and a 320 px screenshot, not driven.
- **Every admin route** (about 70). WCAG-EM sampling covered 26 live and 3 mocked admin states.
- **Welsh-language UI.** Not exposed in either app.
