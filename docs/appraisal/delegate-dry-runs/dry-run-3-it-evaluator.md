# Delegate dry run 3: IT evaluator, TRY.md setup and environment lifecycle (with a Journey C check)

| Item | Detail |
|---|---|
| Date | 2026-11-28, 18:54 to 19:08 GMT (with dry run 2 attempt 2 run inside it, 18:57 to 19:00) |
| App version | Commit `e603b4b` (includes the BL-516 fix) |
| Profile | IT evaluator from a prospective adopting institution. Comfortable with a terminal, Node and Docker, and reads command output, but follows TRY.md rather than the code |
| Pack and journey | [TRY.md](../../../TRY.md) "Start locally" and the lifecycle commands. Then the scenario change that the [appraisal pack](../README.md) requires for Journey C "Exam-board governance review", with `chair` and `examiner` used to confirm that the switched scenario supports the journey |
| Environment | macOS (Darwin 25.6), Node 24.22.3, pnpm 9.15.9, OrbStack (Docker 29.8.2, `orbstack` docker context). The shared stack was already running from 13:13 in `module-selection`. Headless Chromium driven by Playwright |
| Evidence | Command logs `s3-*.log` and screenshots `s3-*.png` in the session scratchpad (not committed) |

> AI delegate evaluation under the product owner's delegation, following the evaluator pack as a newcomer would. It is not a session with an independent human evaluator.

## Summary

- **Lifecycle: completed.** `status`, `stop`, a fresh `pnpm evaluate`, `reset`, `demo:list`, `stop` then `pnpm evaluate --scenario exam-board`, and `stop` then `pnpm evaluate` back to the default all worked with exit code 0, and no lingering BFF processes. Start took 108 s, reset 63 s, stop 2 s and status 31 s.
- **Journey C check: partly completed.** The scenario switched correctly (the banner said "S5 — Exam Board and Ratification"), and the chair and examiner roles behaved differently as the pack says. The pending board has no data pack, quorum or entries, so the governance state could be explained but not exercised. "Ratify board" was offered before any pack or decision existed, and the server refused it with a developer error.
- **Not exercised:** the true clean-clone path (`cp .env.example .env`, a first `pnpm install`, first-time image pulls). The repository's `.env` was off-limits, and dependencies were already installed.
- **Time:** about 14 minutes of delegate wall-clock, mostly waiting on start (three times about 108 s) and reset (63 s).
- **Findings:** 0 Blocker, 2 Major, 6 Minor, 4 Observation.

## Step log

| # | Instruction (TRY.md or pack) | What happened | Time | Result |
|---|---|---|---|---|
| 1 | Prerequisites: "Node.js 22+, pnpm 9+ and a running Docker-compatible engine" | Node 24, pnpm 9.15.9 and OrbStack were present. The Docker CLI worked **without** `DOCKER_HOST` because the `orbstack` docker context is active, so TRY.md needs no `DOCKER_HOST` line for `pnpm evaluate` (that variable matters only for the developer integration tests) | 0.5 min | Pass |
| 2 | `cp .env.example .env` | **Not run.** `.env` already exists, and the brief forbids editing it. Comparing keys: `.env` lacks `MIGRATION_DATABASE_URL`, `EMAIL_TRANSPORT`, `EMAIL_FROM_ADDRESS`, `METRICS_PORT` and `PORT`, which `.env.example` has. TRY.md doesn't say what to do when `.env` already exists | 0.5 min | Not exercised (F3-07) |
| 3 | `pnpm install` | 1 s; already up to date. pnpm printed an "Update available! 9.15.9 → 12.23.0" banner | 0.1 min | Pass (Observation F3-12) |
| 4 | `pnpm evaluate:status` (stack running) | Six services PASS, plus the scenario and demo clock. Took **31 s** with no progress output | 0.5 min | Pass (F3-05) |
| 5 | `pnpm evaluate:stop` | 2 s: "Stopped the evaluator applications and 4 container(s) started by this session. Data volumes were preserved." No BFF or API processes left (checked with `pgrep`) | 0.1 min | Pass |
| 6 | `pnpm evaluate:status` (stack stopped) | Six FAIL ECONNREFUSED lines, which is fine. Then a raw SQL "Error: Failed query: select "demo_status"…" and `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL` / `ELIFECYCLE` | 0.1 min | Minor (F3-04) |
| 7 | `pnpm evaluate` (fresh start, default scenario) | "Evaluation environment ready in 108.8s", with a clear summary: URLs, personas, scenario, lifecycle commands and the scenario-change hint. 14 personas provisioned | 2 min | Pass |
| 8 | Check the running stack (BL-516) | `alice.demo` now loads (SN0000001, MEng Computer Science, Enrolled). `registry` still sees 1,000 students. A reset after the fix had **not** cleared the 404 on the old processes (dry run 2). This full restart did | 0.5 min | Pass (F3-01) |
| 9 | `pnpm evaluate:reset` | 63 s; 11/11 validations. A test registration made in dry run 2 attempt 2 was gone, and browser sessions survived. Printed "KEYCLOAK_ADMIN_URL not set — skipping persona provisioning", but personas kept working | 1 min | Pass (F3-06) |
| 10 | `pnpm demo:list` | A clear table of nine scenarios. It includes `ci-golden` (class `ci-only`) and `institution-year` (50,000 students, 30-minute budget) with no warning against them. `pgr-lifecycle` shows schema `0018` while the others show `0023` | 0.1 min | Pass (F3-10) |
| 11 | `pnpm evaluate:stop && pnpm evaluate --scenario exam-board` | Stop 2 s; start 107.7 s. 13/13 validations. The launch summary still advertises `registry` and `alice.demo`, not `chair` or `examiner` | 2 min | Pass (F3-08) |
| 12 | `pnpm evaluate:status` | "Session: exam-board", "S5 — Exam Board and Ratification", reference date 2026-07-31 | 0.5 min | Pass |
| 13 | Journey C as `chair`: review a board | Four boards; three are "ratified" and one, the Module Board of 09/07/2026, is "pending". The pending board has "No data pack generated yet", no exam entries, nothing in Quorum or Conflicts, and "Generate the board's data pack (Overview) before recording a decision". "Candidate profiles" asks for an "enrolment ID" (a UUID) | 2 min | Partly (F3-02, F3-09) |
| 14 | Journey C prompt 4: where could a premature action occur? | On the pending board, "Ratify board" was enabled even though "Record decision on this pack" was disabled. "Confirm ratify" returned "ExamBoardDataPack '2cac4b54-…' not found". The server blocked it, but the UI offered the action and showed a developer error | 1 min | Major (F3-02) |
| 15 | The ratified Award Board: evidence | Pack v1, 200 candidates, sha256 hash. "Verify" said "The stored pack matches its hash. Decisions on this pack: Ratify". No quorum, conflicts or examiner sign-off is recorded, yet it is ratified | 1 min | Pass (F3-03) |
| 16 | Journey C as `examiner` (read-only) | The sidebar is reduced to Dashboard, Students, Exam boards and Enrolments. The board tabs have no action buttons, with "You have read-only access to external examiner sign-off" and "You do not have the exam-board-chair or registry-administrator role". "New board" is still enabled on the list | 1 min | Pass (F3-11) |
| 17 | `pnpm evaluate:stop`, then `pnpm evaluate` (back to the default) | See the closing state below | 2 min | Pass |

## Findings

| ID | Step | Severity | Where | What happened | Evidence | Suggested change |
|---|---|---|---|---|---|---|
| F3-01 | 8 | Major | Environment | After a data-tenant change (the BL-516 fix), `pnpm evaluate:reset` reloads the data, but long-running API and BFF processes keep resolving the old tenant. Only a stop and start clears it. TRY.md presents reset as the way to get back to a clean state | Dry run 2, F2-01; `s3-alice-dashboard.png` | Have reset restart the application processes (or refresh the tenant cache), or have TRY.md say "if in doubt, stop and start" |
| F3-02 | 13–14 | Major | Product | The pending board offers "Ratify board" (which "cannot be undone") before any data pack or board decision exists. The server refuses, with a raw `ExamBoardDataPack '…' not found` | `s3-09-ratify-click.png`, `s3-10-confirm-ratify.png` | Disable it and state the prerequisites ("Generate a data pack and record a Ratify decision first"). Map the server error to plain language |
| F3-03 | 15 | Minor | Data | The `exam-board` scenario's ratified boards have no quorum, conflict or examiner sign-off records, and the pending board has no pack. Journey C's goal (establish quorum, conflict and decision status) can be explained only in the negative | `s3-08-award-Board_authority.png`, `s3-07-chair-tab-Board_authority.png` | Seed one board that is mid-way through: pack generated, quorum recorded, a conflict declared, decision pending |
| F3-04 | 6 | Minor | Environment | When stopped, `evaluate:status` ends with a raw SQL failure and pnpm error banners | `s3-*.log` | Catch the error and print "Database not running: start with `pnpm evaluate`" |
| F3-05 | 4, 12 | Minor | Environment | `evaluate:status` takes about 31 s with no progress output | Timed | Show progress, or find where the delay is |
| F3-06 | 9 | Observation | Environment | Reset prints "KEYCLOAK_ADMIN_URL not set — skipping persona provisioning", while start does provision personas. Personas kept working | `s3-reset.log` | Say that this is expected on reset, or reuse start's Keycloak settings |
| F3-07 | 2 | Minor | Pack | TRY.md's `cp .env.example .env` would overwrite an existing `.env` without warning, and doesn't say what to do if one exists. The local `.env` had drifted from `.env.example` (five keys missing) | Key comparison in step 2 | Use `cp -n`, or add "if you already have a `.env`, compare it with `.env.example`" |
| F3-08 | 11 | Minor | Environment | After `--scenario exam-board`, the launch summary still suggests `registry` and `alice.demo` rather than the journey's `chair` and `examiner` | `s3-start-exam.log` | Print personas from the scenario manifest |
| F3-09 | 13 | Minor | Product | "Candidate profiles" asks for an enrolment ID (a UUID). No evaluator has one, and there is no search by name or student number | `s3-07-chair-tab-Candidate_profiles.png` | Search by student number or name, or list the candidates |
| F3-10 | 10 | Observation | Environment | `demo:list` shows CI-only and 30-minute performance scenarios with no "not for evaluators" note. `pgr-lifecycle` is at schema 0018 while the others are at 0023 | `demo:list` output | Mark which scenarios are for evaluators. Check `pgr-lifecycle` against the current schema |
| F3-11 | 16 | Observation | Product | The read-only external examiner sees an enabled "New board" button. The examiner also can't record "External examiner sign-off" (read-only), which reads oddly to an evaluator: who records the examiner's sign-off? | `s3-11-examiner-boards.png` | Hide "New board" for read-only roles. Say on the page who records examiner sign-off |
| F3-12 | 3 | Observation | Environment | `pnpm install` advertises pnpm 12 although TRY.md says pnpm 9+ (the repo is on 9.15.9). An evaluator might upgrade | Install log | State the tested pnpm major, or pin `packageManager` |

## Closing state

The stack was stopped after the exam-board check and restarted with `pnpm evaluate` on the default `module-selection` scenario. The status check at the end of the session is recorded in the [synthesis](README.md#closing-environment-state).

## Questions the profile would ask the facilitator

1. Is reset meant to be enough after an upgrade, or should we always stop and start?
2. What does a first run cost on a clean machine (image pulls, first install)? This session could not measure it.
3. Can the evaluator stack run alongside a developer stack, or do the ports clash?
4. Who records the external examiner's sign-off: the chair, the registry, or the examiner through another route?

## Still needs real evaluators

- **A true clean-clone setup** on a machine without this repository's dependencies, images or `.env`, ideally Windows/WSL and Linux as well as macOS. It needs a different machine, not a delegate on the shared stack.
- **Journey C's governance judgement:** whether a real chair, external examiner or quality officer can tell recommendation, decision, ratification and publication apart, and whether "can be decided and ratified by the same person" is acceptable. That is a domain and trust judgement.
- How an institution's IT team would host this (the hosted-environment proposal) and its security review. That is outside this pack.
