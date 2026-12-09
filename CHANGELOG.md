# Changelog

Each version has a git tag (`v0.6.10`, …) and, from 0.6.10 on, a GitHub Release with its installer.
Versions 0.5.0 to 0.6.9 were never committed one by one; their work is in the 0.6.10 commit.

## 0.6.10 (2026-12-09)

Fixes for every problem in ChatGPT's QA report (`docs/QA-report-0.6.9.md`).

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
