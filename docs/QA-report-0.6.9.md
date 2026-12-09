# Council 0.6.9 QA report

9 December 2026 · Windows · Source build in `G:\council`

**Repair update (9 December 2026).** Section 7 records all 14 fixes, their test results, and the separate 0.6.10 source copy.

## 1. Summary

**30 of the 34 old bugs were fixed in the cases tested. Four were partly fixed. I found 10 additional bugs.** The highest priorities are losing unfinished files, sending keystrokes to an approval prompt, and allowing an unreliable review to unlock Merge.

| Open findings | Critical | Major | Minor | Cosmetic | Total |
|---|---:|---:|---:|---:|---:|
| Additional bugs | 0 | 6 | 4 | 0 | 10 |
| Remaining cases from 0.6.4 | 0 | 3 | 1 | 0 | 4 |
| Total | 0 | 9 | 5 | 0 | 14 |

The live team completed in **119.7 seconds**. Tests passed and Opus returned **READY**. At approval the five-hour GPT gauge read **98%**. Council reassigned the GPT part to Sonnet. Qwen received one tiny text-file task. It also edited a test that its part explicitly told it to leave alone.

The source version and SHA-256 hashes of all 19 fingerprinted application files matched on the follow-up check. I repeated the 30 team regression checks and 14 stuck-agent checks against that build. Both suites passed again. The follow-up used the completed live run for the GPU results.

## 2. Test table

| Area | What I checked | Result |
|---|---|---|
| Startup and restart | Launched off-screen Electron under a separate profile. Detected Claude Code 2.1.337 and Codex 0.174.0. Reopened the test profile. | PASS |
| Team Git operations | Real disposable worktrees, failing npm test, ordinary and override merges, Unicode review, conflict repair failure and interrupted merge. Agent responses were controlled. | PASS for these cases |
| Planning and records | Oversized plans, shared files, missing dependencies, archiving, plan replacement and a delayed planning reply. | PARTLY |
| Redo and Rework | Opened both text boxes in Electron. Checked working-part confirmation and submitted a note in the renderer. Exercised working, starting and stuck parts. | PARTLY |
| Watchdog | Short timers, quiet agent, output with no edits, active edits, reminder then stop, short and long approval prompts. | PARTLY |
| Saved tabs | Opened three restored team tabs and sent Enter to each. Checked record labels, model labels and live terminals. | PASS |
| Home and map | Long name, rename, quick double switch, DOM observation while switching and model restoration. | PARTLY |
| Layout and keyboard | 1000×650 Electron window with Quick start open. Checked Ctrl+Tab, the palette, dialog input and scroll access. | PARTLY |
| Reviewer | Real Opus review plus controlled responses for wrong results, style notes, failed tests, contradictory replies and overlapping reviews. | PARTLY |
| Guard | Supplied 37 cases and harmless comparisons with Git Bash. Found executable lines the guard treated as data. | FAIL |
| Recovery | Invalid JSON, null, wrong task type, malformed nested fields, backup restoration and a second corruption. | PARTLY |
| Project removal | Removed a background shell, stopped a simulated Boss call with a real child, and checked an uncommitted file in a working part. | FAIL |
| Qwen | One real build. Checked local context and compact settings, token events, test output and shutdown. | PASS for the small run |
| Lean Codex | Inspected team, ordinary, resumed and headless arguments, real PTY startup, and exact-session usage. See section 5. | PARTLY |
| End-to-end team | Real Opus plan, quota fallback, two Sonnet parts, one Qwen part, team-branch merges, tests and final review. | PARTLY — finished, with an extra edit |

**Method.** The 0.6.5 and 0.6.8 regression fixtures used real Git and simulated terminals or model replies. I adapted their repository setup for scratch worktrees and their sandbox assertion for the restricted shell. Separate tests covered desktop sandbox detection and wrapper generation. I suppressed Windows login-item changes and notification delivery in the test bootstrap. The installed Council window and real Council profile were left alone. Only the requested report was written to the source tree.

## 3. The 34 old bugs

| # | Old issue | Status | Evidence from 0.6.9 |
|---|---|---|---|
| 01 | Team Claude lacks sandbox setup | fixed | The desktop detected sandbox mode. With detection simulated, the restricted spec supplied sandbox variables and the real hook emitted a workspace-write wrapper. Without the sandbox the spec omitted command tools. |
| 02 | Failed checks permit normal Merge | fixed | A real failing npm test produced needswork. Ordinary merge returned needForce. The explicit override worked in scratch. |
| 03 | Redo after review uses stale work | fixed | Output cleared, the second tab started and merge was refused until another review. |
| 04 | Planning replaces a working team | partly fixed | Planning after Start was refused. Approving an old draft while its replacement was being planned still orphaned the run. |
| 05 | Corrupt data is lost or crashes | partly fixed | Invalid JSON and null were saved aside and recovered. A numeric run folder still threw during startup. A null primary file spoiled the good backup. |
| 06 | Completed records disappear | fixed | Clearing a run and replacing a completed plan both retained the old plan in records. |
| 07 | Failed prerequisite leaves team working | fixed | FAILED and exit without done.md both moved the team to blocked. |
| 08 | Resumed quota is wrong | fixed | The newer 90% event beat 20% in today's file. The total included 1,234 new tokens from the older session plus 10 from today's file. |
| 09 | Unicode file omitted from review | fixed | The reviewer prompt included UNIQUE_CAFE_CONTENT from café.txt. |
| 10 | Tests block the event loop | fixed | The independent 10 ms timer fired 409 times during the original delayed-test scenario. |
| 11 | Failed repair leaves a merge open | fixed | A simulated fixer crash left clean Git status and no MERGE_HEAD. |
| 12 | Restart during merge cannot resume | fixed | The saved merging state became paused with remerge set. Resume finished with a real Git merge. |
| 13 | One project stops another's Qwen | fixed | The stop spy counted zero calls while another project used Qwen and one after it finished. |
| 14 | Stop during Qwen startup ignored | fixed | Completing the delayed start after Stop created zero terminals. |
| 15 | Local server spawn error unhandled | fixed | A simulated process error returned ok=false and “QA mock EACCES”. The test process continued. |
| 16 | Disabled Claude commands still run | fixed | The disabled team tool list contained only Read, Glob, Grep, Write and Edit. |
| 17 | Git command variants evade ban | partly fixed | The three original spellings were denied. An attached directory option still passed the checker. Only Git's version operation was executed. |
| 18 | Plan difficulty injects HTML | fixed | A value containing easy and a bold tag became medium. The renderer also escapes difficulty. |
| 19 | Background terminal survives removal | fixed | Electron listed the test PowerShell terminal before removal and zero live terminals afterward. |
| 20 | Removed project's Boss keeps running | fixed | The actual wsRemove handler stopped a harmless child in a stub Electron host. Its late callback left the project list empty. |
| 21 | Oversized plan retains missing dependencies | fixed | 25 parts became 20. The parser dropped the missing p25 and zero references with warnings. |
| 22 | Empty done.md counts as success | fixed | Empty returned unfinished. DONE with a summary returned done. |
| 23 | Invalid READY accepted | partly fixed | READYISH failed. An internal underscore and a correction after a READY line were still accepted. |
| 24 | .cmd loses empty argument | fixed | The real .cmd shim received an empty string between --tools and --no-session-persistence. |
| 25 | Ordinary tabs omit lean flags | fixed | Claude received --strict-mcp-config. Both ordinary and resumed Codex specs contained all five requested settings. |
| 26 | Final terminal chunk duplicated | fixed | A PTY exit fixture sent “final output” once, then exit. |
| 27 | File aliases evade shared-file check | fixed | a.js, ./a.js and src/../A.JS caused the later parts to wait. |
| 28 | Last removed project returns | fixed | Flushing the store and creating a new Boss returned zero workspaces. |
| 29 | Approval near top of terminal missed | fixed | With the prompt on the first line of a 47-row xterm, the renderer set needs=true. The watchdog has a separate issue below. |
| 30 | Ctrl+Tab skips Output | fixed | Ctrl+Tab selected Output in Electron. The renderer palette also listed Output. |
| 31 | Folder box accepts a file | fixed | wsSetFolder returned null for the existing ui.js file. |
| 32 | Merge clipped on the right | fixed | Merge ended at x=970 inside the 1000 px window. Scrolling the map column brought the button into reach. |
| 33 | Closed tab returns on quick quit | fixed | A lazy tab closed just before the 250 ms smoke wait stayed absent on the next launch. |
| 34 | Stream leaks READY_TO_PLAN | fixed | Splitting the marker between chunks emitted “hello” and the final clear, without leaking the marker. |

## 4. New bugs, most serious first

**1. Major · Removing a working project discards unfinished files.** Start a part, leave an uncommitted file in its worktree, then remove the project. The dialog says the files will be kept. In the scratch removal path the file existed before removal, disappeared afterward, and the part branch disappeared too. The agent stopped. See `renderer/boss.js:41`, `main.js:211–215`, `src/team.js:591–598` and `src/git.js:138–140`. Keep unfinished worktrees when detaching a project, or offer a separate explicit discard action.

**2. Major · Redo discards files the stuck-agent message says were kept.** Let a second timeout stop a part with a partial file, then follow the Boss message and choose Redo. The file survived Stop and disappeared on Redo. The fixture recorded `redo after stopped true { ok: true } false working`. Only working or starting parts get the unfinished-work warning. See `src/team.js:342–346,547–551` and `renderer/boss.js:183–189`. Reuse the saved worktree when keepWork is set, or offer the choice to keep or discard it.

**3. Major · The Bash guard mistakes executable lines for heredoc data.** All 37 supplied cases passed. Two extra scratch fixtures put a candidate heredoc header inside a mixed-quote multiline string. The real hook returned 0 and stripped later lines. Git Bash executed those lines, printed RUN and listed the parent directory. A genuine quoted data body printed nothing, and the plain outside-directory control returned hook exit 2. This establishes a command-filter failure. OS sandbox escape was not tested. See `src/guard.js:96–115,128`. Track the active shell quote state, or retain the full command for checking whenever surrounding syntax is ambiguous.

**4. Major · The watchdog can type into an approval prompt.** Place the approval question above 1,550 characters of command detail and a Yes/No list. Trigger the idle check twice. The terminal received a reminder and Enter, then the part stopped. In a second fixture the question arrived just after Esc. Both delayed writes still fired. An agent waiting for permission should receive no automatic input. See `src/team.js:324–338`. Use the current visible prompt state and check it again before each delayed write. These tests used simulated terminals.

**5. Major · A contradictory review can unlock Merge.** Return “Must fix: returns 1 for twice(2)” followed by “VERDICT: READY” from the controlled reviewer. Team.finish produced `ready true`. With the same defect and NEEDS WORK it produced `needswork false`. A naming note with “Must fix: none” correctly produced READY. See `src/team.js:107–114,450–461,478–489`. Require an empty Must fix section and an agreeing final verdict before marking the result ready.

**6. Major · A stopped review can overwrite the result after Resume.** Through the Team API, hold a review open, Stop, Resume, then let the old reply return READY and the new one return NEEDS WORK. Two calls ran. The old reply made Output ready and the new result was ignored. The normal card has no Stop control during review. See `src/team.js:437–441,475–495,562–585`. Invalidate the review attempt on Stop and check its identity before saving.

**7. Minor · Independent parts wait for each other's private done.md.** Let the planner list the required completion marker in each part's files. Each part gets its own copy, so the marker should introduce no dependency. In the live plan Council warned that the parts “both change .council/done.md”, then ran the three independent parts in sequence. See `src/boss.js:97–104` and `src/team.js:242–258`. Exclude the per-worktree completion marker from shared-file matching.

**8. Minor · Switching projects briefly shows the previous project's agents.** Give Alpha and Beta different saved tabs and switch between them without a plan. Electron recorded Beta's name with Alpha's Sonnet and GPT tabs before Beta's Qwen tab appeared. The reverse also happened. The last click and final map were correct. See `renderer/boss.js:56–66,230–234`. Clear the old map at entry or filter the tab list by destination project before drawing.

**9. Minor · Quick start clips the Boss composer at the minimum size.** Use a long project name and path, open Quick start at 1000×650 and inspect Plan it and the textarea. The Electron screenshot showed the composer cut off. In a matching-size renderer fixture the chat column ended at y=372 and the controls ended at y=387. The right-side plan buttons became reachable by scrolling. See `renderer/style.css:309–310,327–334,340`. Allow the chat column to scroll or let the history shrink enough to keep the composer visible.

**10. Minor · The shared builder brief contradicts a part that explicitly excludes tests.** Assign Qwen only ABOUT.txt and explicitly say no tests or other edits. The common brief still tells the agent to add or update tests. Qwen added an assertion to test.js and reported the extra edit in done.md. The resulting tests passed. See `src/team.js:80–89`. Make the general testing instruction conditional on the part's requested scope.

### Remaining cases from the old report

- **04 · Major.** Begin planning a replacement while a draft exists, then approve the old draft before the planner replies. The old part was still working, its folder remained, and Team.owns became false. Check the current plan again after the await in `src/boss.js:332–348`.
- **05 · Major.** A running plan with a numeric run.dir threw ERR_INVALID_ARG_TYPE at startup. A null archived part or numeric summary broke Boss.records. With a valid backup and a primary file containing null, the first flush copied null over the backup. A second corruption recovered zero projects. Validate nested fields and only back up validated data in `src/store.js:43–52,66–75,108–109`, `src/team.js:128` and `src/boss.js:232`.
- **17 · Major.** The original blocked Git operations were recognized with the previously reported spellings. The check missed the attached form of Git's working-directory option. The local Git accepted that option for its harmless version command. Normalize supported option forms before classification in `src/guard.js:73–74`.
- **23 · Minor.** Both `VERDICT: REA_DY` and a READY line followed by “Correction: this crashes.” yielded READY. Read the final nonempty line and remove only enclosing Markdown in `src/team.js:107–114`.

## 5. The small team run

Opus planned three CommonJS/text changes in a new disposable Git repository with a baseline commit and two supplied assertions. The first QA launcher paused because my check counted each part's required completion marker as an extra deliverable. A later precheck stopped on the 89% quota reading. I corrected both harness checks and reused the same saved plan. Approval took place at 98%. Council reassigned the medium GPT part to Sonnet and selected Opus for review.

| Step | Time | Usage and result |
|---|---:|---|
| Opus planning | 11.4 s from initial smoke start to plan snapshot, including probe and Git setup | 4,415 Council-reported tokens. A separate planner-only duration was unavailable. |
| GPT team builder | No execution | Quota fallback before launch. |
| Sonnet, math.js | 14.4 s | Five distinct Claude message IDs. 10 input, 847 output, 13,503 cache-write and 50,105 cache-read tokens. |
| Sonnet, cli.js | 11.9 s | Five distinct Claude message IDs. 10 input, 903 output, 14,783 cache-write and 55,337 cache-read tokens. |
| Qwen, ABOUT.txt | 82.1 s, including startup | Codex logged 120,399 cumulative input, including 110,158 cached, and 1,429 output. Added the requested text plus an unrequested test. |
| Opus final review | Included in the 119.7 s team time | 3,455 Council-reported tokens, the difference between the final 7,870 and the planner's 4,415. |

The standalone planner and reviewer use --no-session-persistence. Their totals come from Council. The builder numbers come from their exact scratch sessions. Repeated input in Qwen's cumulative count is distinct from context occupancy. Its first step used **8,506 input tokens**, with an effective context field of 31,129. Its log showed workspace-write, no plugin skill list or multi-agent instruction block, and no compaction. The one tiny run finished without a high-demand error.

Council merged the parts into the scratch team branch. Its npm test returned **two checks passed** and **ABOUT.txt test passed**. The user-facing merge into the scratch base was left optional. The final review text follows.

> **1. What was built**
> 
> - `math.js` has a `twice(n)` function that returns `2 * n`.
> - `cli.js` doubles the number you give it. For example, `node cli.js 5` prints `10`.
> - `ABOUT.txt` holds one line: "Tiny doubling example."
> - `npm test` runs the checks, and they all pass.
> 
> **2. Must fix**
> 
> None.
> 
> **3. Small notes**
> 
> - **ABOUT.txt part (Qwen 3.5 9B):** This agent was told not to add tests or touch other files, but it added an ABOUT.txt check to `test.js`. The check is harmless and passes, but it was outside the agent's brief.
> - **All parts:** I couldn't find `.council/done.md` in this folder, so I couldn't confirm that each agent wrote its note there. It may be stored outside the repo.
> - **cli.js part (Claude Sonnet):** If you give `cli.js` text or no input (like `node cli.js abc`), it prints `NaN` instead of a helpful message.
> - **math.js part (Claude Sonnet):** `twice` doesn't check that its input is a number.
> - `test.js` has no newline at the end of the file.
> 
> VERDICT: READY

### Follow-up lean GPT check

After the quota reset, I sent two small standalone GPT requests to create answer.txt and run a supplied Node assertion. The first used the app-bundled CLI. The second used the same CLI version as Council’s desktop probe, 0.174.0. Their exact session logs showed **13,344 and 13,352 input tokens** on the first step. The runs selected workspace-write and neither produced the file. Both reported that the Windows sandbox runtime provisioning service was unavailable. The independent Node check also found the file missing. This environment did not demonstrate successful GPT editing or testing. The real Qwen session did write a file and run the tests through Codex.

Fresh and resumed Codex startup specs both contained --disable plugins, --disable apps, skills.include_instructions=false, agents.enabled=false and --disable multi_agent_v2. Both real PTYs opened with an empty, private CODEX_HOME and reached sign-in. A signed-in interactive exchange and exact conversation restoration were **not tested**. No third paid request was made.

## 6. What could not be tested

- **Not tested** — a long Qwen session filling its context. The user limited Qwen to one tiny part. The 32,768/24,576 and 65,536/49,152 window/compact argument pairs were verified separately.
- **Not tested** — a forced crash during paid work. I reopened the separate UI profile, observed Paused and Resume team from saved working state, and exercised mid-merge recovery using real Git and simulated agents.
- **Not tested** — real approvals, real conflict-fixing inference, the five-minute test timeout, or OS sandbox escape. Controlled inputs tested the relevant state and error paths.
- **Not tested** — the installer, installed window, real Council profile, login integration or notification delivery. The requested isolation excluded these surfaces.

On verification, the combined live branch printed both test success lines again, and node cli.js 5 printed 10. All 19 source fingerprints matched. The final process check found zero llama-server processes.

Raw evidence is in `C:\Users\GNG\AppData\Local\Temp\cq069-79e3c1`. The key files are ui.png, ui-events.txt, restart-events.txt, team-events.txt, measured-final.json, geom.log, guard.log, core.log, edges.log, race.log, ipc.log and the 065/068 regression logs.

## 7. Repairs and retest — 9 December 2026

The initial 0.6.9 QA found 30 old issues fixed in the tested cases, four old issues partly fixed, and ten additional bugs. I implemented changes for all 14 open findings in the separate 0.6.9 source copy. The table records what happened when I tested those changes. Sections 1–6 preserve the original observations.

| Finding | What went wrong | What changed in the repaired 0.6.9 copy | What I verified |
|---|---|---|---|
| New 1 · Remove project | Removing a project could delete an unfinished file. | Removal stops the team and detaches the project. Its worktrees and branches stay on disk. | A scratch part's uncommitted file and its branch survived the detach path. A separate IPC check removed the project, stopped a Boss child and ignored its late reply. |
| New 2 · Redo | Redo could destroy files that the watchdog had promised to keep. | Redo reuses a stopped part's saved worktree. It checks the branch before continuing. | A partial file survived timeout, Stop and Redo. The replacement agent reached working status. |
| New 3 · Shell guard | Mixed quotes could make Council skip lines when checking a shell command. | The guard tracks the active quote and declines ambiguous heredoc syntax. | Two harmless mixed-quote fixtures retained their contents and were denied. The 36 self-contained guard cases passed. These were policy decisions on strings. |
| New 4 · Approval prompts | A reminder or delayed Enter could go into a permission question. | Council checks the current terminal screen before each automatic input. A new output version must be processed before typing resumes. | A long prompt received no reminder. A prompt after Esc prevented the next writes. New output between the reminder and Enter blocked Enter. The renderer correctly reported a question appearing and clearing. |
| New 5 · Contradictory review | A review could list a bug that had to be fixed and still unlock Merge. | Ordinary Merge requires an explicit empty Must fix section and an agreeing final verdict. Saved READY reviews are checked again. | A reported defect followed by READY produced Needs work. An explicit “none” with naming notes remained Ready. The separate 0.6.10 test also accepted the original Opus review format. |
| New 6 · Late review | An old review could overwrite the result after Stop and Resume. | Each review carries its own identity. Stop invalidates it, and cleanup checks which test process owns the run. | I released the old READY reply first. Output stayed pending until the current NEEDS WORK reply arrived. |
| New 7 · Completion marker | Independent agents waited on each other's private completion notes. | The shared-file check skips the normalized per-worktree completion marker. | Two spellings of the marker introduced no dependency. Adding a real shared source file restored the dependency. |
| New 8 · Project map | A newly selected project briefly showed agents from the previous one. | Each tab exposes its project ID, and the map filters tabs by the selected project. | The browser recorded intermediate and final map frames during project switches. None mixed the two projects' names and agents. |
| New 9 · Small window | Quick start pushed the Boss input and Plan button below the visible column. | The chat history can shrink and the column can scroll. | At 1000×650 with Quick start open, the input, Send and Plan all fit and passed browser hit tests. |
| New 10 · Builder instructions | The common brief told a text-only agent to edit tests. | The brief makes test edits conditional on the assigned scope and respects explicit exclusions. | I checked the generated brief. This verifies the instructions. A new live Qwen run was outside the one-task allowance. |
| Old 04 · Plan replacement | A late planning reply could orphan a team started on the original draft. | The planner checks the plan and run identities again after its reply arrives. | Starting the old draft before releasing a replacement reply left its part working, owned by the team and present on disk. |
| Old 05 · Recovery | Damaged nested fields could break startup or records. Saving could overwrite the usable backup. | Loading validates nested run and record fields. Damaged runs cannot restart through Redo. Backup rotation checks the prior file before replacing the backup. | Startup and record access completed for a numeric run directory, numeric summary and null archived part. The valid backup survived a null primary, a flush and another corruption. |
| Old 17 · Git options | A restricted operation could pass when Git's directory option was attached to its value. | The guard recognizes attached and separate option values before classifying the operation. | With the attached option, the checker rejected a restricted operation and allowed a harmless status request. |
| Old 23 · Verdict format | A malformed word or a correction below READY could be treated as approval. | Only the final nonempty line can supply the verdict, with surrounding Markdown allowed and internal spelling preserved. | An internal underscore, an extended verdict word and a later correction all kept the result at Needs work. |

### Which version contains these changes

- **0.6.9** — The repaired source copy is in [G:/council-qa-fixes/0.6.9](G:/council-qa-fixes/0.6.9). Its changed files are main.js, preload.js, src/boss.js, src/guard.js, src/store.js, src/team.js, src/terminals.js, renderer/boss.js, renderer/tabs.js and renderer/style.css.
- **0.6.10** — During the work, the main source folder advanced to 0.6.10 and contained independent changes for these findings. Its review parser still returned READY when a reviewer added “Correction: this crashes.” after READY. I made a separate copy of this newer source and changed only [src/team.js](G:/council-qa-fixes/0.6.10/src/team.js). It now requires an explicit empty Must fix section and an exact final verdict, and rechecks saved approvals. The controlled reviews, saved approval downgrade, original Opus review format, Stop/Resume race, project removal, Redo, plan replacement, approval-prompt timing and small-window renderer checks ran on this copy. The 0.6.9 suite counts below apply to 0.6.9.
- **Installed application** — These are source changes in separate folders. This repair pass did not install a build, restart the open Council window, or modify the live application profile. The saved report is the only file updated under the main Council source folder by this repair pass.

### Verification limits

The final 0.6.9 runs passed 30 team checks, 14 watchdog checks, and 36 self-contained guard cases. The 37th historic guard case reads a prior agent session and was omitted from this repair run. Positive review fixtures were updated to say “Must fix: none”, as the real reviewer is instructed to do. One initial watchdog run failed its selected-GPT Redo assertion. The same case passed in isolation, and the full suite passed with available GPT quota fixed in the test fixture. The initial failure's cause was not independently established.

The repair tests used disposable Git repositories, controlled model replies and isolated browser or IPC fixtures. No additional GPT, Claude or Qwen builder/reviewer calls were needed. Live model compliance, a packaged installer and a real interactive approval were not retested. Raw repair logs are in C:/Users/GNG/AppData/Local/Temp/council-fix-e2fc1e67/checks.

