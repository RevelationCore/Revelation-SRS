# Delegate dry runs of the evaluator pack (BL-109)

> Date: 2026-11-28. Three AI delegate evaluations under the product owner's delegation, following [TRY.md](../../../TRY.md) and the [appraisal pack](../README.md) as a newcomer would. **None of these is a session with an independent human evaluator.** They show where the pack, the environment and the product fail a newcomer. They cannot measure real users' satisfaction, trust or intention to adopt, and they do not discharge the phase 2 exit-gate item "three facilitated dry runs with independent evaluators" in the [testing and appraisal implementation status](../../product/testing-appraisal-implementation-status.md).

## Sessions

| Session | Profile | Journey | Completed? | Time (delegate wall-clock) | Blocker / Major / Minor / Observation |
|---|---|---|---|---|---|
| [Dry run 1](dry-run-1-registry-manager.md) | Registry manager, mid-sized English university | B: registry operational review (`registry`) | Yes, by the "no decision available" route; the decide path couldn't be exercised from the seeded data | about 10 min | 0 / 2 / 5 / 4 |
| [Dry run 2](dry-run-2-student-experience.md) | Student-experience lead | A: student module choice (`alice.demo`, `bob.demo`) | Attempt 1: no (BL-516 404). Attempt 2, after a full restart: yes, through "Add module". The "Module selection" proposal route failed | about 3 min + 2 min | 1 / 3 / 4 / 3 |
| [Dry run 3](dry-run-3-it-evaluator.md) | IT evaluator, prospective adopting institution | TRY.md setup and lifecycle, the scenario change, a Journey C check (`chair`, `examiner`) | Lifecycle: yes. Journey C: partly. Clean clone: not exercised | about 14 min | 0 / 2 / 6 / 4 |

The delegate times measure the session, not a person. A person would take the pack's recommended 25 to 35 minutes per journey.

## What repeated across sessions

1. **The seeded scenarios don't stage the pack's goals.** Journey B's "decide an eligible pending request" had nothing to decide (dry run 1). Journey A's "prepare a selection proposal" failed because the scenario's rule set is on BSc Computer Science while Alice is on the MEng (dry run 2). Journey C's pending board has no data pack, quorum or conflicts (dry run 3). In all three, the journey could be "completed" only by explaining an absence. This is the biggest single gap in the pack.
2. **Environment state can be stale in ways that reset doesn't fix.** BL-516 persisted after a post-fix reset and cleared only after a full stop and start. Reset also prints a persona-provisioning skip warning, and status prints raw SQL errors when the stack is stopped (dry runs 2 and 3).
3. **Raw internal identifiers and codes leak into the interface.** UUIDs in the staff registration-request queue and in "Candidate profiles: enrolment ID". Lowercase status codes ("waitlisted", "override"). Developer error strings ("No programme rule set is configured for this enrolment's programme", "ExamBoardDataPack '…' not found") (dry runs 1, 2 and 3).
4. **Irreversible or consequential actions don't state their prerequisites or consequences.** Staff "Withdraw" and student "Register for this module?" are inline two-click confirmations. "Ratify board" is offered before a pack or decision exists (dry runs 1, 2 and 3).
5. **Story and context text contradicts the data.** Login persona cards versus the records. "Data resets every 24 hours" versus "Next reset: not scheduled". Real dates (28 Nov 2026) shown next to a demo date of 14 November 2025. The launch summary suggests `registry` and `alice.demo` on the exam-board scenario (dry runs 1, 2 and 3).
6. **Some things worked well in every session:** the demo-account panel on both login pages, the Alpha/scenario banner, the clear empty-queue messages, the launch summary, the 2-second stop, the deterministic 63-second reset, and role-differentiated read-only messaging for the examiner.

## BL-516 (portal persona 404)

- Seen in dry run 2, attempt 1, for both `alice.demo` and `bob.demo`, even though the demo data had been reset **after** the fix (`e603b4b`).
- Cleared by a full `pnpm evaluate:stop` and `pnpm evaluate` in dry run 3. It stayed clear through a later reset, through the exam-board switch, and on the closing stack.
- Dry run 1 used only the admin console, on data loaded before the fix.

## Closing environment state

At 19:08 GMT the shared stack was left running in the default scenario: started at 19:07:34 by `pnpm evaluate`, "S3 — Module Selection Peak (module-selection)", with all six services passing `pnpm evaluate:status`, and `alice.demo` loading SN0000001. The probes in dry run 3 (a refused ratify on the exam-board scenario) and dry run 2 (an approved CS101 request, removed by the later reset) don't survive in the closing data. No `pkill` was needed, and no `.env`, code, backlog or pack file was changed.

## Still needs real evaluators

- **Independent human sessions** for all three journeys, as the phase 2 exit gate requires. They are the only source of comprehension, trust, satisfaction and adoption evidence.
- **Assistive-technology use** (screen reader, keyboard-only, zoom) of Journeys A and B.
- **A true clean-clone setup** on a fresh machine, including Windows/WSL and Linux.
- **Domain judgement on governance:** whether a chair, an external examiner and a quality officer can tell recommendation, decision, ratification and publication apart, and who records the examiner's sign-off.
- **Real timing and hesitation data.**

## Backlog-ready lines

These are for the product owner to triage. None has been added to `docs/product/backlog.csv`.

| Title | Type | Area | Priority | Size |
|---|---|---|---|---|
| Seed decidable work for appraisal journeys: a submitted proposal and a pending registration request in `module-selection`, and a mid-way board (pack, quorum, conflict, pending decision) in `exam-board` | Defect | Demo data / appraisal | P1 | M |
| Put the `module-selection` programme rule set on Alice's programme (or move Alice to BSc CS) so Journey A's proposal route works | Defect | Demo data | P1 | S |
| `pnpm evaluate:reset` must restart the app processes (or refresh the tenant cache) so that a data-tenant change takes effect without a stop and start | Defect | Evaluator environment | P1 | S |
| Wire up or remove the admin dashboard "Quick student search" stub (and fix its `STU-0001` placeholder) | Defect | Admin UI | P2 | S |
| Show the student name, number and module title in the staff registration-request queue instead of UUIDs | Defect | Admin UI / module registration | P1 | S |
| Disable "Ratify board" until a pack and a Ratify decision exist, state the prerequisites, and map the `ExamBoardDataPack not found` error to plain language | Defect | Admin UI / exam boards | P1 | S |
| Student-facing message when no programme rule set exists ("module choices aren't open online yet") instead of the internal error | Usability | Portal / module selection | P2 | S |
| Filter the portal "Add module" catalogue by programme and level, add a period selector, and show places remaining | Usability | Portal / module registration | P2 | M |
| Label student requests as requests ("Request this module? Staff approval needed") and name the module on the pending-request card | Usability | Portal / module registration | P2 | S |
| Replace the endless spinner on "My modules" and "Timetable" with an error or empty state when the student or enrolment can't be loaded | Defect | Portal | P2 | S |
| Map raw registration status codes ("waitlisted", "override") to value-set labels with a short explanation in the admin and portal | Usability | Admin and portal | P2 | S |
| Make the login persona story cards and the "Data resets every 24 hours" banner match the loaded scenario and the actual reset schedule | Defect | Demo data / UI | P3 | S |
| Show demo-clock dates for actions taken in the demo (request submitted, registration date) | Usability | Demo data / UI | P3 | M |
| `evaluate:status` on a stopped stack: replace the raw SQL error with "not running", and investigate the 31-second runtime | Defect | Evaluator environment | P3 | S |
| Launch summary prints the personas suited to the started scenario (`chair` and `examiner` for `exam-board`) | Usability | Evaluator environment | P3 | S |
| TRY.md: guard `cp .env.example .env` against overwriting, and say "if in doubt, stop and start" for stale state | Docs | Evaluator pack | P2 | S |
| Name a starting student per journey in the appraisal pack (for example SN0000002 for the waitlisted story) | Docs | Evaluator pack | P2 | S |
| Candidate profile lookup by student number or name instead of enrolment ID | Usability | Admin UI / exam boards | P2 | S |
| Hide "New board" for read-only roles, and say on the board who records the external examiner's sign-off | Usability | Admin UI / exam boards | P3 | S |
| Mark CI-only and performance scenarios in `demo:list` as not for evaluators; check `pgr-lifecycle` schema 0018 against 0023 | Docs | Demo data | P3 | S |
| Show the module credit total against the expected annual credit on the portal's "My modules" | Usability | Portal | P3 | S |
| Run the three facilitated dry runs with independent human evaluators (BL-109 remains open for this) | Appraisal | Evaluator pack | P1 | M |
