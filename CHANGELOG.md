# Changelog

Each version has a git tag (`v0.6.10`, …) and, from 0.6.10 on, a GitHub Release with its installer.
Versions 0.5.0 to 0.6.9 were never committed one by one; their work is in the 0.6.10 commit.

## 0.7.0 (2026-12-12)

A new look. Everything Council does stays the same; only the screen changed.

- Light mode: ink on paper, a dithered sky with poles and wires, and small pixel crabs that run from your mouse and scatter when you click.
- Dark mode: the same sky at night, with purple ASCII jellyfish drifting from bottom left to top right. A small switch next to it turns them cyber green. Council remembers both choices. Terminals stay dark in both modes.
- The switch between light and dark grows out of the switch as a circle.
- An opening when Council starts: a line, two doors, then "Welcome to Council" melts away behind glass. Click to skip. It plays once per start, and not at all if Windows is set to reduce motion.
- Home is the head agent (before: "Boss") asking "What should we make today?". Once a project has a chat or a plan, the head agent moves to the left and the team map opens on the right.
- The left side shows only your projects, New project and Open folder. Open folder makes a project from a folder, named after it. The folder, agents, tasks and terminals boxes and the token counter are gone from the screen; their features are still in the tabs, the + menu and the command search (Ctrl Shift P).
- Rounded shapes and a new font, Schibsted Grotesk. The fonts ship inside Council (no internet needed); their license is in `renderer/fonts/OFL.txt`.

Known limits: the moving creatures use some graphics power while Home is open (they stop in other tabs and when the window is hidden).

## 0.6.13 (2026-12-10)

Covers the open limits of 0.6.12, and what a first team run with real agents showed.

- Agents' commands have no direct internet any more. With "Builders can use the internet" on they reach only package sites (npm, yarn, pip, nodejs.org) through a small gate in Council. Other sites can be added in Settings; `*` allows all. Council tells you once when it blocks a site.
- Your Claude, ChatGPT and Council sign-ins and chats are hidden from sandboxed commands. This is a Windows permission on those files ("deny read" for the sandbox's two users). It stays until you switch "Hide my AI sign-ins and chats from builders" off, and it also applies to sandboxed commands of the ChatGPT app.
- Merge anyway also tests the team's work together with your new commits. If the tests still fail, Council says so and asks again. An untested mix you accept is merged exactly as it was, or not at all.
- If an agent added an npm package, Council installs the packages (inside the sandbox) before the final tests and before the test for merging. Before, those tests always failed. After merging it reminds you to run `npm install`.
- The reviewer and later agents know the notes you wrote in Redo. Before, the reviewer could reject work because it followed your note.
- Files an agent puts into Council's private folder `.council` by mistake are moved to their place. Before, they were lost although the agent said DONE.
- Qwen is told how to write files in PowerShell without losing text such as `$5`.
- npm works for GPT agents in PowerShell when a newer npm is installed for your Windows user.

Known limits: agents' commands can still read other personal files (Documents, other drives). With the Windows sandbox switched off in Settings, Claude agents' commands are not limited by the gate or the hiding. Packages that download from other sites while installing need that site in Settings. A sign-in file that is renewed is hidden again after about a second. Agents started with `*` keep the whole internet until they finish.

## 0.6.12 (2026-12-10)

Three safety fixes for team runs. Each problem was reproduced first.

- Final tests run inside the same Windows sandbox as the agents' commands. Before, a test written by an agent could change files anywhere on the PC. Without the sandbox (Codex not installed) the tests don't run and the result is "Needs work"; Merge anyway still works.
- Redo after an agent reports FAILED continues from its files instead of deleting them. The same goes for a part whose next agent could not start. Finished work that could not be merged is given to the next agent as `.council/earlier-work.diff`.
- If your project got new commits while the team worked, Council tests both together in a throwaway folder before merging. If the tests fail, your project stays as it is, and Redo gives the agent the test output. Without tests, Council asks first. "Stop the test" cancels the check.
- The merge puts exactly the tested files into your project, or nothing if the project changes at that moment.
- Closing Council stops a running test. The cut-off test doesn't count as a result.
- The sandbox is also found when Codex is not installed through npm (a `codex.exe` on PATH or set in Settings).

Known limit (fixed in 0.6.13): if the team's tests already failed and you choose Merge anyway, there is no extra test with your new commits.

## 0.6.11 (2026-12-09)

Closes gaps left in 0.6.10, most of them found by ChatGPT's follow-up check (section 7 of `docs/QA-report-0.6.9.md`). No new features.

- Final review: READY counts only when the verdict is the very last line and the single "Must fix" section clearly says none. In 0.6.10, "Correction: this crashes." after READY, a numbered must-fix list, "None. But it crashes" or a missing section could still unlock Merge.
- The reviewer is told to write only "none" when nothing must be fixed. Usual wordings such as "None. Everything works." and `VERDICT: **READY**` are accepted.
- Saved READY results are checked again when Council starts and before merging. An unclear one becomes "Needs work"; Merge anyway still works.
- Watchdog: it uses what the agent's screen shows now, so an approval you already answered no longer hides a stuck agent. A reminder held back by a question doesn't count as given.
- Stop always reaches the newest test run after Stop and Resume.
- Removing a project or clearing its plan stops the AI that is combining a merge clash, and leaves no half-finished merge.
- Saved data: a file that lost its project list (even `{}`) loads the backup and never replaces it. If only something inside is damaged, Council repairs it and keeps a separate copy of the good backup.

## 0.6.10 (2026-12-09)

Fixes for the problems in ChatGPT's QA report (`docs/QA-report-0.6.9.md`). One was only half fixed (text after the READY line); 0.6.11 completes it.

- Removing a project stops its agents but keeps unfinished team work (folders and branches), as the dialog says.
- Redo on a stopped or paused part keeps its files; the next agent continues from them.
- Guard: quotes are tracked across lines, so a heredoc header inside a string can't hide commands; `git -C.` is caught too.
- Watchdog never types into an approval question: it uses the tab's visible screen, looks further back, and checks again before every keystroke.
- READY counts only when the review's "Must fix" says none. `VERDICT: REA_DY` is not READY.
- A stopped review answering late can't overwrite the newer review.
- Each part's private `.council/done.md` no longer makes independent parts wait for each other.
- "No tests" in a part's instructions wins over the general rule to add tests.
- Switching projects no longer shows the previous project's agents on the map.
- The Boss message box stays visible at the smallest window size (1000×650) with Quick start open.
- Approve is refused while the Boss writes a new plan; a new plan never replaces a running team.
- Saved data is checked field by field; a damaged file never replaces the last good backup.
- Project setup: `npm test` (tests in `tests/`), GitHub Actions, changelog, `.gitattributes`.

## 0.6.9

- Lean Codex start (plugins, apps, skills and multi-agent off): about 13k instead of 22k starting tokens per GPT step.
- Guard: strict whitelist for file-writing heredocs, tested against 10 bypasses found by GPT.
- Final reviewer separates "Must fix" from "Small notes".

## 0.6.8

- Stuck-agent watchdog: a reminder after 3 minutes quiet (or 20 minutes without file changes), then the part stops.
- Qwen gets a fixed context window so it no longer fails with "high demand".
- Old team tabs come back as read-only record tabs.

## 0.6.5

- Fixes for the 34 bugs in the first QA report (`docs/QA-report-0.6.4.md`).
- Team Claude agents run in `--restricted` mode (about 39k → 12k starting tokens).
- New run state "needs work": merging then asks for "Merge anyway".

## 0.6.4

- Token plan: the Boss chats with Sonnet (no tools); Opus only writes plans.
- Lean flags for Claude and Codex tabs (no user MCP servers or plugins).
- Cheaper default GPT model and effort; GPT quota reserve for reviews.

## 0.6.0

- Projects sidebar, Boss chat, live team map.
- Teams: an approved plan runs in git worktrees, one agent per part (Opus, Sonnet, GPT, local Qwen), then merge, tests and review in an Output tab. Redo, Stop and Resume.
- Usage gauges for Opus, Sonnet, GPT and Qwen.

## 0.5.0

- "Update to X" button for a newer installer in the update folder.

## 0.4.x

- Quieter design and motion; GPT thinking-level settings; helper bar for agents' first-run questions.
- A newly opened Council version takes over from the running one; self-tests run hidden.

## 0.3

- Real terminal tabs (Claude, GPT, Local, PowerShell, Bash), pixel background, command palette.

## 0.2

- Sandboxed builders, live output, merge clash fixing, tray, installer.

## 0.1

- First version: Claude and GPT debate, vote, build, review and merge.
