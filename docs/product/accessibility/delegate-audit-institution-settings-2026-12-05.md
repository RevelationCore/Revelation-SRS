# Accessibility audit (AI delegate): Institution settings screen, `/tenant-admin/config` (BL-633, presentation review for BL-650)

> **AI delegate accessibility audit under the product owner's delegation, following WCAG-EM against WCAG 2.2 AA. It is not a certified or third-party audit, and does not replace testing with disabled users.**

| | |
|---|---|
| Date | 2026-12-05 |
| Version audited | branch `phase-1-security-isolation`, HEAD `845646b` plus the uncommitted working tree (`InstitutionSettings.tsx`, `TenantConfigPage.tsx`, `api/settings.ts` and the other modified files in `git status`), audited as found. No worktree. |
| Conformance target | WCAG 2.2 Level A and AA (55 success criteria), judged for this one page |
| Method | Live evaluation stack (admin `http://localhost:5173`, API, BFF and Keycloak already running; nothing started or stopped). Real Keycloak sign-in as `sysadmin` (roles `tenant-administrator` + `system-administrator`: can edit) and as `registry` (`registry-administrator` only: read only). The catalogue (53 settings, 14 sections) was the real `GET /api/v1/tenant/configuration/catalogue`. `PUT .../sections/{section}` was **mocked in the browser** (200, 422 with `errors[]`, 500) so no shared data was changed. `GET /api/v1/programmes` was mocked (30 programmes) for the checklist-list state because the real call returns 403 for a tenant administrator (IS-10). The catalogue response was also altered in the browser to add `unrecognised` values and a 500. |
| What this method cannot show | Real screen-reader speech (the accessibility tree and ARIA snapshots were read, nothing was heard); Firefox and Safari (Chromium only); a real 422 from the API (the `errors[].field` shape was taken from `apps/api/src/routes/tenant-admin.ts` and `packages/ui/src/api/client.ts`); touch and voice control; whether the plain-language wording is understood by registry and compliance staff (BL-650 asks for a review with those readers). |
| Auditor | AI delegate (accessibility-auditor agent), independent of the builder |

### Tools

- Playwright (`@playwright/test` 1.65.1, Chromium headless) at 1280×800, 640×450 (200%), 320×256 (400%), forced colours emulated (`forcedColors: active`).
- `@axe-core/playwright` 4.14.0, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `best-practice`. A floor, not evidence of a pass.
- In-page scripts (kept outside the repo): focus tracking at 100 ms intervals across a save, a Tab traversal of the whole page (135 stops) with an obscured-focus test (`elementFromPoint`) and a focus-indicator test, WCAG relative-luminance contrast of computed colours, target size and spacing, text-spacing overrides (line-height 1.5, letter-spacing 0.12em, word-spacing 0.16em, paragraph spacing 2em), reflow with and without the app shell, ARIA snapshots, scans of the rendered wording for internal codes.
- Code reading of `InstitutionSettings.tsx`, `TenantConfigPage.tsx`, `packages/ui` `Input.tsx`, `Card.tsx`, `StatusNotice.tsx`, `apps/admin` `Layout.tsx`, `packages/domain/src/settings-catalogue.ts`.

### Sources

| Source | Version |
|---|---|
| W3C, Web Content Accessibility Guidelines (WCAG) 2.2 | W3C Recommendation, REC-WCAG22-20241212 (12 December 2024) |
| W3C, WCAG-EM | 1.0, Working Group Note, 10 July 2014 |
| The Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (SI 2018/952) | As in force |
| `docs/product/accessibility/delegate-audit-2026-11-28.md`, `delegate-at-testing-2026-11-28.md` | Read for method and for the findings this page inherits (D-01, D-04, D-07, BL-514) |
| `docs/product/backlog.csv` BL-633, BL-650, BL-514 | Working tree |

I did not re-read the W3C pages afresh in this run; the criterion wording and the 55-criterion list are those cited in the 2026-11-28 record (same Recommendation).

## Scope and sample

One page, `/tenant-admin/config`, "Institution settings", with the shared components it uses. The Tenants panel at the bottom of the page (system administrators only, `TenantsPanel` in `TenantConfigPage.tsx`) is outside this audit; it is the same panel the 2026-11-28 record covered (D-12 placeholder-only labels apply to its create form).

| State or component | How it was covered |
|---|---|
| Tenant administrator, editable | Live, all 53 settings, 14 cards |
| Registry administrator, read only | Live; no inputs, no Save, "In force:" text; axe clean |
| Control types | Radio groups (24 yes/no and choice settings), checkbox lists (3: confirmer roles, allocation priority, read-only channels), Clearing programmes list (30 mocked programmes, scrolls at 256 px), number with unit and range (15), datetime-local (2), text with and without a pattern hint (8) |
| "Use the product default" (46 settings) | Checked (control disabled) and unchecked, by mouse and by Space |
| Filters | Search, "only settings your institution has set" (0 results), "only adoption-checklist settings not yet decided" (20 of 53), no-match message, status count |
| "More about this setting" disclosure | 53 native `details`, opened by Enter |
| Save | Success (status message), 422 with two field errors (alert, per-field message, `aria-describedby`, `aria-invalid`), 500 (alert), Discard |
| Unrecognised-settings notice, load failure | Mocked catalogue |
| Section jump links | Live, keyboard |
| Reflow, zoom, spacing, forced colours, keyboard | As in Tools |
| Random sample | Settings picked at random for HTML inspection: `calendar.division`, `academicYearStartMonth`, `clearing.opensAt`, `institutionName`, `statusCase.retrospectiveConfirmerRoles`, `clearing.programmeIds` |

## Summary

- **Outcome: Fail (conditional).** Of 55 criteria: **30 Pass, 6 Fail, 19 Not present.** axe found no violations in any state (editable, read-only, 422, unrecognised notice, list unlocked).
- The six failures are 1.3.1, 1.4.10, 1.4.11, 2.2.1, 2.4.3 and 2.4.6. Two are inherited from the shell and the shared Input (1.4.10 at 320 px is D-01; 1.4.11 field borders is D-04; 2.2.1 is D-07) and are not new to this screen. The page's own defects are the focus loss on Save and Discard (2.4.3), and the identical control names (2.4.6), with smaller ones.
- **Findings (15): 1 Blocker (inherited), 5 Major (two inherited), 5 Minor, 4 Observation.** Two Major findings are not WCAG failures but should stop sign-off: **unsaved edits are silently discarded when the search or a filter changes (IS-02)**, and **a tenant administrator cannot load the programme list for Clearing programmes (IS-10)**.
- BL-650 presentation: the structure is sound (help text for purpose and default tied to the field with `aria-describedby`, nothing hover-only, keys only in the disclosure), but not met in full: unit, range and "leave empty" hints are not tied (IS-07); seven default explanations show internal decision codes in the main text and one unit renders as "9 month (1 to 12)" (IS-09). BL-650 should stay open until IS-01, IS-02, IS-07 and IS-09 are fixed.

## Results by success criterion

Result is on this page. "Inherited" means the failure sits in the shell or a shared component and is already in the 2026-11-28 record.

| Criterion | Level | Result | Pages or components | Evidence |
|---|---|---|---|---|
| 1.1.1 Non-text Content | A | Pass | Whole page | No images; the only non-text is the spinner (`Spinner`) and decorative icons in the shell |
| 1.2.1 to 1.2.5 Time-based media | A, AA | Not present | | No audio, video or live media |
| 1.3.1 Info and Relationships | A | **Fail** | Number, datetime, text rows | Headings, `fieldset`/`legend`, `dl` and labels are correct (ARIA snapshots). But the unit and range text, and the "Leave empty to leave it unset" hint, are plain `span`/`p` with no id and are not in `aria-describedby` (IS-07); `aria-invalid` sits on a `fieldset` (IS-11) |
| 1.3.2 Meaningful Sequence | A | Pass | Whole page | DOM order is purpose, default, use-default, control, error, disclosure; matches the visual order |
| 1.3.3 Sensory Characteristics | A | Pass | Whole page | Nothing refers to shape, position or colour alone |
| 1.3.4 Orientation | AA | Pass | Whole page | No orientation lock |
| 1.3.5 Identify Input Purpose | AA | Not present | | No field collects the user's own personal data (institution name, UKPRN, codes) |
| 1.4.1 Use of Colour | A | Pass | Source line, errors, status | "Your institution's value" and "Product default" are text; errors are text plus `aria-invalid`; the institution value is also bold |
| 1.4.2 Audio Control | A | Not present | | No audio |
| 1.4.3 Contrast (Minimum) | AA | Pass | Text | Measured: labels 14.6 to 17.9:1; purpose and default 10.35:1; links and summary 7.9:1; card description 4.76:1; page description 4.55:1; error text `danger-700` 6.29:1; saved text `success-700` 5.48:1. Disabled value text 4.34:1 is exempt (IS-14) |
| 1.4.4 Resize Text | AA | Pass | Whole page | 200% (640 px): content reflows in a 416 px main column, no loss |
| 1.4.5 Images of Text | AA | Not present | | |
| 1.4.10 Reflow | AA | **Fail** | Shell (inherited, D-01); disclosure `dl` (IS-04) | At 320×256 the 224 px fixed sidebar leaves `main` 96 px wide: the page cannot be used (`reflow-320.png`). With the sidebar removed, the open disclosure `dl` still overflows 44 px sideways because of an unbroken setting key (`mainScrollW` 364 against 320) |
| 1.4.11 Non-text Contrast | AA | **Fail** | Search, number, text, datetime inputs (inherited, D-04) | Border `neutral-300` on white measures **1.48:1** (26 fields). Invalid border `danger-400` 2.69:1. Checkboxes and radios are native (border about 4.5:1 and above) and pass. Focus ring `primary-500` 4.47:1 passes |
| 1.4.12 Text Spacing | AA | Pass | Whole page | With the spacing overrides nothing was clipped or overlapped; no horizontal scroll at 1280 |
| 1.4.13 Content on Hover or Focus | AA | Not present | | No tooltips, no `title`; help is inline or in a disclosure opened by activation |
| 2.1.1 Keyboard | A | Pass | Whole page | 135 Tab stops reach every enabled control: filters, 14 jump links, checkboxes, inputs (datetime-local has 6 internal stops each), 53 summaries, Save. Space toggles checkboxes, Enter opens `details` and activates Save |
| 2.1.2 No Keyboard Trap | A | Pass | Whole page | Tab left every control; traversal ended at the document end |
| 2.1.4 Character Key Shortcuts | A | Not present | | |
| 2.2.1 Timing Adjustable | A | **Fail (inherited, inferred)** | Shell | The 30-minute idle session (D-07) has no warning. On this page it discards unsaved edits across up to 14 sections. Not re-tested here; no session-expiry code was found in `apps/admin/src` outside `SlcPage` |
| 2.2.2 Pause, Stop, Hide | A | Not present | | The only motion is the loading spinner, shown briefly |
| 2.3.1 Three Flashes | A | Not present | | |
| 2.4.1 Bypass Blocks | A | Pass | Shell and page | "Skip to main content" is first in the tree; a "Settings sections" `nav` of jump links |
| 2.4.2 Page Titled | A | Pass | Page | Title "Institution settings – Revelation SRS" |
| 2.4.3 Focus Order | A | **Fail** | Save, Discard | When Save is pressed the button becomes `disabled` ("Saving…") and focus drops to `BODY`; it stays on `BODY` after a failed save (422 and 500) and after a successful one. Discard unmounts and focus goes to `BODY`. The page has 135 stops, so a keyboard user returns to the top (IS-01; cross-reference BL-514) |
| 2.4.4 Link Purpose (In Context) | A | Pass | Jump links, checklist link | Section names; "Item A-55 (opens in a new tab)" sits under the "Adoption checklist" `dt` |
| 2.4.5 Multiple Ways | AA | Pass | Whole app | Navigation, plus search and jump links on the page |
| 2.4.6 Headings and Labels | AA | **Fail (judgement)** | 46 "Use the product default" checkboxes; 53 "More about this setting" summaries | Identical accessible names, none naming the setting, so a controls list or Tab-by-Tab listening is ambiguous (IS-06). Headings (`h1`, `h2` per card, `h3` per setting) and field labels are descriptive |
| 2.4.7 Focus Visible | AA | Pass | Whole page | Every control type shows a focus indicator in normal and forced colours (ring or outline; radios and checkboxes use the browser outline `rgb(0,95,204)`) |
| 2.4.11 Focus Not Obscured (Minimum) | AA | Pass | Whole page | 135 stops, none under the sticky demo banner or the sidebar (`elementFromPoint` check). Section jump leaves the card top at 69 px, below the banner |
| 2.5.1 Pointer Gestures | A | Not present | | |
| 2.5.2 Pointer Cancellation | A | Pass | Controls | Native controls |
| 2.5.3 Label in Name | A | Pass | Controls | Accessible names contain the visible text |
| 2.5.4 Motion Actuation | A | Not present | | |
| 2.5.7 Dragging Movements | AA | Not present | | |
| 2.5.8 Target Size (Minimum) | AA | Pass (marginal) | Checkboxes 16×16, radios 13×13, links 17 px high, summaries 20 px | The labels are the targets (950×20) and rows are 24 px apart centre to centre, so the 24 px circles touch but do not intersect. The jump links clear by 0.5 px. See IS-15 |
| 3.1.1 Language of Page | A | Pass | Page | `<html lang="en">` |
| 3.1.2 Language of Parts | AA | Not present | | |
| 3.2.1 On Focus | A | Pass | Whole page | No change on focus |
| 3.2.2 On Input | A | Pass | Filters, use-default | Filtering and toggling change content only. (They also reset unsaved edits, IS-02, which is a defect but not a change of context) |
| 3.2.3 Consistent Navigation | AA | Pass | Shell | |
| 3.2.4 Consistent Identification | AA | Pass | Whole page | Every setting uses the same row pattern and wording |
| 3.2.6 Consistent Help | A | Not present | | No help mechanism on the page |
| 3.3.1 Error Identification | A | Pass | 422 state | The alert "The settings were not saved. 2 settings need correcting." plus per-field text ("Must be between 1 and 12.") with `aria-describedby` and `aria-invalid="true"` on the control. See IS-08 for what is missing |
| 3.3.2 Labels or Instructions | A | Pass | All controls | Every control has a label or legend; range and unit are shown. Association of hints is under 1.3.1 |
| 3.3.3 Error Suggestion | AA | Pass (inferred) | 422 state | Mocked messages gave the range; real API wording was not exercised |
| 3.3.4 Error Prevention (Legal, Financial, Data) | AA | Pass | Save | Changes are reversible (edit again, Discard) and audited server-side (BL-632). No confirmation is asked |
| 3.3.7 Redundant Entry | A | Not present | | |
| 3.3.8 Accessible Authentication (Minimum) | AA | Not present | | No authentication on the page (Keycloak is out of scope) |
| 4.1.2 Name, Role, Value | A | Pass | Whole page | Native controls throughout; name, role and state are exposed. `aria-invalid` on a `fieldset` is unsupported but harmless (IS-11); the name ambiguity is under 2.4.6 |
| 4.1.3 Status Messages | AA | Pass | Save, filters | A per-card `p[role=status]` is always in the DOM, so "Institution settings saved." is announced on insertion; the filter count is a status; failures use `role="alert"` |

## Findings

Severity: **Blocker** prevents a group of users completing a core task; **Major**; **Minor**; **Observation**. "SC" is WCAG 2.2; where no criterion is failed the cell says so. Line numbers are in `apps/admin/src/pages/InstitutionSettings.tsx` unless stated.

| ID | SC | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|---|
| IS-01 | 2.4.3 (cross-ref BL-514) | Major | Save and Discard buttons, lines 234 to 241 | The Save button is `disabled={saving \|\| !dirty}`. Pressing it disables it, so focus moves to `BODY` and never returns, after success, after 422 and after 500. After a failed save a keyboard or screen-reader user hears the alert but is back at the top of a 135-stop page and must tab to the failing setting. Discard unmounts when `dirty` becomes false, so focus is lost again. The 2026-11-28 AT record's BL-514 covers the same pattern elsewhere | Focus log at 100 ms: `BODY` during "Saving…", `BODY` afterwards, for 422 and for 200; after Discard `BODY` (`t4`, `t15`) | (1) Keep the buttons focusable: `aria-disabled={saving \|\| !dirty}` and an early `return` in `save()` when `saving \|\| !dirty`; style on `[aria-disabled=true]`. Render Discard always, `aria-disabled={!dirty}`. (2) After a failed save, move focus to the first invalid setting: after `setFieldErrors`, `requestAnimationFrame(() => document.getElementById(firstErrorControlId)?.focus())`, or give the alert `tabIndex={-1}` and a ref and focus it. (3) After success leave focus on Save (the status is announced). The `SettingRow` ids come from `useId`, so lift the first-error id out via a `data-setting` lookup: `sectionRef.current?.querySelector('[data-setting="' + firstKey + '"] [aria-invalid="true"], [data-setting="' + firstKey + '"] input')` |
| IS-02 | none failed (nearest 3.2.2, 3.3.4) | Major | `InstitutionSettings` line 168 with `SectionCard` lines 187 to 188 | Unsaved edits are silently lost whenever the search box or either filter changes. `all={catalogue.settings.filter(...)}` makes a new array on every parent render, so `initial = useMemo(..., [all])` changes and `useEffect(() => setDrafts(initial), [initial])` resets every card's drafts. Typing one letter in Search settings after editing a number resets it, drops "Discard changes", and nothing is announced. A user who edits, then searches for the next setting, loses the edit | Edited `academicYearStartMonth` to 11, typed "a" in the search: value returned to 9, control disabled again, Discard gone (`t12`). Same on toggling a filter | In `InstitutionSettings`, build the per-section arrays once per catalogue before the early returns: `const bySection = useMemo(() => Object.groupBy(catalogue?.settings ?? [], (s) => s.section), [catalogue]);` and pass `all={bySection[sec.code] ?? []}`. In `SectionCard` keep `initial = useMemo(() => draftsFor(all), [all])` (now stable between filter changes). Add a component test: edit, type in the search box, expect the edit to remain |
| IS-03 | 1.4.10 | Blocker (inherited) | App shell: `apps/admin/src/components/Layout.tsx:160, 316` | At 320 CSS px (400% zoom) the fixed `w-56` sidebar plus `ml-56` leave the page 96 px, and `main` has `px-8` and each card `px-5`. The screen cannot be used by a person who needs 400%. This is D-01 of the 2026-11-28 record, not caused by this screen, but it makes the screen unusable for that group | `reflow-320.png`: `mainW` 96, content clipped. At 200% the page works | Fix in the shell (D-01): collapse the sidebar to a menu button below 1024 px and set `ml-0`. No change needed in this page for the shell part |
| IS-04 | 1.4.10 | Minor | Disclosure `dl`, line 298; key `dd`, line 309 | The grid has no `minmax(0, …)` track, so the unbroken monospace setting key (for example `statusCase.retrospectiveConfirmerRoles`) widens the column past the viewport. With the shell out of the way, `main` scrolls sideways by 44 px at 320 px | `mainScrollW` 364 against 320 with all disclosures open; adding the fix below gave 320 | `className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 text-neutral-800 sm:grid-cols-[12rem_minmax(0,1fr)]"` and on the key `dd` add `break-words [overflow-wrap:anywhere]` |
| IS-05 | 1.4.11 | Major (inherited) | `packages/ui/src/components/Input.tsx:12-14` `fieldBorder`; affects search, 15 number, 8 text and 2 datetime inputs | The field border is `border-neutral-300` (#cbd5e1) on white: **1.48:1**, well under 3:1. The invalid border `border-danger-400` is 2.69:1. D-04 in the 2026-11-28 record; not fixed | Computed `borderTopColor` rgb(203,213,225), measured 1.48:1 | In `fieldBorder`: `invalid ? 'border-danger-600' : 'border-neutral-500'` (4.7:1 and 4.76:1 on white; `neutral-500` on the disabled `neutral-100` background is 4.34:1, which is exempt) |
| IS-06 | 2.4.6 (judgement) | Minor | Use-default checkbox, lines 281 to 288; summary, line 297 | 46 checkboxes are all named "Use the product default" and 53 summaries are all "More about this setting". Out of context (a form-controls list, or tabbing and hearing only the name) they cannot be told apart | ARIA snapshot: `checkbox "Use the product default"`; `group: More about this setting`; duplicate-name count 46 and 53 | Give the heading an id (`const headingId = \`${id}-title\``; `<h3 id={headingId}>`). Checkbox: `aria-labelledby={\`${id}-use-default-text ${headingId}\`}` with the visible text in `<span id={\`${id}-use-default-text\`}>`. Summary: `<summary aria-labelledby={\`${id}-more ${headingId}\`}><span id={\`${id}-more\`}>More about this setting</span></summary>`. The visible text stays first in the name, so 2.5.3 holds |
| IS-07 | 1.3.1, 3.3.2 (BL-650: help tied to its field) | Minor | Control, lines 379 to 406 | The unit and range ("days (from 0 to 90)"), the datetime hint and the "Leave empty to leave it unset" hint (2 datetime and the text settings with no default) are not linked to the control; only purpose and default are. A screen-reader user hears the number's min and max from the native attributes but never the unit. BL-650 says help text must be tied to its field | `span.text-sm` and `p.text-xs` have no `id`; `aria-describedby` is `purposeId defaultId [errorId]` for number and datetime | Number: `<span id={\`${controlId}-unit\`}>` and `aria-describedby={\`${describedBy} ${controlId}-unit\`}`. Datetime: give the hint `id={\`${controlId}-hint\`}` and add it. Text with no default: same for the "Leave empty" paragraph (join it to the existing `-hint` id logic at line 399) |
| IS-08 | none failed (3.3.1 passes; best practice) | Minor | Error alert, line 230 | The alert says "2 settings need correcting" but not which. The settings can be 50 rows above (the alert sits at the foot of the card). With a filter on, a failing setting may be hidden. The alert is not linked to the fields | `err.png` | List the failing settings in the alert as links: `errors.map(f => <a href={\`#field-${f.field}\`}>{label}</a>)`, with the row `id`, and clear field errors on the next edit. Together with IS-01 (2) |
| IS-09 | BL-650 (plain language) | Minor | `packages/domain/src/settings-catalogue.ts` lines 196, 269, 299, 308, 317, 376, 534; line 154 | (a) Seven default explanations show internal decision codes in the main text, which BL-650 says must be secondary: "SME-54", "SME-30", "SME-38" (three times), "SME-9", "SME-26". (b) `academicYearStartMonth` has `unit: 'month (1 to 12)'`, so the screen reads "Product default: 9 month (1 to 12)" and "month (1 to 12) (from 1 to 12)". (c) Units are not singular-aware ("1 days"). The "Decided in" rows in the disclosure (23 with BL-, SME- or Phase codes) are secondary and acceptable | Rendered text scan (`t13`) | (a) Remove the code from `defaultRationale` (keep it in `reference`). (b) `unit: 'months'`, and have the screen show only "(from 1 to 12)". (c) Add `unitSingular` or phrase as "Number of days". Have registry and compliance staff read the text, as BL-650 requires; I did not |
| IS-10 | none (functional) | Major | `apps/api/src/routes/programmes.ts:105` (`requirePermission('catalogue:read')`), `packages/domain/src/permissions.ts:175`; the screen at lines 99 and 353 to 355 | `GET /api/v1/programmes` is refused (403) for a user whose roles are `tenant-administrator` and `system-administrator`, because `tenant-administrator` is not in `catalogue:read`. The Clearing programmes setting then shows "The programme list could not be loaded, so this can't be changed here." Real tenant administrators cannot set Clearing programmes, which BL-046 needs. The message itself is clear, but there is no retry and no way forward | Live: `programmes 403` twice on page load for `sysadmin`; screen text as above | Either add `tenant-administrator` to `catalogue:read`, or have the settings screen read programmes from a settings-specific endpoint that `config:write` can read. Decision for the product owner |
| IS-11 | 4.1.2 (Observation) | Observation | Lines 331 and 357 | `aria-invalid` is on a `fieldset` (role group), where it is not supported. The error is still reached through `aria-describedby`, so nothing is lost | | For yes/no and choice groups use `role="radiogroup"` on the `fieldset`'s inner `div` with `aria-invalid`; drop `aria-invalid` from the checklist `fieldset`s |
| IS-12 | 4.1.3 (Observation) | Observation | Lines 156, 231, 293 and `StatusNotice` | (a) The "Institution settings saved." message stays after the user edits again. (b) Field errors stay after the field is changed. (c) The unrecognised-settings notice is a warning but is styled and announced as success (green, `role=status`) | `t15`: status unchanged while dirty | Clear `saved` and the field's error in `onChange`. Add a `tone="warning"` to `StatusNotice` and use it for the unrecognised notice |
| IS-13 | 2.2.1 (inherited, D-07) | Major (inherited) | Shell | See 2.2.1. A page with 53 settings that can take many minutes to complete loses all edits at session end | | Fix D-07 (warning and extension). Consider a leave-page prompt while a card is dirty |
| IS-14 | 1.4.3, 1.4.11 (Observation, exempt) | Observation | Disabled controls when "Use the product default" is on | Disabled value text is 4.34:1 and a disabled selected radio is faint. These are exempt as inactive components, and the "Product default: …" sentence above says the same thing in full-contrast text | Measured | None required. If the value must stand out, add it to the visible default sentence (already done) |
| IS-15 | 2.5.8, structure (Observation) | Observation | Whole page | (a) Targets pass the spacing exception with no margin (24 px centre to centre; jump links 0.5 px). (b) 14 `section[aria-labelledby]` regions add landmarks; the label text is repeated by `h3` and by the `label` or `legend`. (c) On load failure only a bare alert appears, with no retry. (d) No `form` element, so Enter in a field does nothing | | (a) `gap-y-2` on the jump list and `gap-2` on checkbox lists. (b) Drop `aria-labelledby` from the `section`s or use `div`. (c) Add a "Try again" button calling `load`. (d) Optional: wrap each card in a `form onSubmit` |

## BL-650 review (presentation)

| Requirement | Result |
|---|---|
| Help text tied to its field with `aria-describedby`, not hover-only | Partly. Purpose and "Product default" are tied on every control, plus the error. Unit, range and "leave empty" hints are not (IS-07). Nothing depends on hover. The disclosure ("What it changes", "If you change it", "Who decides") is a native `details`, correctly keyboard operable and not tied by `aria-describedby`, which is acceptable for a disclosure |
| Keys shown as secondary detail only | Met for the setting key (inside the disclosure in monospace). Not met for seven default explanations that carry "SME-nn" codes (IS-09a). The unrecognised notice lists raw keys, which is the point of the notice |
| Plain-language wording | Not assessed by people; the rendered text reads plainly apart from IS-09 |

## Reconciliation with earlier records

The brief gave no pre-audit of this screen. I formed my view from the live page first and compared it with the 2026-11-28 audit afterwards.

- **Agreed (still true):** D-01 reflow at 400% (IS-03), D-04 field borders (IS-05), D-07 session timeout (IS-13), BL-514 focus drops after a save (IS-01). The screen inherits them from the shell and the shared Input.
- **Not inherited, already good:** it uses native controls, a labelled `fieldset` per group, per-card status messages that exist before they are filled (the silent-success finding D-13 does not recur), and per-field errors linked by `aria-describedby`, which the earlier record asked for (D-08).
- **New in this audit:** IS-02 (edits discarded on filter), IS-04, IS-06, IS-07, IS-08, IS-09, IS-10.

## Accessibility statement

I did not audit the statement for this page, and the admin statement itself is out of scope. Effect on it: this screen adds failures to the existing admin list rather than a new class. When the statement is next updated it must list, for the Institution settings screen: 1.4.10 (D-01 shell, plus IS-04), 1.4.11 (D-04), 2.2.1 (D-07), 2.4.3 (IS-01), 2.4.6 (IS-06) and 1.3.1 (IS-07), each in plain words, who it affects, and when it will be fixed. Remove each line when fixed. The statement's compliance wording must remain "not compliant" while any of these stands.

## Still needs an independent human auditor and disabled users

- Screen-reader testing of the page with NVDA, JAWS and VoiceOver: the order of purpose, default, control and error; whether the group description on a `fieldset` is read on entry; how a screen-reader user finds the failing setting after a 422 (IS-01, IS-08).
- Speech-input testing of "Use the product default" and "More about this setting" (identical names, IS-06) and of the datetime-local control.
- Keyboard-only and switch users completing an edit of several cards without losing work (IS-02, IS-13).
- 400% zoom and magnification with a real user, after D-01 is fixed.
- Registry and compliance staff reading the 53 explanations (BL-650), including a reader with a cognitive or language need.
- Firefox, Safari and Edge, in particular the native `datetime-local` control.

## Not checked

- Real screen-reader speech, other browsers, touch devices and voice control (Chromium only, no speech).
- A real 422 from the API; the save endpoint was mocked so no shared data was changed. The field-key mapping (`errors[].field` equal to the setting key) was read from code, not exercised.
- The Tenants panel (system administrators), the sign-in pages and the session-expiry behaviour (2.2.1 is inferred from the earlier record and a code search).
- Wording quality for the people BL-650 names.
- The W3C pages were not re-fetched in this run; the criterion list is that of REC-WCAG22-20241212 as used in the 2026-11-28 record.

## Backlog-ready lines

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| Institution settings: keep focus after Save, failed Save and Discard; focus the first failing setting (IS-01, IS-08; BL-514 pattern) | Defect | Admin & portal UI | P1 | S |
| Institution settings: stop discarding unsaved edits when the search or a filter changes; add a component test (IS-02) | Defect | Admin & portal UI | P1 | S |
| Institution settings: tenant administrators cannot load the programme list for Clearing programmes (403 on `catalogue:read`) (IS-10) | Defect | Admin & portal UI | P1 | S |
| Institution settings: name each "Use the product default" checkbox and "More about this setting" summary by its setting (IS-06) | Defect | Admin & portal UI | P2 | S |
| Institution settings: tie unit, range and "leave empty" hints to their field with `aria-describedby` (IS-07; BL-650) | Defect | Admin & portal UI | P2 | S |
| Settings catalogue: remove SME codes from default explanations; fix the month unit; singular units (IS-09; BL-650) | Defect | Platform / content | P2 | S |
| Institution settings: stop the disclosure list overflowing at 320 px; use `minmax(0,1fr)` and wrap keys (IS-04) | Defect | Admin & portal UI | P2 | XS |
| Institution settings: warning tone for the unrecognised-settings notice; clear stale saved and error messages (IS-12) | Defect | Admin & portal UI | P3 | XS |
| Input: field border contrast 3:1 (D-04 / IS-05) and Layout reflow (D-01 / IS-03) | already tracked | | | |
