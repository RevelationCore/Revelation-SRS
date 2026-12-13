# WCAG 2.2 new criteria, checked by hand: admin app, student portal and shared components (BL-314)

> **AI delegate accessibility audit under the product owner's delegation, following WCAG-EM against WCAG 2.2 AA. It is not a certified or third-party audit, and does not replace testing with disabled users.**

This is a focused re-check of the six success criteria that are new in WCAG 2.2 at levels A and AA. It is not a full audit of all 55 criteria. It is open to ratification by an independent human auditor.

| | |
|---|---|
| Date | 2026-12-13 |
| Version audited | branch `phase-1-security-isolation`, HEAD `aee99855`, **plus the uncommitted working tree** (see "What was audited" below) |
| Conformance target | WCAG 2.2 Level A and AA |
| Scope | Admin app (`apps/admin`, `http://localhost:5173`), student portal (`apps/portal`, `http://localhost:5174`), shared components (`packages/ui`), and the Keycloak 26.0.7 sign-in page reached through the real BFF (`/bff/auth/login`) |
| Criteria | 2.4.11 Focus Not Obscured (Minimum), 2.5.7 Dragging Movements, 2.5.8 Target Size (Minimum), 3.2.6 Consistent Help, 3.3.7 Redundant Entry, 3.3.8 Accessible Authentication (Minimum) |
| Method | WCAG-EM 1.0 for the six criteria: explore, sample, audit by hand, report |
| Auditor | AI delegate (accessibility-auditor agent), independent of the builders. The earlier records were read first, as asked, and the results below were formed from the app and the code. |

## Sources

| Source | Version |
|---|---|
| W3C, Web Content Accessibility Guidelines (WCAG) 2.2 | W3C Recommendation, REC-WCAG22-20241212 (12 December 2024) |
| W3C, Understanding WCAG 2.2 (for 2.4.11, 2.5.7, 2.5.8, 3.2.6, 3.3.7, 3.3.8) | As published with the Recommendation |
| W3C, WCAG-EM | 1.0, Working Group Note, 10 July 2014 |
| Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (SI 2018/952) | As in force |
| GOV.UK, *Make your website or app accessible and publish an accessibility statement* | Page updated 27 September 2024 |
| Earlier records | `delegate-audit-2026-11-28.md` (BL-105), `delegate-at-testing-2026-11-28.md` (BL-104) |

## Tools

- Playwright 1.65.1, Chromium, with the project's mocked-API helpers (`e2e/helpers/auth.ts`, `e2e/helpers/api-mocks.ts`). Throwaway scripts were kept outside the repository.
- Viewports 1280×900, 640×450 (200%), 375×667 and 320×256 (400% reflow).
- Focus-obscured probe: after each Tab press, five points of the focused element were hit-tested with `elementFromPoint`; a point on another element counts as covered, a point outside the viewport as outside. 45 Tab presses a page, 7 admin and 9 portal routes, at three widths each.
- Target-size probe: every visible link, button, input, select, textarea, summary and tabbed element on 24 admin and 21 portal routes at 1280 px, and on the same routes at 375 px. Any target under 24×24 CSS px was tested against the spacing exception (a 24 px circle centred on it must not meet another target).
- Code review of `packages/ui/src`, both `Layout.tsx` files, both `DemoBanner.tsx` files, the sign-in pages, and a search of `apps/*/src` for drag handlers, sticky or fixed positioning, help text, and multi-step forms.
- Keycloak sign-in page loaded in Chromium and inspected (attributes, paste event, 320 px width). No sign-in was attempted and no data was changed.

## What was audited

> **Correction (product owner's session, 2026-12-13):** the BL-321 and BL-323 changes described below were already committed before this audit ran: BL-323 in `a494f127` and BL-321 in `25aae59f`, both ancestors of `aee99855`. The live app was serving committed code, so the working-tree results below are the results at HEAD `aee99855`. Read "working tree" in this record as "HEAD". The "Major at HEAD" notes for BL-321 and BL-323 describe the code before those commits.

The working tree has uncommitted changes that touch these criteria:

- `apps/portal/src/components/Layout.tsx` now builds the phone menu on the shared Radix dialog (BL-321).
- `packages/ui/src/components/Dialog.tsx` now gives `DialogContent` a maximum height with scrolling, and adds `SheetContent` (BL-323).

The live app on ports 5173 and 5174 serves the working tree, so the results below describe the working tree. Where the committed HEAD differs, that is stated, and the HEAD result is from code reading plus the 2026-11-28 AT record, not from a re-run. **These results hold only if those changes are committed.**

## Summary

- **Of the six criteria: 3 pass, 1 fails, 2 are not applicable.** None is "cannot tell" overall, but two Passes rest on inference for part of the sample (see below).
  - Pass: 2.5.8, 3.3.7, 3.3.8.
  - Fail: 2.4.11 (one Minor defect in the working tree; two Major defects at committed HEAD that the uncommitted work removes).
  - Not applicable: 2.5.7 (no dragging anywhere), 3.2.6 (no help mechanism is offered on more than one page).
- **New findings: 1 Minor (N-01), 2 Observations that need a decision (N-02, N-03), and 3 carried or advisory items.** No Blocker or Major finding in the working tree.
- The structure is sound for all six: nothing is sticky, there are no toasts, the demo banner is in the page flow, modal focus is contained by Radix, and no pointer-only or timed gesture is needed.
- The one real defect is a keyboard one: in a scrollable dialog, Tab from the last control wraps to the first, which stays scrolled out of view (N-01). It only appears when a dialog is taller than the screen, as at 400% zoom or on a phone in landscape.

| Criterion | Level | Result |
|---|---|---|
| 2.4.11 Focus Not Obscured (Minimum) | AA | **Fail** (Minor in the working tree; Major at HEAD) |
| 2.5.7 Dragging Movements | AA | Not applicable |
| 2.5.8 Target Size (Minimum) | AA | Pass |
| 3.2.6 Consistent Help | A | Not applicable |
| 3.3.7 Redundant Entry | A | Pass |
| 3.3.8 Accessible Authentication (Minimum) | AA | Pass (as deployed); MFA cannot be tested |

---

## 2.4.11 Focus Not Obscured (Minimum) (AA): Fail

**Result: Fail.** One Minor defect remains in the working tree (N-01). At committed HEAD there are two more, both fixed in the uncommitted work.

### What exists that could cover focus

| Candidate | Finding |
|---|---|
| Sticky header, footer or banner | None. Search for `sticky` and `fixed` in `apps/*/src` and `packages/ui/src`: only the two sidebars (`apps/admin/src/components/Layout.tsx:160`, `apps/portal/src/components/Layout.tsx:77`, both `fixed inset-y-0 left-0`) and the dialog overlays. The sidebars sit beside the content (`ml-56`, `md:ml-52`), not over it. |
| Demo banner | `DemoBanner.tsx` (both apps) is a plain `<aside>` in the page flow above `main`. It is not sticky and scrolls away. Pass. |
| Toasts | None. No toast component exists. Success and error messages are inline. |
| Cookie banner, chat widget | None. |
| Session-expiry warning | `packages/ui/src/auth/SessionExpiryWarning.tsx`, a modal Radix dialog. Observed: two controls, both fully visible at 1280 and 320 px; Tab alternates between them and never leaves. Pass. (See N-02: it opens with focus on "Sign out".) |
| Admin `main` scroller | `main` is `overflow-y-auto` inside `h-screen overflow-hidden` (`Layout.tsx:318`). Chromium scrolls a focused control into view inside it. Hit-tested at 1280, 640 and 320 px: no control was covered. |
| Skip link | `focus:absolute focus:left-4 focus:top-4 focus:z-50`. It is the focused element itself, so it cannot obscure itself. Pass. |
| Modal dialogs | See below. |
| Portal phone menu | See below. |

### Tab traversal results

45 Tab presses per route at 1280, 640 and 320 px.

| App | Routes | Result |
|---|---|---|
| Admin | `/dashboard`, `/students`, `/students/:id`, `/applications`, `/tenant-admin/value-sets`, `/tenant-admin/config`, `/governance/rights-requests` | 0 focused controls covered or outside the viewport, at all three widths |
| Portal | `/dashboard`, `/profile`, `/profile/edit`, `/profile/addresses/new`, `/adjustments/request`, `/circumstances`, `/modules/select`, `/accessibility-statement`, `/enrolments` | 0 covered or outside, at all three widths |

### Dialogs and the phone menu

| Component | Working tree | Committed HEAD |
|---|---|---|
| Phone menu (375 px) | Pass. It is a Radix dialog (`apps/portal/src/components/Layout.tsx:84, 122-153`; `Dialog.tsx` `SheetContent`). Focus moves to "Close menu". 30 Tab presses: 0 controls covered. Escape closes it. | **Fail** (from the code and the 2026-11-28 AT record). The overlay was not modal, so Tab went to controls behind the 256 px drawer ("Known limitations", Quick links) and the page's own "Open menu" button, all under the drawer and its backdrop. `delegate-at-testing-2026-11-28.md`, J4 "Phone menu". Inferred for the re-run; observed on 2026-11-28. |
| Shared `DialogContent` at 320×256 | Mostly Pass. The dialog is capped at `max-h-[calc(100dvh-2rem)]` with `overflow-y-auto` (`Dialog.tsx:36-47`). The admin "New student" dialog at 320×256 was 224 px high with 444 px of content, and each Tab press scrolled the next control into view, **except one case: the wrap (N-01)**. | **Fail** (from the code; this is D-23). No maximum height, so a dialog taller than the screen ran off the top and bottom, with its top controls unreachable. Inferred. |

### Finding N-01 (Minor): Tab wrap in a scrolling dialog leaves focus out of view

Reproduced in the working tree: open the admin "New student" dialog (`/students`) at 320×256, Tab to "Create", then Tab once more. Focus wraps to the first input, but the dialog stays scrolled to the bottom, so the focused input is 117 px above the top of the screen (`rect` top = -117, 5 of 5 probe points outside the viewport). The next Tab scrolls the second input into view. Cause: Radix `FocusScope` wraps focus with `element.focus({ preventScroll: true })` (`@radix-ui/react-focus-scope/dist/index.mjs:240`), so the browser does not scroll to reveal it. This is author content (the dialog's own scroll box) hiding the focused control, so it fails 2.4.11 (and would also be a Focus Visible concern). It affects every `Dialog` with enough content to scroll, in both apps. Shift+Tab from the first control to the last is the mirror case and was not run (same cause).

**Proposed backlog line**

- **Title:** Scroll a wrapped-to control into view in scrolling dialogs (WCAG 2.4.11)
- **Detail:** In the shared `DialogContent` (and `SheetContent` for completeness), Radix FocusScope wraps Tab from the last control to the first with `preventScroll`, so when a dialog is taller than the screen (400% zoom, phone in landscape) the newly focused control stays scrolled out of view. Reproduced on the admin "New student" dialog at 320×256. Add an `onFocusCapture` (or `onFocus`) handler on the dialog content that calls `event.target.scrollIntoView({ block: 'nearest' })`, and add a component test that opens a dialog in a short viewport, Tabs through it twice round, and asserts each focused control is within the dialog's visible box. Re-run the 320×256 probe in `packages/ui/test/table-dialog-reflow.component.test.tsx` or its e2e equivalent.
- **Priority:** P2. **Size:** S. **Type:** Defect. **Area:** Accessibility. **Source ref:** 2.4.11.

### Dependency note

The two HEAD failures (phone menu, dialog height) are the open backlog items BL-321 and BL-323 and are fixed in the uncommitted working tree. No new line is proposed for them. They must be committed, and BL-321's AT retest (focus return to "Open menu", Escape) is still needed.

---

## 2.5.7 Dragging Movements (AA): Not applicable

**Result: Not applicable (not present).** No function needs a dragging movement.

Evidence:

- Search of `apps/*/src` and `packages/ui/src` for `draggable`, `onDrag`, `onDrop`, `dragover`, `sortable`, `dnd`, `type="range"`, `onPointerMove`, `onMouseMove`, `onTouchMove`, `touch-action`, `cursor-grab` and drag-and-drop or slider packages in the three `package.json` files: no matches.
- File upload is a native `<input type="file">` (`apps/portal/src/pages/ApplicationDetailPage.tsx:119`, `ResearchPages.tsx:272`, `AdjustmentCaseDetailPage.tsx:170`; admin `StudentDetailPage.tsx:1896`, `TimetablesPage.tsx:89`, `AdjustmentCaseDetailPage.tsx:531`, `NonWorkingDaysPage.tsx:66`) with a "choose file" control. There is no drop zone.
- Ranked module choices (`apps/portal/src/pages/ModuleSelectionPage.tsx:144`) are ordered by a select or code, not by dragging.
- The 68 date and time inputs are native `<input type="date">` controls; their pop-up pickers are the browser's and out of scope.
- `resize-none` textareas have no drag handle (the three `resize-none` uses are on dev-token and JSON fields).

If drag-to-reorder is ever added (for example, ranked module preferences), it needs a single-pointer alternative such as move up and move down buttons.

---

## 2.5.8 Target Size (Minimum) (AA): Pass

**Result: Pass.** No target fails both the 24 px size and the spacing and inline exceptions, in the sample. One part is inferred (populated admin tables).

### Method and outcome

All interactive elements on 24 admin and 21 portal routes at 1280 px and at 375 px were measured (mocked API). The undersized targets found, all of which pass by an exception:

| Target | Size | Where | Exception that applies |
|---|---|---|---|
| "Sign out" | 67×16 | Both sidebars and the portal phone menu (`Layout.tsx` admin:270; portal:98, 140) | Spacing: nothing within 12 px of its centre. (Seen as a spacing failure once at 375 px; that was a nav link partly clipped by its scroll box, whose clipped part is not clickable, so it is not a real overlap.) Carried as D-26. |
| Breadcrumb "Home" / "Students" | 38×20, 58×20 | Admin detail pages | Spacing |
| "Edit", "Add", "→ prospective", "→ alumnus", "→ deceased", "→ merged" | 22–81×16 | Admin student record (`StudentDetailPage.tsx:329, 383, 413`) | Spacing: 12 px gaps (`gap-3`) between them, and no other target nearby |
| "More about this setting" `summary` | 950×20 | Admin `/tenant-admin/config` | Spacing |
| Checkboxes | 16×16 | Shared `Checkbox` (`Input.tsx:70`) and about ten admin pages | Each sits inside a clickable `<label>`, so the clickable target is the label. Judged a Pass; see the note below. |
| "View all enrolments", "Edit" (profile), "BSC-CS" | 143×20, 26×20, 61×18 | Portal dashboard, profile, enrolments | Spacing; "BSC-CS" is inline |
| Links in the accessibility statement | 17 px high | Both statement pages | Inline exception: they sit inside sentences |
| Skip link | 1×1 until focused | Both apps | Not visible until focused, then 150+ px wide |

Other checks:

- `Button size="sm"` (316 uses of `size="sm"` were counted by search) is `px-2.5 py-1.5 text-xs`: 28 px high. Passes on size.
- Phone "Open menu" is 32×32 and "Close menu" is 28×28 (`p-1.5 + h-5 w-5`, `p-1 + h-5 w-5`). Pass.
- Table cells have `py-3` (`Table.tsx:71`), so rows are 44 px or more apart and per-row text links (`text-xs` "View", "Submit for approval", "Approve and apply", "Reject" in `AllocationRunsPage.tsx:88-98`; `ValueSetsPage.tsx:296-322`) are at least 24 px apart vertically. Horizontally they are at least 12 px apart and wider than 24 px, so the spacing exception holds. **Inferred**: the mocked API returns no rows for these pages, so they were not measured populated.
- Dialog buttons ("Cancel", "Create", "Stay signed in", "Sign out") are 36–38 px high. Keycloak: "Sign In" 448×36, "Show password" 50×36.
- There is no pagination component.
- axe `target-size` (rule enabled by the `wcag22aa` tag) is clean on all scans, as reported in the task.

### Notes (not failures)

- Checkbox row: the sized control is 16×16; a few checkboxes are not inside a label (`apps/portal/src/pages/DisabilityPage.tsx:144` is inside a clickable card label; `ModerationPage.tsx:72` and similar are inside labels). I did not find an unlabelled one. A human auditor may judge the label-as-target point differently. Raising the shared `Checkbox` to `h-5 w-5` costs nothing and removes the question.
- D-26 (Sign out at 16 px) is unchanged. It passes only by the spacing exception, which any future element placed beside it would break. Padding it to 24 px high is cheap. No new backlog line: D-26 already stands.

---

## 3.2.6 Consistent Help (A): Not applicable

**Result: Not applicable.** No help mechanism (human contact details, a human contact mechanism, a self-help option, or an automated contact mechanism) is offered on more than one page of either app, so there is nothing to keep in a consistent place. This agrees with the 2026-11-28 audit ("Not present").

Evidence:

- Search for `help`, `contact`, `mailto:`, `tel:`, "get help", "student services" in `apps/portal/src`, `apps/admin/src`, `packages/ui/src`: the only contact details are on the two accessibility statement pages (`apps/admin/src/pages/AccessibilityStatementPage.tsx:109`, portal equivalent at line 90) and those pages are linked from nowhere (D-24, still open: no `accessibility-statement` link exists in either layout).
- "Please contact the registry" (`apps/portal/src/pages/RegistrationPage.tsx:61, 72`) and "Contact your student support team" (`en-GB.json:205`) are instructions with no contact details or mechanism, so they are not help mechanisms in WCAG's sense.
- The demo banner's "Known limitations" link is in the same place on every page in demo mode, so it would pass even if counted.
- Keycloak sign-in page: no help, reset or contact link (`resetPasswordAllowed: false`, no registration).

### Design constraint for when help is added (BL-315, D-24)

Both apps put `/accessibility-statement`, `/login`, `/403` and the 404 page **outside** the shared `Layout` (`apps/portal/src/App.tsx:54-55, 96, 99`; admin `App.tsx:119`). A help or statement link added only to `Layout` would appear on the signed-in pages and be missing from those pages, which would then fail 3.2.6 the day it ships. Put the link in a small shared footer component used by `Layout`, the statement page, the 403, the 404 and the sign-in pages, in the same relative position. Add the Keycloak page to the set if the institution wants a contact link there.

**No backlog line proposed.** The point should be added to the detail of the existing statement-link work (D-24, BL-315).

---

## 3.3.7 Redundant Entry (A): Pass

**Result: Pass.** No multi-step process asks for information already entered in the same process. Staff screens are partly inferred.

Evidence:

| Process | Finding |
|---|---|
| Change to my studies (interrupt, return, withdraw, transfer) | The only portal multi-step flow. `RequestFlow` (`apps/portal/src/pages/StatusChangesSection.tsx:100-169`) keeps every field in `useState` in one component. The confirmation step ("Before you send this request") and "Back" toggle only `confirming`, so Back returns to the filled form. A failed send calls `setConfirming(false)` and keeps the values. Pass (code). |
| Reasonable adjustment request | One step (`AdjustmentRequestPage.tsx`: type and reason). Evidence is added on the next page, which does not re-ask the type or reason. Pass. |
| Exceptional circumstances claim | One form (module, description), submitted once (`CircumstancesPage.tsx:100-155`). Pass. |
| Address add and edit | One form; edit is prefilled from the stored address (`AddAddressPage.tsx:53-62`). Pass. |
| Profile edit | One form, prefilled; legal name and email are read-only (`en-GB.json:205`). Pass. |
| Annual registration | One confirmation (terms accepted per card); nothing re-asked (`RegistrationPage.tsx`). Pass. |
| Offer response, evidence upload, withdraw an application | Separate single actions; each condition's upload is new information. Pass. |
| Disability declaration | Edit and withdraw are separate single actions with confirmation; no re-entry. Pass. |
| Sign-in | One credential pair at Keycloak; no second entry of the username (the realm has no registration or password-reset flows enabled). Pass. |
| Admin forms | No wizard, stepper or multi-page process exists (search for `step`, `Stepper`, `wizard`). Staff forms ask for a person or enrolment ID where the record is not already open (for example `PgrSupervisionPage.tsx:82`, `IdentityResolutionPage.tsx:85`); once a case is open the workspace does not ask again. Pass, **inferred** for the long tail of about 80 admin pages (sampled by search, not opened one by one). |
| Session expiry | The warning dialog does not navigate, so typed text stays on the page behind (`SessionExpiryWarning.tsx` header comment; BL-326). If a session does end, the student signs in again and re-enters unsaved text. That is covered by the "essential for security" exception, and the warning is the mitigation. |

### Observation N-03 (Observation): staff type raw UUIDs

Many admin forms ask staff to paste a Person ID or Enrolment ID (about 18 fields in the PGR, identity-resolution, rights-request and regulatory-collection pages). It is not redundant entry, but it is the nearest thing to it: the user has just seen the ID on another screen and must copy it. 3.3.7 prefers selecting from earlier entries. A person or enrolment picker (search by name or number) would remove it. Not a failure.

**Proposed backlog line (optional)**

- **Title:** Replace raw Person ID and Enrolment ID fields with a search picker in admin forms
- **Detail:** About 18 admin fields (PGR supervision, progress review, examination, identity resolution, rights requests, regulatory collections, exam-board conflicts) ask staff to type or paste a UUID. A shared picker that searches students and enrolments by name or number would reduce copy errors and meets the spirit of 3.3.7 (select from information already known). Raise only if the product owner wants it; no WCAG failure.
- **Priority:** P3. **Size:** M. **Type:** Improvement. **Area:** Accessibility.

---

## 3.3.8 Accessible Authentication (Minimum) (AA): Pass

**Result: Pass as deployed.** MFA, OTP and WebAuthn flows could not be tested because the realm does not enable them.

Evidence (Keycloak 26.0.7 stock `keycloak.v2` sign-in page, reached from the portal's real BFF route `/bff/auth/login`):

| Check | Observed |
|---|---|
| Username and password fields | `#username` has `autocomplete="username"`; `#password` has `autocomplete="current-password"`. Password managers can fill both. |
| Paste | A synthetic paste event on `#password` was not cancelled. No `onpaste` attribute. |
| Show password | A "Show password" button (`aria-label`, 50×36 px) is present. |
| Cognitive function test | None. No CAPTCHA, no puzzle, no memory test, no "type characters from your password". Realm: `registrationAllowed: false`, `resetPasswordAllowed: false`, `bruteForceProtected: false` (`infra/compose/keycloak/srs-realm.json:6-11`). No OTP, WebAuthn or required actions are configured. |
| Alternative | The portal and admin sign-in pages have a single "Sign in with institutional account" button, no cognitive test (`apps/portal/src/pages/LoginPage.tsx:103`; admin equivalent at line 102). |
| Reflow | No horizontal scroll at 320 px. |
| Dev-only path | The JWT paste textarea (`VITE_DEV_AUTH`) is development only, and pasting is the whole point of it. |

### What could not be checked

- **MFA or OTP** (`docs/core-principles.md:108` says MFA is supported). Keycloak's stock OTP field allows paste and has `autocomplete="one-time-code"`, so a six-digit code should pass, but this was not seen. It needs a realm with OTP on. This is the same gap as item 7 of `delegate-at-testing-2026-11-28.md`.
- **An institution's own identity provider** (OIDC federation, per `core-principles.md:108`). Those sign-in pages belong to the institution and are outside what this service controls. The institution must check them against 3.3.8 itself; the accessibility statement should say so.
- **Passkeys and device sign-in**, if the institution adds them: they meet 3.3.8 by design but have not been seen.

### Carried

- The page has no `lang` attribute (`<html lang="">`, observed again today). This is D-03 (3.1.1), still open, and is not a 2.2 criterion.
- BL-325 (accessible Keycloak theme) must keep `autocomplete`, paste and the show-password control. A custom theme that replaces the stock form is the way this criterion would be lost.

**Proposed backlog line (regression guard, optional)**

- **Title:** Playwright guard for the Keycloak sign-in page: autocomplete, paste, no cognitive test
- **Detail:** Add an e2e test that follows `/bff/auth/login` to the Keycloak page and asserts `autocomplete="username"` and `"current-password"`, that a paste event on the password field is not cancelled, that a show-password control exists, and that the page has a `lang`. Run it against the stock theme now and against any custom theme from BL-325, so a theme change cannot silently break 3.3.8.
- **Priority:** P3. **Size:** S. **Type:** Tech debt. **Area:** Accessibility.

---

## Other observation found on the way

### N-02 (Observation, usability and data loss): the session warning opens with focus on "Sign out"

**Resolved 2026-12-13 (BL-713):** the warning now opens with focus on "Stay signed in" (or "OK" at the absolute limit). It is the only dialog that opens without a user action.

When the session-expiry warning opens, Radix puts focus on the first control in the dialog, which is "Sign out", with "Stay signed in" second (`SessionExpiryWarning.tsx`: the secondary button is first in the DOM; observed at 1280 and 320 px). The warning opens on its own, often while the person is typing in a form. A space or Enter keystroke that lands at that moment activates "Sign out" and the draft is lost, which is the harm the warning exists to prevent. It is not one of the six criteria (nearest are 3.3.4 and 2.2.1), so it is not a Fail here, but it undermines BL-326.

**Proposed backlog line**

- **Title:** Session-expiry warning: focus "Stay signed in" first, not "Sign out"
- **Detail:** `SessionExpiryWarning` renders "Sign out" before "Stay signed in", so Radix focuses "Sign out" when the dialog opens unprompted. A stray Space or Enter while typing signs the user out and loses the draft. Put "Stay signed in" first in tab order (for example with `onOpenAutoFocus` focusing it, or by reordering the DOM and using `flex-row-reverse`), and cover it with a component test. Check the same on any other dialog that opens without a user action.
- **Priority:** P2. **Size:** S. **Type:** Defect. **Area:** Accessibility.

---

## Findings

| ID | Criterion | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|---|
| N-01 | 2.4.11 | Minor | Shared `DialogContent` (both apps), any dialog taller than the screen | Tab wraps to the first control with `preventScroll`, so it stays scrolled out of view | Admin `/students` "New student" dialog at 320×256: focus rect top -117, 5 of 5 probe points outside the viewport; `@radix-ui/react-focus-scope/dist/index.mjs:240` | `scrollIntoView({ block: 'nearest' })` on focus inside the dialog; component test |
| N-02 | 3.3.4 and 2.2.1 (advisory) | Observation | `SessionExpiryWarning` | Opens with focus on "Sign out", so a stray keystroke ends the session and loses the draft | Portal at 1280 and 320 px with a mocked session due to end in 100 s | Focus "Stay signed in" first |
| N-03 | 3.3.7 (advisory) | Observation | About 18 admin fields | Staff paste raw Person and Enrolment UUIDs | `PgrSupervisionPage.tsx:82`, `IdentityResolutionPage.tsx:85` and others | Search picker (optional) |
| (carried) D-26 | 2.5.8 | Observation | Both sidebars | "Sign out" 67×16, passes only by spacing | Measured on 45 routes | Pad to 24 px |
| (carried) D-03 | 3.1.1 | Major | Keycloak sign-in | `<html lang="">` still empty | Observed today | Realm locale or theme |
| (HEAD only) BL-321, BL-323 | 2.4.11 | Major | Portal phone menu; shared dialog | Not modal; no maximum height. Fixed in the uncommitted working tree | Code at HEAD; `delegate-at-testing-2026-11-28.md` J4 | Commit the working tree and re-test |

Counts: 0 Blocker, 0 Major new, 1 Minor, 2 Observation new.

## Reconciliation with earlier records

The 2026-11-28 audit and the pre-audit (A-01) were read first; the results above were formed from the app and the code.

- **Agreed:** 2.5.7 not present; 2.5.8 passes by spacing, with D-26 an observation; 3.2.6 not present (D-24); 3.3.7 passes; 3.3.8 passes on the Keycloak page.
- **Disagreed:** 2.4.11 was a Pass on 2026-11-28 ("no sticky overlays", a hit test of 14 Tab presses). It was a Pass only in the desktop sample. The same audit's own D-11 and D-23 (phone menu, dialog height) describe 2.4.11 failures at HEAD, and the AT record saw focus going behind the phone menu. Today's 2.4.11 is Fail at HEAD, and Fail (Minor) in the working tree because of N-01. The earlier "Pass" should be corrected.
- **Missed by earlier records:** N-01 (Tab wrap in a scrolling dialog), N-02 (focus on "Sign out" in the expiry warning), and the 3.2.6 hazard that the statement, sign-in, 403 and 404 pages sit outside `Layout`.
- **Not done in the earlier records, done now:** target sizes across 45 routes at two widths, instead of the sign-out link only; the Keycloak page through the real BFF.

## Accessibility statement

No edit was made. Both statements (`apps/*/src/pages/AccessibilityStatementPage.tsx`) still say WCAG 2.1 AA (BL-106 / BL-314 / BL-315). When the target is raised to 2.2 AA the statement must:

- say the standard is WCAG 2.2 AA, and the date it was last tested (13 December 2026 for the six new criteria, by an AI delegate; 28 November 2026 for the rest);
- list 2.4.11 under non-compliance if N-01 is still open when published (the dialog Tab-wrap, at high zoom or small screens), with the date it will be fixed;
- not claim 2.5.8 passes with confidence beyond "tested on a sample; undersized targets meet the spacing exception";
- say that sign-in is done by the institution's identity provider and that the service does not control the accessibility of those pages (3.3.8), if federation is used;
- keep saying it has not been tested by an independent human auditor or by disabled users;
- be linked from every page, including the sign-in, 403 and 404 pages (D-24; and see the 3.2.6 constraint above).

## Still needs an independent human auditor and disabled users

1. Ratification of every result here, and a judgement on the two inferred parts: populated admin tables (2.5.8) and the admin long tail (3.3.7).
2. The checkbox-with-label point under 2.5.8 and the "scrolled out of view" point under 2.4.11 (N-01): are they Fail or Pass in the auditor's reading?
3. Phone-menu and dialog behaviour with a real screen reader (VoiceOver on iOS, TalkBack), a switch user and a voice-control user: focus return, Escape, and 400% zoom.
4. Target sizes by touch, by someone with tremor or limited dexterity, on the sidebar, the dialogs and the dense admin tables.
5. Sign-in with a password manager, voice control and a screen reader on Keycloak, **with OTP or WebAuthn turned on**, and on the institution's own identity provider.
6. Whether staff actually find the UUID entry (N-03) a barrier.

## Not checked

- MFA, OTP, WebAuthn, password reset, registration and the Keycloak account console: not enabled in the realm.
- The institution's federated identity provider: not part of this service.
- Populated admin tables and lists with real data (the mocked API returns empty lists for most admin pages); the live signed-in app with demo accounts was not used, as the task named the mocked setup.
- Pages not in the 45-route sample (the admin long tail, about 40 further routes) for target size and focus; covered by shared components and code search only.
- Real touch input, zoom by browser (400% was emulated with a 320×256 viewport), and any assistive technology.
- Shift+Tab wrap in dialogs (same mechanism as N-01, not run).
- Generated documents (PDF, email): none of the six criteria applies to them.
- The result against the HEAD commit was not re-run in the browser; it is from the code and the 2026-11-28 AT record. The working tree was not changed.

## Backlog-ready lines

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| Scroll a wrapped-to control into view in scrolling dialogs (WCAG 2.4.11) | Defect | Accessibility | P2 | S |
| Session-expiry warning: focus "Stay signed in" first, not "Sign out" | Defect | Accessibility | P2 | S |
| Playwright guard for the Keycloak sign-in page: autocomplete, paste, show-password, lang | Tech debt | Accessibility | P3 | S |
| Replace raw Person ID and Enrolment ID fields with a search picker in admin forms | Improvement | Accessibility | P3 | M |
| (Existing work, add to detail) BL-315 / D-24: put the statement and help link in one shared footer used by Layout, sign-in, 403, 404 and the statement page | n/a | Accessibility | n/a | n/a |
| (Existing work, add to detail) BL-321 and BL-323: commit the working-tree fixes before the statement is raised to WCAG 2.2 | n/a | Accessibility | n/a | n/a |
