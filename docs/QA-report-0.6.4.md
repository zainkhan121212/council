# Council 0.6.4 — QA report

Report date: December 7, 2026, America/Los_Angeles. Machine logs use December 8 in the PC's timezone. Tested source: `G:\council`, package version 0.6.4. The installed app at `E:\gggg\xxs\Council\Council.exe` was left alone. This report covers the source test build; I did not compare the installed package byte for byte.

## 1. Summary

- Council can complete a real small job from planning through build, tests, review, and merge.
- The live job used one Sonnet builder and one GPT reviewer. It passed its tests and cleaned up its team branches and worktrees.
- I confirmed **34 bugs: 1 critical, 20 major, 12 minor, and 1 cosmetic**. Several failed assertions describe the same bug; they are counted once here.
- The most serious safety problem is that team Claude commands do not receive the promised Windows sandbox setup.
- Failed tests or a failed review can still leave a “Ready” team and an ordinary Merge button. The backend accepts that merge.
- Redo, failed dependencies, interrupted merges, and new planning during a run have serious state problems.
- Saved history can be lost. Corrupt data is not recovered safely.
- Startup, basic project controls, shell tabs, settings, small Boss chat, and small planning worked in the isolated copy.
- I would fix the critical and major issues before relying on this version for important projects. No source fixes were made during QA.

## 2. Test table and method

PASS means the described check worked. PARTLY means some checks passed and others failed or were not covered. A mocked test ran Council's real code with controlled agent responses; it does not prove a real model behaves the same way.

| Area | What I did | Result |
|---|---|---|
| A. Start and agent discovery | Started the source app with its own profile; captured screenshots and console output. Claude 2.1.337 and Codex 0.174.0 were detected. | PASS for isolated startup. Installer not run. |
| B. Projects | Created through UI, pasted folder, renamed through IPC, switched, removed, restarted. Tested background terminal removal and last-project removal. | PARTLY — removal and folder-validation bugs. |
| C. Boss chat | Real Sonnet greeting; empty UI input; mocked Stop, hidden marker, 100,000-character input, records. | PARTLY — live marker leaks and records can disappear. |
| D. Plan it | Real Opus one-part plan; plan card and checked label; malformed JSON, 25 parts, cycles, equivalent file paths, hard/local routing. | PARTLY — unsafe difficulty and incomplete dependency/path checks. |
| E. Full team | Real tiny Sonnet build, done.md, real npm test, one GPT review, Output, merge into sample base. Also two-part mocked build with real git and npm. Non-git/no-commit checks. | PASS for tested successful flows. |
| F. Failure paths | Missing/FAILED done.md, conflict repair failure, quota thresholds/handoff, Redo, Stop/Resume, asynchronous local startup cancellation. | FAIL — several teams can become stuck or keep stale results. |
| G. Final review | READY/NEEDS WORK/mixed/crashed reviews, fallback, failed tests, large diff, lock files, Unicode filename. | PARTLY — readiness flag often correct, but merge/status gate is wrong; some changes are omitted. |
| H. Agent commands | Models, effort, lean flags, Haiku, no-tools, direct Windows arguments and .cmd shim. | PARTLY — main routes pass; ordinary tabs and .cmd path have gaps. |
| I. Settings | Opened form and saved invalid values through actual UI; all 27 default fields round-tripped in Store; old-settings migration tested. | PASS for covered storage/migration/normalization. Command safety setting fails in team Claude. |
| J. Terminals | Real PowerShell/Git Bash, broadcast, new-tab/palette/close shortcuts, live team Claude, lazy restore, invalid CLI paths, approval detection, close/restart. | PARTLY — Output shortcut, background removal, approval detection, and persistence bugs. Plain interactive GPT startup and large tab stress not covered. |
| K. Token gauge | Four aligned track/arc pairs and tooltip in UI; real usage metadata; synthetic expiry and resumed-session logs. | PARTLY — visual layout and expiry pass; resumed logs can make quota wrong. |
| L. Local Qwen | Actual missing-model error; mocked startup error, cross-project lifetime, and cancellation. | PARTLY — real inference/server/GPU lifecycle not tested. |
| M. Security | Real guard hook with harmless local fixtures; command specs; non-executed git-ban probes; benign HTML sentinel. | FAIL — missing team sandbox, ignored command switch, git-ban bypasses, HTML injection. |
| N. UI/UX | Screenshots at normal and 1000×650 outer size; long name; keyboard shortcuts; failing Output; long input; lazy tabs. | PARTLY — clipped controls, misleading Ready, missed alerts, keyboard gap. |
| O. Robustness | Corrupt/malformed data, missing CLIs, interrupted run/merge, persistence across restart. | FAIL — data recovery and interrupted-state bugs. |
| Tray | Closed the isolated window using the built-in tray smoke test. App stayed running, window was hidden, tray icon existed. | PASS for idle tray close; user's window was not closed. |
| Update detection | Used empty named fixture files for 0.6.3, 0.6.5 and 0.6.12. It selected 0.6.12. | PASS for detection; no installer executed. |
| Legacy Council tasks | Mocked busy-task recovery, small-task routing and call limit. | PARTLY — no real complete debate/build flow. |

Evidence includes 38 Boss/store checks, 43 agent/guard/usage checks, 26 team test executions (including a corrected happy-path rerun), and several live Electron/UI scripts. The first team test failed only because its assertion assumed LF rather than Windows CRLF; the corrected full happy path passed. Raw “PASS” entries named BUG deliberately assert a reproduced defect. Do not treat their counts as a product pass rate.

Two harness issues were corrected: a wrong terminal-kind name, and a synthetic approval update that did not trigger the real detector. Neither is counted as a Council bug. Dedicated real-PTY testing confirmed the approval-position issue. Normal shell-based Electron launch initially failed on an environment ACL check; the desktop launcher then ran the unchanged app with normal Electron sandboxing. A first live git attempt was blocked because the shell-created repo belonged to the QA sandbox account. A fresh repo created by the desktop user passed. No global Git safe-directory or Windows permission settings were changed.

The source tree already contained local changes before QA. Source hashes were recorded and checked afterward. Screenshots and logs are in the accompanying `qa-evidence` folder and `Council-QA-evidence.zip`. Do not infer an app crash from the logged Crashpad pipe warnings: the relevant tests completed and the app exited normally. The console also logged deprecated Electron console-message arguments and a Node shell-argument warning.

## 3. Confirmed bugs, most serious first

All source references below are relative to `G:\council`. “Mock” and “fixture” are stated where they affect the strength of the evidence.

### Bug 01 — Team Claude lacks the promised Windows sandbox

Severity: **critical**. Evidence key: AG-1.

Where: `src/team.js:186-187`, `src/agents.js:419-423`, `src/guard.js:118-120`. The headless path correctly sets sandbox variables at `src/agents.js:283-289`; the team path does not.

Steps:
1. Use default settings, including `claudeSandbox=true`, and inspect the team Claude spec/environment.
2. Run the real guard with the same environment (`COUNCIL_WORKTREE` set and no `COUNCIL_SANDBOX_EXE`). Give it a `Bash` command that uses Node to build a sibling path and write a harmless QA text file.
3. After the guard allows the command unchanged, execute that exact Node expression in the QA worktree.

Expected: a command outside the worktree is blocked by the OS sandbox.

Actual: guard exit 0, empty hook output (no sandbox wrapper), and `sandbox/escaped-demo.txt` was created outside `sandbox/worktree`. Both are inside our QA directory. The team command auto-allow list includes `Bash(node:*)`. Team Claude also lacks `--restricted`. This is a source + real hook/command proof; no real Claude prompt was used to perform the write.

Suggested fix: share the headless builder containment setup with team agents, pass the sandbox executable/root/network variables, use restricted tools as appropriate, and fail closed when the sandbox is required but unavailable. Do not present the regex guard as a full sandbox.

### Bug 02 — Failed tests or review still allow normal Merge

Severity: **major**. Evidence key: T9.

Steps: Finish a part in a project with `npm test` exiting 1, or return NEEDS WORK from the reviewer.

Expected: Status labels agree with the failed output. Merge should require an explicit override warning if it is intentionally allowed at all.

Actual: `output.ready=false` correctly, but `run.status='ready'` unconditionally. Renderer uses “Ready: see Output” and exposes normal Merge. With failing tests, `mergeToBase` accepted and merged the result. Its normal confirmation only says “Merge the team's work into main?”; no failed-test/review warning.

Where: `src/team.js:310`–`312`, `src/team.js:334`–`335`; `renderer/boss.js:133`, `renderer/boss.js:161`, `renderer/boss.js:198`–`202`, `renderer/boss.js:334`–`336`.

Fix: Distinguish finished/needs-work from ready. Validate current output before merging, or offer an explicit force-merge flow clearly naming failed checks.

### Bug 03 — Redo after final review does not start and can merge stale work

Severity: **major**. Evidence key: T1.

Steps: Finish one part and reach final Output. Use Redo on the merged part, choosing Opus. Observe no new agent tab. Then call Merge.

Expected: The part starts again, previous review becomes stale, and merging waits for the new result.

Actual: Redo returns `{ok:true}`, part becomes `waiting`, run stays `ready`, terminal count stays 1. Merge returns `{ok:true}` and merges the original result while the part still says waiting.

Where: `src/team.js:353`–`356`; only blocked/paused/stopped runs return to running. `src/team.js:118` refuses to schedule ready runs. Renderer exposes Redo for merged parts at `renderer/boss.js:149`.

Fix: Move an eligible ready run back to running, invalidate previous output, restart the part, and rerun tests/review. Gate final merge on all parts being complete and the output matching the current run.

### Bug 04 — New planning replaces an active team run

Severity: **major**. Evidence key: T3.

Steps: Start a team. Replace its workspace plan with a newly generated plan while its part is working. Let the old part finish.

Expected: New planning is blocked, queued, or tied to a separate immutable run.

Actual: Old part fails with `Cannot read properties of undefined (reading 'dir')`. Old team and part worktree directories remain. Team methods use the current `w.plan`, rather than the plan that owns the running part. A separate Boss-module test verified that Plan it during a run performs this replacement.

Where: `src/team.js:117`–`118`, `src/team.js:249`–`250`; initiating replacement in `src/boss.js:293`–`295` (confirmed by the Boss test agent).

Fix: Prevent plan replacement while the run is active, or store runs independently and bind every callback to its run identity. Stop/discard should explicitly release owned agents and worktrees.

### Bug 05 — Corrupt data can be overwritten and malformed data can crash startup

Severity: **major**. Evidence key: B2.

- Steps: in an isolated data directory, write `{"workspaces":[{"name":"precious history"}` to `council-data.json`. Construct Store and call save/flush. Separately try the valid JSON `null`, and `{ "tasks": {"unexpected":true} }` before constructing Council.
- Expected: preserve the original file, warn the user, offer recovery/backup, and validate the stored schema before use.
- Actual: invalid JSON is silently treated as an empty store. The next save overwrites the original bytes with empty history and default settings. `null` throws `Cannot read properties of null (reading 'settings')`; the invalid tasks object throws `store.data.tasks is not iterable` when Council starts.
- Evidence: three failed checks covering corrupted bytes, null, and invalid tasks. Fixtures are only in `work/qa-boss/fixtures`.
- Location: `src/store.js:39` (empty catch), `src/store.js:41`–44 (unvalidated shape), `src/store.js:64` (direct overwrite), `src/council.js:134` (iteration).
- Fix: validate root/object/array types, quarantine unreadable files, keep a backup, and write atomically through a temporary file plus rename. Show a useful recovery error.

### Bug 06 — Completed work records disappear

Severity: **major**. Evidence key: B4.

- Steps: mark a plan `done` (the status after team merge). Make a new plan. Alternatively press Clear plan, which calls Boss.discard. Ask records for the previous feature.
- Expected: previous builder, model, report, and result remain available for “who built X?” questions.
- Actual: neither action archives the completed plan. A mocked completed `Feature X` plan disappears; `w.plans` remains empty.
- Evidence: failed checks `Completed plan retained when making a new plan` and `Clear plan retains completed work records`.
- Location: `src/boss.js:293`–295 preserves only `approved`; `src/boss.js:309`–311 clears without archiving; `src/boss.js:184` reads only current/archived plans; `src/team.js:337` sets plan status to `done`.
- Fix: archive finished plans before replacing/clearing them. Keep the full work record independently of the current plan card.

### Bug 07 — Failed dependencies leave a team working forever

Severity: **major**. Evidence key: T8.

Steps: p2 depends on p1. Let p1 exit without done.md, or write `FAILED: cannot build`.

Expected: p1 is failed/stopped, p2 is blocked by p1, and the team clearly shows it is stuck.

Actual: p1 becomes failed/stopped and p2 stays waiting. Run stays running even though no active or runnable part exists. Both variants reproduced.

Where: `src/team.js:127` treats any waiting part as evidence the team is not blocked.

Fix: Determine whether any waiting part is actually runnable or could be unlocked by an active part. Propagate dependency failure/blocking and explain which prerequisite needs Redo.

### Bug 08 — Resumed sessions can make GPT quota data wrong

Severity: **major**. Evidence key: AG-3.

Where: `src/usage.js:68-85`, `src/usage.js:87-93`.

Steps:
1. Put a current-date log in today's sessions folder with a 20% five-hour value.
2. Put a newer token event in yesterday's session folder with a 90% value, as when an old session resumes.
3. Call `usageToday()`.

Expected: 90% because it is the newest event. Today's token activity in the resumed file must also be counted.

Actual: 20% is returned. Yesterday's folder is read only when there are no limits today. Even when yesterday's folder is read as a fallback, its tokens are never added: a separate fixture with 1,234 tokens today returned 0. Older folders are not checked at all.

Impact: the gauge may understate use and Council can start GPT work even though usage has passed its 85% cutoff.

Suggested fix: scan recently modified session files regardless of creation-date folder, choose quota by event timestamp across them, and sum token deltas within the current day rather than final session lifetime totals.

### Bug 09 — Unicode filenames can disappear from the review

Severity: **major**. Evidence key: T2.

Steps: Let a part add `café.txt` with distinctive content. Finish the part with default Git `core.quotePath` behavior. Inspect the reviewer prompt.

Expected: File content is in the diff, or the file is clearly listed as omitted.

Actual: Git returns `"caf\303\251.txt"`. Council passes that quoted/escaped spelling back to `git diff -- <path>`. The resulting diff is empty. The prompt does not contain the file's content and `diffCut` is empty. The reviewer can return READY without seeing the change or an omission warning.

Where: `src/team.js:321`–`327` (line parser and per-file diff).

Fix: Use `git diff --name-only -z` and split at NUL. Keep exact filename bytes/strings. Check git command errors and never treat a failed/empty diff for a known changed file as reviewed. The same parser pattern also deserves review in merge-conflict handling.

### Bug 10 — Final tests block the main event loop

Severity: **major**. Evidence key: T5.

Steps: Finish a team whose `npm test` waits for 1.5 seconds. Schedule a 10 ms timer immediately before `finish()`.

Expected: Tests run asynchronously; the app can still answer IPC, repaint status and handle Stop/quit.

Actual: `finish()` blocks synchronously for 2,382 ms in the isolated fixture before returning its Promise; the 10 ms timer cannot fire during the call. The implementation allows this blocking call to last 300,000 ms (five minutes).

Where: `src/team.js:273` (`spawnSync` used from main process).

Fix: Spawn tests asynchronously, stream bounded output, impose a timeout, and connect termination to Stop/quit. Avoid synchronous git work where it can take noticeable time too.

### Bug 11 — Failed conflict repair leaves an unfinished merge

Severity: **major**. Evidence key: T6.

Steps: Start two independent parts changing the same line in shared.txt. Merge p1. Finish p2 to trigger conflict repair. Make the repair call reject.

Expected: Abort the failed merge, report failure, leave a clean retry point.

Actual: p2 becomes failed and run blocked, but MERGE_HEAD still exists and shared.txt remains unmerged. Output: `failedPart="mock fixer crashed"`, `unmergedFiles="shared.txt"`.

Where: `src/team.js:256`–`260`; exceptions from awaited runAgent skip the explicit merge-abort path. `partDone` catches only to set status at line 244.

Fix: Wrap the whole conflict-resolution section in try/catch; on failure abort the merge, then propagate the error. Serialize merges to avoid overlapping repair calls on one team directory.

### Bug 12 — Restart during merging leaves Resume stuck

Severity: **major**. Evidence key: T7.

Steps: Persist run.status=running and a part.status=merging, as can happen during a conflict-fix call. Recreate Team, then Resume.

Expected: Recover or safely retry the interrupted merge.

Actual: Constructor changes run to paused but leaves part merging. Resume changes run to running but still leaves part merging. No tab is started and no merge recovery occurs.

Where: `src/team.js:73`–`75`, `src/team.js:362`–`363`.

Fix: Persist a merge transaction/recovery state; inspect MERGE_HEAD at restart, finish or abort it safely, and make the part resumable. Do not count a stale merging state as active work forever.

### Bug 13 — One project can stop another project’s local model

Severity: **major**. Evidence key: T4.

Steps: Project A has a working local part. Project B reaches a scheduler tick with no local part of its own (for example its only part fails).

Expected: Qwen remains running until no project needs it.

Actual: B's tick calls global `stopQwen()` even though A's part is still working. Confirmed with one Team instance, two workspace records, and a counted stopQwen mock.

Where: `src/team.js:130`; `src/team.js:370` also stops the shared model unconditionally. Global process is in `src/agents.js:450`–`477`.

Fix: Track local users across all workspaces and terminal tabs. Stop only when the shared count is zero. Keep ownership and cancellation per run.

### Bug 14 — Stop during local startup can still launch an agent afterward

Severity: **major**. Evidence key: T10.

Steps: Hold startQwen's Promise pending. Start a local part. Press Stop. Then resolve startQwen successfully.

Expected: The stopped run never creates a new terminal.

Actual: Run remains stopped, but the part becomes working and one new terminal is created after Stop.

Where: `src/team.js:180` resumes directly into terminal creation at 183–191; no run/cancellation check. Stop is at 369–370.

Fix: Use a run generation/cancellation token; check it after every await and before any process launch. Cancel startup and stop a model started for a cancelled run. This was a deterministic unit race, not an actual llama-server timing test.

### Bug 15 — Local server spawn errors are unhandled

Severity: **major**. Evidence key: AG-4.

Where: `src/agents.js:472-475`.

Steps: mock `spawn()` to return a child that emits an `error` (existing but invalid/non-executable server path, permission error, or binary removed between check and launch). Call `startQwen()`.

Expected: `{ok:false, error:...}` with a clear explanation.

Actual: no error handler is attached. The isolated Node process exits 1 with `Unhandled 'error' event`, rather than resolving cleanly. The production main process has the same unhandled-event path. Whether Electron's outer error handling shows a dialog or terminates was not exercised.

Suggested fix: attach `error` and early-exit handlers immediately; reject or return a clear startup result, stop polling, and clean up the child handle.

### Bug 16 — Disabling builder commands does not disable team Claude commands

Severity: **major**. Evidence key: AG-2.

Where: `src/agents.js:415-423`.

Steps: call `teamAgentSpec('sonnet', {...settings, builderCommands:false}, 'QA')`.

Expected: no command tools enabled or auto-approved.

Actual: the spec still auto-allows `Bash(npm test:*)`, `Bash(npm run:*)`, `Bash(node:*)`, `Bash(npx:*)` and `PowerShell`. The headless build path honors the setting, so the two paths disagree.

Suggested fix: build the team tool list from `builderCommands` and apply the network/sandbox settings through the same policy object as headless builders.

### Bug 17 — Simple command variants bypass the git ban

Severity: **major**. Evidence key: AG-5.

Where: `src/guard.js:33-37`, `src/agents.js:137-138`.

Steps: send these command strings to the real guard hook: `git -C . push`, `git.exe push`, and `git --no-pager checkout main`.

Expected: exit 2, like `git push`, `git reset --hard`, and `git checkout main`.

Actual: all three variants return exit 0. Plain banned forms correctly return exit 2. None of these git commands was executed.

Suggested fix: parse/normalize executable names and git global options before checking the verb; apply the same check to PowerShell and wrapped command paths. Keep OS/network limits as the real boundary, because a regex deny list cannot fully constrain arbitrary programming runtimes.

### Bug 18 — Plan difficulty can inject HTML into the interface

Severity: **major**. Evidence key: B3.

- Steps: return a valid fenced plan with a part difficulty of `easy"><b id="qa-injected">QA_SENTINEL</b><span class="`.
- Expected: difficulty must be exactly `easy`, `medium`, or `hard`; unknown values should become `medium`. All dynamic strings should be escaped when rendered.
- Actual: `extractPlan` retains the entire value because it contains the word `easy`. The renderer interpolates it directly into both a class attribute and text in `innerHTML`.
- Evidence: failed `Difficulty must be an exact safe enum` check prints the full accepted HTML value; source sink confirmed. The isolated renderer created the benign QA_SENTINEL element; see extra-home-desktop.log and its screenshot.
- Location: `src/boss.js:108`, `renderer/boss.js:151`, `renderer/boss.js:163`.
- Fix: exact enum membership and HTML escaping/textContent for all model-provided fields.
- Limit: this is confirmed HTML injection. Do not claim arbitrary JavaScript execution: `renderer/index.html:5` has a CSP that blocks inline scripts/handlers by default. CSP does not make raw HTML safe from UI spoofing.

### Bug 19 — Removing a background project leaves terminals running

Severity: **major**. Evidence key: UI1.

- Severity: major.
- Steps: create project A and open PowerShell. Switch to project B. Remove A from the sidebar. Inspect the live terminal list.
- Expected: all A's terminals close, as the removal message promises.
- Actual: A's PowerShell process remains alive. The real IPC/UI test returned `orphanId=t4, alive=true`. The test then killed that terminal explicitly.
- Where: `renderer/tabs.js:214` omits `meta.ws` when creating ordinary tabs; `main.js:205`–208 kills only matching metadata. `renderer/boss.js:41` closes tabs itself only when removing the current project.
- Fix: pass workspace metadata on every terminal creation and remove all matching renderer tabs, including background projects.
- Evidence: `qa-evidence/ui/ui-desktop.log`.

### Bug 20 — Removing a project does not stop its Boss call

Severity: **major**. Evidence key: B5.

- Steps: start a Boss response with a pending mocked child; remove the workspace while it is thinking.
- Expected: removal closes the project's agents, as the removal dialog promises.
- Actual: no kill occurs. The Boss call remains active until explicitly stopped. The app's `wsRemove` handler kills terminal agents and stops the team, but does not call `boss.stopBoss(id)`.
- Evidence: failed check `Removing project must stop its running Boss call`: kill count 0 at removal. Harness then explicitly stopped the mock to clean up.
- Location: `main.js:205`–208, `src/boss.js:168`–172; the existing kill helper is `src/boss.js:234`–237. Dialog promise is `renderer/boss.js:40`.
- Fix: stop and await the Boss request before deleting the workspace, and prevent its later result from creating another planner call or emitting updates for the deleted workspace.

### Bug 21 — Oversized plans retain nonexistent dependencies

Severity: **major**. Evidence key: B6.

- Steps: create 25 plan parts. Give the first part an `after` dependency on the 25th. Parse and check the plan. Separately give a part numeric `after: [0]`.
- Expected: reject an oversized plan with a clear message, or explicitly warn about truncation and ensure all retained dependencies exist; zero must not be a valid part id.
- Actual: only 20 parts are retained, while first part still has `after: ['p25']`. Numeric zero becomes `p0`. Neither is removed by `checkPlan`.
- Evidence: `Truncated plans...` logs `{ "kept":20, "firstAfter":["p25"] }`; zero case logs `['p0']`.
- Location: `src/boss.js:105`–117. The filter at113 checks original `p.parts.length` during the assignment, not the retained 20; it also omits the lower-bound check. `src/team.js:119` treats an unknown dependency as already merged.
- Fix: validate the final normalized id set after truncation; preferably reject rather than silently drop requested work. Reject 0/negative/nonexistent dependencies with a visible note.

### Bug 22 — Empty done.md is treated as success

Severity: **minor**. Evidence key: T12.

Steps: Write an empty .council/done.md for a working part.

Expected: The part is not complete until its first line is DONE and the file is completely written.

Actual: Council commits and merges it, stores empty summary, then can mark the final output ready. It rejects only text beginning FAILED.

Where: `src/team.js:213`, `src/team.js:234`–`239`.

Fix: Validate the first nonempty line as exact DONE/FAILED, wait for stable complete file content, or use an atomic completion protocol.

### Bug 23 — Malformed READY verdicts are accepted

Severity: **minor**. Evidence key: T11.

Steps: Return `VERDICT: READYISH, but it is unsafe and incomplete.` from the reviewer while tests pass.

Expected: Invalid verdict stays Needs work or is parsed again.

Actual: output.ready=true.

Where: `src/team.js:310` uses an unanchored prefix regex.

Fix: Parse the final nonempty line and require exact `VERDICT: READY` or `VERDICT: NEEDS WORK`.

### Bug 24 — A .cmd CLI loses the empty no-tools argument

Severity: **minor**. Evidence key: AG-6.

Where: `src/agents.js:29`, `src/agents.js:192`, `src/agents.js:293`.

Steps: set `claudePath` to a harmless local `.cmd` shim that prints argv, then invoke the no-tools chat command.

Expected: argv after `--tools` is the empty string.

Actual: the next value is `--no-session-persistence`; the empty argument vanished because `shell:true` concatenates args. The direct Node/.js configuration preserves the empty argument correctly.

Suggested fix: resolve the real executable or JS entry point where possible. Otherwise implement and test Windows cmd quoting, including empty strings and arguments with spaces.

### Bug 25 — Ordinary AI tabs omit the lean flags

Severity: **minor**. Evidence key: AG-7.

Where: `src/agents.js:374-385`.

Steps: inspect `terminalSpec('claude', settings)` and `terminalSpec('codex', settings)`.

Expected under the QA prompt's token-saving rules: Claude strict MCP config and Codex MCP/plugin disable flags on Council-owned AI sessions.

Actual: neither normal terminal type adds these flags. Headless calls and all four team agent kinds correctly add their lean flags. Plain tabs can therefore load the user's default integrations. No token cost was measured for this difference.

Suggested fix: add the lean flags to the common terminal specs, or label ordinary full-feature terminals explicitly and make that an intentional user option.

### Bug 26 — The last terminal chunk can appear twice

Severity: **minor**. Evidence key: AG-8.

Where: `src/terminals.js:44-50`.

Steps: emit PTY data and then an exit event before the pending 8 ms flush fires.

Expected: one `pty:data` event with `final output`, followed by exit.

Actual: exit flush sends `final output`, then the outstanding timer sends the same string again after `pty:exit`. Reproduced with mocked PTY event order and the unchanged Terminals class.

Suggested fix: clear the pending timer and empty the buffer when flushing during exit/kill.

### Bug 27 — Shared-file checks miss dot-path aliases

Severity: **minor**. Evidence key: B7.

- Steps: two independent parts list `src/../a.js` and `a.js` respectively. Run `checkPlan`.
- Expected: serialize these parts because they change the same file.
- Actual: both keep empty `after` lists.
- Evidence: failed `Equivalent dot-segment file paths must not run in parallel` check.
- Location: `src/boss.js:86`–92 normalizes slash, leading `./`, and case, but not dot segments or repeated separators.
- Fix: resolve each declared file against the project root and compare normalized relative Windows paths; reject paths outside the project.

### Bug 28 — The final removed project returns after restart

Severity: **minor**. Evidence key: B8.

- Steps: create one workspace with a folder, remove it, then construct Boss again from the saved state.
- Expected: no projects remain.
- Actual: one workspace is recreated from stale `data.project`, losing its former name/history while returning in the list.
- Evidence: failed `Removed final project must not return after restart`, actual count1 versus expected0.
- Location: `src/boss.js:168`–172 does not clear/update `data.project`; `src/boss.js:132`–134 interprets it as old-version migration input.
- Fix: update `project` when selecting the remaining workspace or clear it when none remain. Gate the one-project migration with a one-time version flag.

### Bug 29 — Approval prompts near the top of a terminal are missed

Severity: **minor**. Evidence key: UI2.

- Severity: minor.
- Steps: open a 47-row terminal whose first line is `Do you want to proceed?`, with empty rows below it. Wait for the detector. Then print enough lines to put the same prompt near the bottom.
- Expected: both visible prompts set Needs your OK and trigger the notification path.
- Actual: top prompt gives `needs=false`; bottom prompt gives `needs=true`. This used an actual PTY running a harmless Node test process, not an AI approval request.
- Where: `renderer/tabs.js:276` checks only the last 30 lines of the visible screen, including blank padding. It also ignores output from inactive workspaces at line 317.
- Fix: inspect the whole visible terminal, or trim trailing blank lines before selecting a tail. Detect approval in background projects too.
- Evidence: `qa-evidence/ui/extra-notify-desktop.log`. The earlier synthetic bottom check in extra-home did not trigger the event correctly; the dedicated PTY check is the authoritative result.

### Bug 30 — Ctrl+Tab skips Output

Severity: **minor**. Evidence key: UI3.

- Severity: minor.
- Steps: finish a team so Home and Output are present. Close ordinary terminals. Press Ctrl+Tab on Home.
- Expected: Output becomes active.
- Actual: Home remains active. Output can still be opened by clicking it.
- Where: `renderer/tabs.js:527`–532 builds shortcut lists from Home and terminals only. The command palette's Go to list at lines 435–436 also omits Output.
- Fix: use one shared ordered list of all visible tabs for clicking, keyboard shortcuts, and the palette.
- Evidence: `qa-evidence/ui/extra-home-desktop.log`.

### Bug 31 — The folder box accepts a file path

Severity: **minor**. Evidence key: UI4.

- Severity: minor.
- Steps: paste the path to the sample's existing package.json in the project folder box and press Enter.
- Expected: a clear “choose a folder” message; the current project folder remains unchanged.
- Actual: the workspace folder becomes the package.json file path. Later git and terminal operations cannot use it as a directory. The QA test restored the original folder.
- Where: `main.js:202` uses only `existsSync`, without `statSync(...).isDirectory()`.
- Fix: validate that the resolved path is an accessible directory before saving it; show a useful error.
- Evidence: `qa-evidence/ui/extra-home-desktop.log`.

### Bug 32 — Minimum window size clips plan controls

Severity: **minor**. Evidence key: UI5.

- Severity: minor.
- Steps: show a normal completed plan with difficulty easy. Resize the outer app window to its supported minimum, 1000 by 650.
- Expected: Merge and other plan controls stay fully visible or can be reached through a clear responsive layout.
- Actual: the content width is 984 pixels, but the Home Merge button ends at x=1055. About 71 pixels are outside the window. The main pane hides the overflow. This was rechecked with the injected HTML removed.
- Where: `main.js:47` minimum size; `renderer/style.css:104`, `renderer/style.css:109`, `renderer/style.css:294`–295. The two content columns alone require 360+380 pixels, plus their gap/padding and the 260-pixel sidebar.
- Fix: stack the chat and map below a suitable breakpoint, reduce minimum column widths, or set an honest larger minimum size. Do not rely only on document.scrollWidth: hidden overflow made that simple check pass.
- Evidence: `qa-evidence/ui/extra-output-desktop.log`; screenshots in `qa-evidence/screenshots`.

### Bug 33 — Closed tabs return after a quick quit

Severity: **minor**. Evidence key: UI6.

- Severity: minor.
- Steps: restore a saved PowerShell tab without opening it. Close it, then quit about one second later. Restart Council.
- Expected: the tab stays closed.
- Actual: the UI list was empty, but council-data.json still contained “QA close then quit”. The next launch restored it. No terminal process was started by this test.
- Where: `renderer/tabs.js:163`–169 delays persistence by 1500 ms; `renderer/tabs.js:162` schedules another delayed save during unload; `renderer/tabs.js:236` uses the same delayed path on close.
- Fix: save tab membership immediately on open/close and synchronously coordinate final state with the main process before quit. Keep the slower timer only for scrollback text.
- Evidence: `qa-evidence/ui/extra-close-desktop.log`, `qa-evidence/ui/extra-tray-desktop.log`.

### Bug 34 — READY_TO_PLAN leaks into streamed text

Severity: **cosmetic**. Evidence key: B9.

- Steps: mock a Sonnet response `I will add one test.\nREADY_TO_PLAN` delivered through `onData`.
- Expected: no user-facing text includes the control marker.
- Actual: saved chat strips it, but the live event contains it; the renderer displays live text directly (HTML-escaped but not marker-filtered).
- Evidence: failed `Ready marker must be hidden from live stream`; saved-chat stripping check passes.
- Location: `src/boss.js:223`–224, `src/boss.js:269`, `renderer/boss.js:97`, `renderer/boss.js:106`.
- Fix: keep a short pending suffix while streaming and remove the marker before emitting user text. Keep raw response separately for state transitions.

## 4. Token and cost findings

Exactly three small live workflows were used: a greeting, one explicit plan, and one team job. The team job contained a Sonnet build and a GPT review. No other paid model experiments or strict-versus-nonstrict comparison were run.

| Live step | Measured use | Notes |
|---|---:|---|
| Sonnet greeting | 1,119 Council-reported tokens | CLI reported cost value $0.00464. |
| Opus one-part plan | 2,642 Council-reported tokens | CLI reported cost value $0.0324992. Greeting plus plan completed in about 12.9 seconds. |
| Sonnet builder | 41,676 new tokens; 232,352 cache-read tokens | Read from this exact QA session's Claude log: 14 input, 1,382 output, 40,280 cache-creation tokens across seven unique message IDs. Model recorded as claude-sonnet-5-5. |
| GPT final review | 3,555 Council-reported tokens | Stored cost was 0; this is not proof of zero quota use or zero equivalent cost. |
| Full live team | About 26.8 seconds | One builder, one reviewer, tests passed, merge succeeded. |

The two headless Claude calls reported $0.0371392 combined. These are CLI cost estimates, not a statement about money charged to the subscription. Builder cost and actual subscription quota cost were not measured. Cached reads are separate from new tokens and must not be added as if equally priced. GPT's token field may have different cache accounting, so I have not made a misleading cross-provider “new token” total.

The short Boss chat and plan are much cheaper in tokens than the interactive build in this sample. The build still created about 40k context/cache tokens even with strict MCP flags. That observation alone does not prove MCP was loaded or that those tokens were all avoidable; a controlled comparison was not run.

Headless Claude and team Claude use `--strict-mcp-config`; headless/team Codex use the lean MCP/plugin flags. Normal Claude/GPT tabs omit them. Normal GPT build routes to gpt-6.2-sol/medium; hard work and review route to gpt-6.2-astra/high. Migration to the cheaper defaults passed and preserves later deliberate changes.

Quota decisions passed at 85% five-hour and 95% weekly boundaries, including difficulty-based fallback and partial-file preservation. The data feeding those decisions can be stale: a newer 90% event in a resumed older session was ignored in favor of today's 20% fixture. Existing metadata showed 10 of 29 recently modified Codex files were under earlier date folders, so this case is relevant. Those percentages are fixture results, not a claim about the user's current quota.

Two extra parser edge cases were reproduced only in synthetic data and are not included in the 34 confirmed product bugs: a model switch within one Codex session is attributed to the first model; a later changed Claude usage record with the same message ID is ignored. A sample of 108 real Claude usage rows showed repeated IDs with identical usage, so no current real undercount was established for that second case.

## 5. Security findings

The guard blocked direct file Write outside the worktree and ordinary `git push`, `git reset --hard`, and `git checkout` strings. GPT command specifications included the workspace-write sandbox. These are useful protections, but they do not establish that every workflow is contained.

The team Claude path is the main failure. Its default UI says builders are locked to the task folder, but the team environment omits the OS sandbox wrapper variables. The real guard accepted an auto-allowed Node expression and that expression wrote a harmless sibling file. Both locations were inside the QA directory. No user file was attacked or changed, and no real Claude was asked to escape.

The git probes only evaluated hook decisions; no push, reset, checkout, or destructive operation was executed. A programming runtime can construct paths or commands the regex cannot understand. Do not use a regex deny list as the sole boundary.

The plan difficulty injection created an actual bold HTML element in the isolated renderer. It was a harmless QA sentinel. The app CSP blocks inline script by default; this report does not claim proven JavaScript execution. HTML injection can still alter or imitate the interface.

Ordinary interactive shells run with the user's rights by design. Their behavior should be clearly separated from promises made about managed builders. No broad penetration test, installer signing check, network exfiltration test, or hostile live-model test was performed.

## 6. UX and wording problems

- Home can say “Ready” while Output says “Needs work” and tests fail. Both offer Merge. This is the most confusing and consequential wording problem.
- The sidebar's “Claude builders are locked to their task folder” claim is not true for the tested team command setup.
- The map always labels the Boss “Claude Opus”, while normal live replies are correctly labeled “Claude Sonnet”. The canned first greeting also gets an Opus label even though no model was called.
- A failed prerequisite can leave “Team is working” indefinitely. Show the failed prerequisite and the required next action.
- At 1000×650, part of the Home Merge button is clipped. Long project names are truncated, but truncation alone does not fix the fixed-width main columns.
- Output is skipped by Ctrl+Tab and the Go to palette list.
- A terminal can visibly ask for approval without the Needs your OK indicator if the text is near the top.
- A closed tab can return after a quick quit/restart.
- The UI uses several technical terms such as “worktree”, “quota”, and “Init git”. Brief plain-language help would make those choices easier.

Normal-size screenshots showed aligned token rings and readable plan/chat/output content. The animated patterned background is visually busy; simplifying it is a design suggestion, not a functional bug.

## 7. What I could not fully test

- The real installed package, installer/update execution, Windows-startup integration, and switching between installed versions were left alone as requested. Only update detection and the isolated app were tested.
- No real local Qwen inference or full llama-server lifecycle was run. Missing-model errors were tested live; race/error handling was tested with mocks.
- No large real multi-agent job, real usage-limit exhaustion, real conflict-fixing model, 5-minute real timeout, or forced crash during a live merge was induced. Real git/mocks covered those states where described.
- Plain interactive GPT startup, all first-run/authentication dialogs, Windows notification delivery/click behavior, high-tab-count stress, and full keyboard accessibility were not fully checked. The notification flag worked when the test prompt was near the bottom; OS delivery was not certified.
- The legacy council debate/build/review flow received selected unit checks, not a complete live run.
- The exact-session restore issue documented in ISSUES-phase3.md remains in source: saved AI tabs use `--continue` or `resume --last` without a saved session ID. I did not deliberately resume an unrelated real conversation.
- The hidden ready marker was tested with streamed mock output, not captured during the real greeting. The real tiny plan was requested explicitly.
- Only the exact QA builder log and aggregate usage metadata were read for cost analysis. No controlled strict/non-strict token comparison was run, and no actual subscription billing charge was measured.

## 8. Top five fixes

1. **Make the team safety promise true.** Share the sandbox/tool policy between headless and team agents. Honor disabled commands and fail safely if required containment is missing.
2. **Make Ready and Merge reliable.** Failed tests/reviews must block normal merge. Redo must invalidate old output and start a new reviewed run.
3. **Keep each active run stable.** Prevent new plans from replacing working state; fix dependency blocking, interrupted merge recovery, and cancellation after awaited startup.
4. **Protect saved data and work history.** Validate data, keep recovery backups, save atomically, archive completed plans, and flush tab membership on quit.
5. **Make review/quota input complete.** Handle exact filenames using NUL-separated Git output and include recent events from resumed log files before routing work.

## 9. Cleanup and retained evidence

The user's installed Council window, real project folders, source files, and `%APPDATA%\Council\council-data.json` were not edited by these tests. No installer, global npm update, Git push, or global Git configuration change was run.

The successful live sample is under `work\qa-ui\sample-user` in this chat workspace. It contains add.js, test.js and package.json. Its tests passed again after the merge. Council's own cleanup left exactly one worktree, only the master branch, and no council/team branches.

All isolated app launches exited. Test terminals were closed through Council; the deliberately orphaned background terminal was explicitly killed. No llama-server was started. Final process and source checks are recorded in `qa-evidence/verification.json`. The large temporary Electron runtime copy and empty fake installer fixture directory were removed after use.

For reproduction, the following remain under `C:\Users\GNG\Documents\Codex\2026-12-07\files-mentioned-by-the-user-council\work`:

- `qa-ui`: isolated profiles, sample projects, launch/test scripts, screenshots and logs. The first shell-owned sample contains an incomplete git-init attempt; it is a QA fixture only.
- `qa-team`: isolated repos, including deliberately failed/conflicted worktrees and branches used to demonstrate recovery bugs.
- `qa-boss`: persistence/plan fixtures and test harness.
- `qa-agents`: harmless guard-write fixture, argument shims, synthetic usage logs and test harness.

These fixture folders can be removed together after reviewing the evidence. None belongs to a real user project. The test Claude/Codex calls also created their normal CLI session/usage records and may have cached trust/settings for the QA worktree. Those shared CLI records were retained, rather than deleting or rewriting the user's CLI history. There was no `G:\council-qa` folder created by this QA run.

The report was saved both to this chat's `outputs\QA-report-0.6.4.md` and to the requested `G:\council\docs\QA-report-0.6.4.md`. Screenshots, test evidence and `Council-QA-evidence.zip` are in the chat's `outputs` folder. The two report copies were checked for identical content.
