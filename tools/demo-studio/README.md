# Revelation Demo Studio

Local tooling for turning academic journeys into narrated, multi-character screen recordings. It drives the application from the outside; it does not change SRS permissions, workflow rules or data models.

## Start

From the repository root, with dependencies installed:

```sh
pnpm demo:studio
```

Open **http://127.0.0.1:4318**. Install the Playwright browser if this machine does not already have it: `pnpm exec playwright install chromium`.

The starter adapts a small part of **AJ-18**: Alice requests CS101, Alex in Registry approves it, and Alice sees the registration. It is not a demonstration of the complete Northbridge diet/capacity narrative. All 40 source narratives are browsable; creating a storyboard from one produces a **planned** scene, not an executable implementation claim.

1. Edit scenes and narration in **Storyboard**. Each scene identifies a character and a browser tab.
2. Choose portraits and voices in **Cast & voices**.
3. Save the storyboard. The prototype keeps one editable project locally; run history retains a snapshot of every recorded project.
4. Choose **Rehearsal** and **Local voices** on macOS, then **Record this story**.
5. Open **Recordings** to preview or download the MP4, WebVTT, SRT and transcript.

Rehearsal uses a small, explicitly labelled module-request simulator. It verifies the studio's sequencing, session isolation, narration and media export. It is **not evidence that the SRS journey works**. The simulator supports the starter’s module-request flow, with three selectable modules and separate sample requests in the student and staff views. The six-scene starter shows navigation into Add a module, review, submission and confirmation, the staff queue, approval, and the student outcome.

## Live application recording

Live mode uses the real local SRS, real sign-in and real writes against your prepared synthetic demo data. The studio never resets a database, starts an SRS service, provisions users or changes roles.

Prepare the existing `module-selection` demo scenario using the repository's evaluator/demo tooling, then check:

- Both apps, their BFFs, the API and Keycloak are running.
- `alice.demo` has an active enrolment and CS101 is available in **Add module**, not already registered or pending.
- The `registry` account can review module registration requests.
- The queue contains exactly one matching Alice/CS101 row after the request. Ambiguous rows cause a failure rather than clicking an arbitrary record.

Set the following in the environment **before starting the studio**:

| Variable | Purpose |
|---|---|
| `DEMO_STUDIO_PASSWORD` | Demo sign-in password shared by the cast |
| `DEMO_STUDIO_PASSWORD_ALICE`, `DEMO_STUDIO_PASSWORD_REGISTRY` | Optional per-character overrides, using the character ID |
| `DEMO_STUDIO_PORTAL_URL` | Portal origin, default `http://localhost:5174` |
| `DEMO_STUDIO_ADMIN_URL` | Admin origin, default `http://localhost:5173` |
| `DEMO_STUDIO_PORT` | Studio port, default `4318` |

Only local application origins are accepted. Login happens before capture. Browser cookies and passwords are neither persisted to the storyboard nor included in exports. Browser contexts are isolated per character; named tabs survive scene changes.

The starter has been exercised end-to-end against the rehearsal simulator. Its live selectors were mapped to the current SRS pages, but a live run must still be verified against a prepared scenario. Re-running a write journey requires restoring its starting state with the existing demo tooling.

## Narration and timing

- **Local voices:** macOS `say`, with an installed voice selected per character. No external requests or API key. The starter uses Samantha and Daniel.
- **Provider narration:** reuses `tutorials/scripts/lib/tts.mjs`. Open **Provider settings**, select ElevenLabs or OpenAI, enter your API key and click **Save provider**. Environment variables `TUTORIAL_TTS_PROVIDER`, `TUTORIAL_TTS_API_KEY` and optional `TUTORIAL_TTS_MODEL` remain a fallback until app settings are saved. Each character's provider voice overrides the global voice. Provider mode sends the narration text to the configured service and may incur usage charges.
- **Silent preview:** explicitly selected; generates timed captions and a silent audio track. Missing voice credentials do not silently produce a purportedly narrated film.

Narration is generated first. Scenes last at least as long as their narration and browser actions. Capture samples the active Playwright page up to fifteen times per second, stores actual frame times, then renders a 30 fps MP4 with FFmpeg. This preserves real session/tab switches without guessing offsets in separate page videos. A separate enhanced pointer is composited at 30 fps with eased curved movement, target outlines and click rings. Page content is sampled, so fast application animations still do not have native 30 fps motion.

The player includes chapter buttons for jumping to individual scenes. The export includes scene numbers and application/tab labels, original vector portraits, the current character/role, scene titles and burned-in captions. Caption cues use proportional word timing, not forced audio alignment. Each browser step can use a `cue` fraction (0–1 of the narration duration) to begin near the relevant phrase, and `pauseAfter` (0–20 seconds) to allow reading. These are approximate speech cues, not word-level alignment. Scene starts have a two-second orientation hold, cursor movement takes 1.25 seconds plus a half-second target hold, and scenes end with at least three seconds to read the outcome. Local speech runs at 150 words per minute.

## Browser steps

Edit steps as JSON in the scene's advanced editor. Supported actions: `goto`, `reload`, `click`, `fill`, `select`, `press`, `drag`, `assert`. Targets use accessible roles, labels or exact text. There is no arbitrary JavaScript or shell execution from a storyboard.

```json
[
  { "action": "goto", "path": "/modules/add" },
  {
    "action": "click",
    "target": { "by": "role", "role": "button", "name": "Add module", "withinText": "CS101" }
  },
  {
    "action": "assert",
    "target": { "by": "role", "role": "button", "name": "Confirm", "withinText": "CS101" }
  }
]
```

`focus: true` on a visible assertion moves the pointer to the outcome and highlights it. `cue` and `pauseAfter` are optional per-step pacing controls.

`withinText` scopes a control to a table row; `rowText` further narrows that row. `hasText` filters the target itself. An assertion may set `state: "hidden"` to require that no matching element remains. A new tab's first scene must navigate. Every scene ends with an assertion; all scenes must be marked ready before recording. Missing/ambiguous controls, failed assertions, application exceptions and rendering failures stop the run. Only complete runs expose downloads.

## Files and checks

Source is under `tools/demo-studio/`. Local state and generated media are in its git-ignored `.data/` directory. Each run keeps its storyboard, log, scene clips, capture timing, narration and final exports. Raw screenshot frames are removed after each successfully rendered scene. Failed runs can retain frames for diagnosis.

```sh
pnpm demo:studio:test
```

Tests cover storyboard validation, planned-scene blocking, captions, local API protections, character-session isolation and editor behaviour/accessibility at desktop and mobile sizes. A narrated rehearsal also exercises the full recording and FFmpeg pipeline; it is separate from the fast test command.

Current limits: one editable project, one recording at a time, local use, two portrait variants, JSON step editing and macOS-only offline narration. Provider narration and live SRS recording require their corresponding configuration. No automatic reconstruction of prior scene state, talking-avatar animation, external publishing or arbitrary narrative-to-automation generation is included.

## Voice auditions and delivery

In **Cast & voices**, each character has a delivery style, voice pace, optional written instructions and a **Preview voice** button. Edit the preview sentence (up to 400 characters), choose local or configured provider narration, then generate and play it. Unsaved cast settings are used for auditions; use **Save cast** to preserve them for future sessions. Full recordings use those same character settings through the same narration function.

- **OpenAI:** sends style and written delivery instructions in the separate `instructions` field, plus pace via `speed`. Instructions are never concatenated into spoken text. Use an instruction-capable Speech API model, such as the existing `gpt-4o-mini-tts` integration.
- **ElevenLabs Multilingual v2:** style presets map to consistency/variation settings (`stability`), with pace sent as `voice_settings.speed`. These presets are suggestions, not a guarantee of a particular emotion. This endpoint does not accept a free-form delivery-instructions field. Leave written instructions blank when using ElevenLabs.
- **Local macOS voices:** pace changes the `say` speaking rate. Local voices do not interpret written directions or the style preset; leave written instructions blank.

Unsupported written instructions cause an actionable error before synthesis rather than being read aloud or silently ignored. Preview status reports failures and allows retrying.

A new provider preview makes one synthesis request and may incur provider charges. Identical previews reuse saved MP3 audio, including after a studio restart. Text, voice, provider/model or delivery changes produce a new cache entry. Simultaneous identical auditions share generation. Playing a preview only reads a local audio file. The preview cache is under `.data/previews/`; full film narration is still regenerated on each recording run.

Provider request behaviour follows [OpenAI's Speech API](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create) and [ElevenLabs' speech endpoint](https://elevenlabs.io/docs/api-reference/text-to-speech/convert). Saved API keys stay on the local server, outside project snapshots and browser responses.


### Saving provider credentials and choosing ElevenLabs voices

1. Open **Provider settings**, choose **ElevenLabs**, paste your API key, and select **Save provider**. The key field clears after saving; leaving it blank on a later save preserves the current key for that provider.
2. Select **Load ElevenLabs voices**. This checks the saved key using the [ElevenLabs voice catalogue endpoint](https://elevenlabs.io/docs/api-reference/voices/search), including all result pages. The key needs permission to read voices and generate speech. Loading voices does not generate narration.
3. Open **Cast & voices**. Choose a named **ElevenLabs voice** for each character. Labels include accent and gender where available. Existing OpenAI voice names must be replaced with ElevenLabs voice IDs. Use **Preview voice** with provider narration to audition the selection, then **Save cast**.
4. Choose provider narration when recording. Preview and recording both use the saved provider and character voice settings. ElevenLabs uses `eleven_multilingual_v2`; leave free-form delivery instructions blank and use style and pace instead.

Credentials are stored unencrypted at `.data/private/provider.json`, with directory permissions `0700` and file permissions `0600`. This directory is ignored by Git and is not served by the app. Saved settings take precedence over environment variables, including after restart. **Remove key** clears the saved credential and disables provider narration without falling back to an environment key. Switching providers requires a key for the selected provider. Credentials are captured separately at the start of each recording so later settings changes do not alter an active run.

## Other applications: Revelation Modeller

`lib/applications.mjs` contains the small application-profile boundary. Existing
projects omit `applicationProfile` and continue to use SRS, its `AJ-nn` references,
Portal/Admin sessions and Keycloak authentication. A `modeller` profile accepts
`RM-nn` references and a single `modeller` application at
`DEMO_STUDIO_MODELLER_URL` (default `http://127.0.0.1:8765`). It has no login or
rehearsal simulator: it records the real local editor in fresh browser contexts.

The sibling `revelation-modeller/tutorials/scripts/demo-studio.mjs` imports this
Studio rather than copying its recorder. From that repository run
`npm run tutorial:studio` for port 4319, `npm run tutorial:check` for action checks,
and `npm run tutorial:record` for a silent live preview. Its documentation is in
`docs/tutorial-video/recording.md`. Build and serve Modeller's `dist/` first.
The SRS Studio on port 4318 and its existing data remain separate.

`createStudio` now accepts `starterProject`, `catalogueEntries`, `dataDir` and
`providerDataDir`; all defaults preserve the SRS workspace. Modeller supplies its
own project/run directory and uses the existing SRS provider directory directly.
Voice previews and full recording share that provider configuration. Keys are
never copied into Modeller. Provider settings changes affect both workspaces;
cast/project saves affect only the workspace in which they are made.

Browser targets additionally accept exact role matching (`exact: true`), tabs,
menu items and named scopes, for example:

```json
{ "action": "assert", "target": { "by": "label", "name": "Element: Student", "within": { "role": "region", "name": "Model diagram" } }, "state": "hidden" }
```

An `assert` step may provide `value` to check a form control's actual value.
Scoped absence checks prevent a record elsewhere in the UI from satisfying a
canvas outcome. The existing pacing, pointer, narration and media pipeline is
used unchanged apart from application-aware chapter labels. Modeller does not yet
add file-picker or download actions; later authoring tutorials
must extend the shared dispatcher with their own validated outcomes.

`press` supports Enter, Escape, Tab and arrow keys with an optional `repeat`
from 1–20 (300ms between presses). It uses the same accessible target and pointer
approach as other actions; Modeller uses its existing keyboard resize separator.


### Visible authoring and rerouting

`drag` performs real mouse-down/move/up with an eased pointer path. `destination`
is an accessible target; optional `position` is normalized x/y (0–1) inside it,
and `duration` is 0.5–10 seconds (default 2.5). It handles native HTML palette drops
and SVG pointer drags through the same dispatcher. `typingDelay` on `fill` displays
character entry at 0–250ms per character. Existing SRS recipe behavior is unchanged.

Assertions can set `attribute` (`d`, `transform`, `aria-checked`, `aria-expanded`),
`rememberAs` and then `differsFrom` to require an observed change. Missing snapshots,
empty values and unchanged outcomes fail. Before/after values are retained in scene
capture events. For zero-height horizontal SVG paths, `state: "attached"` checks
exactly one attached path; pair it with visible label checks. Pointer focus requires
a visible assertion. Modeller uses normal motion; SRS retains reduced motion.
Neither path injects model data or simulates application routing.

## Short overview films

Scenes may optionally declare `duration` (1–120 seconds) and `setupSteps` (up to 40
existing actions, ending with an assertion). Setup establishes a static shot through
the real UI before capture; it is separately logged in `capture.json`. Do not use it
to imply an operation happened on camera. The ordinary `steps` remain recorded and
must still end with an outcome assertion.

Fixed-duration scenes use a 0.2-second opening hold and no implicit per-step pauses.
Explicit `pauseAfter`, smooth pointer movement and drag duration still apply. Audio
longer than the budget fails before recording; actions leaving less than 0.25 seconds
for the result fail instead of being truncated. Silent narration uses the fixed
duration. Without `duration`, the original tutorial timing is unchanged.

The storyboard shows these timing constraints and off-camera preparation separately.
Edit preparation and budgets in the source recipe, then load the configured recipe
and save to update an existing workspace. The Modeller 30-second overview is an
example; its ten shots total 30 seconds and include one continuously captured drag.

For static establishing shots, `showPointer: false` hides the enhanced pointer.
The manufacturing drag keeps it visible. Existing scenes show it by default.

Setup steps honour explicit `pauseAfter` values for settling animations before the
next preparation action. Button role targets accept boolean `pressed` to verify
selection via `aria-pressed`; a strict match can enforce a single selected item.

## Editorial presentation helpers

`lib/presentation.mjs` reuses the existing encoder for completed recordings:
`renderWithoutPresenter` retains the actual application footage, headings,
composited pointer and audio, replaces the presenter band with centred captions,
and returns cue timings. It accepts only Studio’s standard 1280×900 export.
`renderTitleCard` renders a supplied title image and sound into a compatible clip.
The existing `assemble` and `subtitleFile` helpers combine clips and shifted cues.
These are optional export helpers, not another recorder; ordinary SRS recording
and presentation defaults are unchanged. Modeller’s `present-overview.mjs` shows
how to retain source-run evidence and avoid repeating paid synthesis.
