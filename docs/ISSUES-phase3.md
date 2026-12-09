# Council 0.5.0: problems found (2026-12-07)

## 0.6.9 (2026-12-09): found in the live "unitkit" test; diagnosed and reviewed together with GPT
- **Strict reviewer:** NEEDS WORK came only from nitpicks (rounded constants, a 1e308 edge case, no exec bit).
  - The review now has "Must fix" (wrong results, crash, missing asked-for feature, failing tests, security) and "Small notes".
  - READY only when "Must fix" is none. Each part's goal is now in the review prompt.
- **Guard false positive:** `cat > f <<'EOF'` file text with `'..'` in code was read as a path and blocked.
  - Now Bash only: a strict whitelist. The text is skipped only for a plain `cat`/`tee` line with a quoted end tag, and nothing else in the command may be able to run it.
  - That rules out: pipes, brackets, braces, backticks, `#`, `\`, unbalanced quotes, alias/PATH/hash/shopt and similar, and CR/VT/FF characters.
  - GPT found 10 bypasses in my first versions over 3 review rounds. All are fixed and kept as tests.
  - Test: scratch `t-069-guard.js`, 37 cases. Sonnet's real blocked command now passes.
  - Known limit, same as before: a file written now can be run by a later command (the Codex sandbox covers that).
- **Title showed the folder name:** `refreshProject()` overwrote it. It now uses the project name, follows renames, and ignores stale answers.
- **Map showed the previous project's tabs:** it was drawn before the new project's tabs loaded.
  - It now draws again after loading, with a switch number so an older, slower switch stops.
  - A quick second click is no longer ignored.
  - Tabs save their model, so Sonnet shows as Sonnet and an unknown Claude model shows as "Claude", never a guessed "Opus".
- **Token overhead:** each GPT/Qwen step re-sent about 22k tokens, of which about 6k was a 34-skill plugin list.
  - `-c plugins={}` did not turn plugins off, because Codex merges config tables instead of replacing them.
  - Now uses `--disable plugins --disable apps -c skills.include_instructions=false -c agents.enabled=false --disable multi_agent_v2`.
  - A fresh step is about 13k tokens; file edits, shell and sandbox were tested and still work.
- **Correction:** "GPT compacted twice" in the unitkit report was wrong. Its session has no compaction.
- **Still open:** with no `npm test` script, the test gate is skipped. That does not mean tests passed.

## 0.6.6 – 0.6.8 (2026-12-09): found in the live "notekit" test (GPT + Sonnet + Qwen team)
- **0.6.6:** Qwen ran out of its 32k window, and Codex showed "high demand".
  - Cause: Codex does not know a local model's window.
  - Fix: Council now passes `model_context_window` and `model_auto_compact_token_limit` (75%).
  - In the redo, the conversation was compacted 6 times and stayed at about 13k tokens.
- **0.6.7:** the Redo button did nothing, because Electron has no `prompt()`.
  - Fix: Council's own `askText()` box (also used for Rework).
- **0.6.8:**
  - **Stuck agents:** an agent with no output for 3 minutes, or no file change for 20 minutes, without a finished done.md, gets one reminder (Esc first if it hangs on a step). If it is still stuck, the part stops with its files kept, and the run shows as blocked with a Redo hint. An agent waiting for approval is left alone.
  - **Team tabs after a restart:** they come back as read-only "record" tabs. Before, opening one started a plain `codex resume --last` (GPT-6-Astra ultra) in the project folder.
  - **Redo** now also works on a part that is still working (asks first).
  - **Layout:** the open "Quick start" section scrolls by itself, so it no longer covers the plan card.
- **Tests:**
  - t-068: 14 checks pass.
  - t-065: 31 checks pass.
  - t-064: 20 checks pass.
  - Hidden UI runs at 1900×1000 and 1000×650 pass.
  - In the live app, an old team tab opened as a record and started nothing.
- **Live result:**
  - notekit was built: 4 parts, 26 tests pass.
  - GPT's review said NEEDS WORK: the store has a race on concurrent `add`, and Qwen's table formatter glues its columns together and truncates "shopping", with tests that expect that output.

## Status in 0.6.5 (2026-12-08): ChatGPT's QA report on 0.6.4 (34 bugs) fixed
Report: `Documents\Codex\2026-12-07\files-mentioned-by-the-user-council\outputs\QA-report-0.6.4.md`.
- **Team safety:**
  - 01: team Claude now runs commands only inside the Windows sandbox.
    - If the sandbox is missing, it can edit files but not run commands.
  - 16: "builder commands off" now also turns them off for team Claude.
  - 17: `git -C`, `git.exe`, `--no-pager` and full-path variants are blocked like plain `git`.
- **Merge and review:**
  - 02: failed tests or review give the status "Needs work". Merging then needs "Merge anyway", with the problems listed.
  - 03: Redo is refused during the final review and drops the old result.
  - 23: a verdict must be exactly READY or NEEDS WORK.
  - 22: an empty or unfinished done.md is not success.
  - 09: Unicode file names stay in the review.
  - 10: tests run without freezing the app (5-minute limit).
  - 11: a failed conflict repair aborts the half merge.
  - 12: a restart during a merge resumes cleanly.
- **Plans:**
  - 04: a new plan is refused while a team is working.
  - 06: plans that ran are kept in the records.
  - 07: a part waiting on a failed part makes the run "blocked" and names the parts.
  - 18: plan text is escaped, so no HTML is injected.
  - 21: oversized plans drop waits on parts that were left out, with a note.
  - 27: `./a.js`, `a.js` and `A.JS` count as the same file.
- **Local model:**
  - 13: Qwen stops only when no project still uses it.
  - 14: Stop during Qwen's start means no agent starts afterwards.
  - 15: a broken llama-server gives an error message instead of a crash.
- **Data:**
  - 05: corrupt data is set aside, `.bak` is loaded, and a warning is shown. Saves are atomic.
  - 08: GPT usage counts resumed sessions correctly.
  - 28: a removed last project stays removed.
- **Tabs and UI:**
  - 19: removing a project closes its tabs.
  - 20: removing a project stops its Boss call.
  - 24: `.cmd` CLIs keep empty and special arguments.
  - 25: normal AI tabs start lean (setting `leanTabs`).
  - 26: no doubled last terminal chunk.
  - 29: an approval prompt at the top of a terminal is noticed.
  - 30: Ctrl+Tab and Ctrl+1..9 include Output.
  - 31: a file path is refused as a project folder.
  - 32: a 1000×650 window shows every plan button.
  - 33: closed tabs stay closed after a quick quit.
  - 34: the READY_TO_PLAN marker is never shown.
- **Extra (own finding):**
  - team Claude runs with `--restricted`, so its starting context drops from about 39k to 11.6k tokens.
  - "Clear plan" now also removes the team's worktrees but keeps the branch.
- **Tested:**
  - Logic tests: t-065 (31), t-064 (20), store, git, plan, Qwen and shim tests.
  - Hidden UI runs at 1000×650 covered 02, 18, 19, 29, 30, 31, 32, 33 and 34.
  - 20 and 26 were checked in code only.
  - Real team run, in a hidden copy (one Sonnet part):
    - it built, merged, passed its tests and got GPT READY in 36 s;
    - the agent's first call used 13.0k tokens of context, its last 15.4k, with 6 calls in all.

## Status in 0.6.0 (2026-12-08)

| # | Problem | Status |
|---|---------|--------|
| 1 | Approve starts nothing | **Fixed**: `src/team.js` runs the plan (team branch, one worktree per part, done.md, merge, review). Tested: Sonnet part built, tested and merged. |
| 2 | "Sonnet" tabs are not Sonnet | **Fixed**: `--model` passed for team agents and map tabs. |
| 3 | Trust question "No, exit" | **Fixed**: whole visible screen is read (`screenNow`); Council answers the trust question itself for folders it created. |
| 4 | Boss slow, looks frozen | **Improved**: live text while it writes, Stop button, 5-minute timeout, GPT skipped while out of quota. Each message still costs ~65k Claude tokens. |
| 5 | Everything to Sonnet | **Fixed**: prompt explains each agent's strengths and asks for a mix. |
| 6 | Qwen cannot do real work | **Fixed**: Qwen runs through Codex with a local llama-server (patched template). |
| 7 | One shared folder, no git | **Fixed**: git required (Init git offered on Approve); each part has its own worktree. |
| 8 | Plan has no order | **Fixed**: `after` field; dashed links on the map; parts wait. |
| 9 | Everything at once | **Fixed**: "Team agents working at the same time" setting (default 3); Qwen unloads when unused. |
| 10 | Tab saving too often | **Fixed**: every 30 s, on switch and on close. |
| 11 | Removed project leaves tabs | **Fixed** (agents killed, tabs closed). |
| 12 | Task list shows all projects | **Fixed**: filtered by the open project. |
| 13 | Interactive tabs not sandboxed | **Partly**: team agents get the guard + git ban + limited commands; plain terminal tabs are still full rights (by design). |
| 14 | Boss no timeout/cancel | **Fixed**. |
| 15 | Codex approval warning | **Fixed**: `approval_policy="never"` for exec; team GPT agents are interactive and ask in their tab (blink + notification). |
| 16 | Only 6 parts kept | **Fixed**: up to 20. |
| 17 | Agent change not checked | **Fixed**: warning when a hard part goes to Qwen. |
| 18 | Updater untested | **Improved**: update folder is a setting; asks first if agents are working. End-to-end test = installing 0.6.1 later. |
| 19 | Restored tabs may resume the wrong chat | **Open**: needs saving each tab's session id. |
| 20 | Boss history lost with removed projects | **Open**. |
| 21 | Token meter missing | **Fixed**: rings per model in the top bar, hover for details and GPT 5-hour/weekly limits. |

Real test (hidden copy, demo git folder): Sonnet built `count.js` + tests, then Qwen built `cli.js` after it (Redo used once), both merged, tests passed, Opus review READY — about 2 minutes. Fixed after that test: wrong "local model stopped" text in finished team tabs, npm blocked inside the GPT/Qwen sandbox (npm cache now kept in the part's folder), empty GPT error text.

0.6.1: saved tabs no longer start by themselves when Council opens (they start when you open them); an old plan approved in 0.5.0 now shows "Approve and start".

0.6.4 (token saving, measured on the demo project):
- Boss chat runs on Sonnet with no tools and its own short system prompt: about 1.4k new tokens per message (was about 65k on Opus).
- Opus only writes the plan ("Plan it" button, or when Sonnet says the job is clear). Read tools are limited to 14 steps. History and records are capped.
- Biggest find: Claude Code loaded the user's own MCP servers into every Council agent, adding about 57k tokens once a tool was used. `--strict-mcp-config` removes that; the plan step went from about 62k to about 2.2k new tokens.
- Codex runs with `mcp_servers={}` and `plugins={}` (about 5k to almost nothing on a bare call).
- Plans default to ONE part. The routine GPT plan review is gone: Council checks shared files and circular waits itself.
- GPT builds with gpt-6.2-sol at medium. Hard parts and the final review use gpt-6.2-astra at high. Old settings were moved to these once.
- GPT parts stop starting at 85% of the 5-hour window (95% of the weekly). The part's work is kept and handed to Qwen, Sonnet or Opus (by difficulty), with a note in the brief.
- One final reviewer, run in the team folder. Ready only if every review says READY. A cut diff names the files left out; lock files are skipped.
- Briefs include keep-it-simple rules (smallest change, reuse, no speculative code).

New: Output tab (reviews, tests, who built what, files, Merge button), Redo a part with another agent, Stop/Resume team, "needs your OK" blink + Windows notification.

---

Found while you ran the "text tools" job in project **zain 1** (`C:\Users\GNG\Desktop\b`), plus a code read and hidden tests.
Each problem says **what you see**, **where it happens** (file and path through the code), and **the fix idea**.

## A. The nine problems seen live

### 1. Approve does not start any work (biggest)
- **You see:** after Approve, nothing happens. Clicking a circle opens an empty Claude chat that does not know its job.
- **Where:** `src/boss.js` → `approve()` only sets `plan.status = 'approved'`. Nothing reads approved plans.
  Map click: `renderer/boss.js` `openNode()` → `Tabs.openFor(part, kind, title)` (`renderer/tabs.js`) → `open(kind)` → `pty:create`. The part's goal and files are never sent to the agent.
- **Fix idea:** a "team runner" in the main process. For each part, in dependency order:
  1. make a git worktree (reuse `src/git.js`, the same as council tasks), and
  2. start the agent there with its brief (goal, files it may touch, done = tests pass, write `DONE.md`), shown live in its tab.
  When all parts are done, Opus and GPT review and merge (reuse `council.merge` / `fixClash`).

### 2. "Sonnet" tabs are not Sonnet
- **Where:** `src/agents.js` `terminalSpec('claude')` never adds `--model`. `renderer/tabs.js` `openFor()` passes only the kind. Every map Claude tab runs the default model.
- **Fix idea:** pass `model` (opus/sonnet) through `pty:create` → `terminals.create` → `terminalSpec`, which adds `--model <settings.opusModel|sonnetModel>`.

### 3. Trust question: "No, exit" is highlighted, so Truncate closed
- **You see:** Claude's trust screen is in every new tab. In your window the "Trust this folder" helper bar was missing.
- **Tested:** in a hidden test copy, a map-opened tab in an untrusted folder **did** show the bar (`scratchpad/p3.png`). So it fails only in some cases. Likely suspects:
  - (a) tabs opened in quick succession;
  - (b) `checkSetup()` (`renderer/tabs.js`) removing the bar on a later screen read where Claude has redrawn part of the screen;
  - (c) restored tabs.
- **Fix idea:**
  - Avoid the question entirely: agents run with `-p`/stream mode or with the folder pre-trusted, since worktrees are created by Council.
  - Keep the bar as a fallback, and make it sticky until the question is gone for 2 s.

### 4. The Boss is slow and looks frozen
- **Where:** `src/boss.js` `send()` → `call('opus')` → `runAgent` (`src/agents.js`). This starts a full Claude Code process: about 25–60 s and about 65k tokens per message.
  Then it calls GPT, which waits and fails on the usage limit.
  The renderer only shows the "thinking" dots: `renderer/boss.js` `renderChat()`. Nothing streams.
- **Fix idea:**
  - Stream the Boss's text into the chat (runAgent already has `onData`).
  - Run the Boss with fewer tools: no file tools for plain chat, and `--max-turns 1` style.
  - Skip GPT straight away when it reported a usage limit in the last hour.
  - Add a Stop button.

### 5. Everything went to Sonnet (plus one part to Qwen); no Opus or GPT
- **Where:** `src/boss.js` `bossPrompt()` lets the Boss choose freely. GPT (the reviewer who could object) was offline.
- **Fix idea:**
  - The prompt asks for a mix where it fits, and states each agent's strength and cost.
  - Show "GPT unavailable until 3:50 PM" in the plan card so you know why.
  - Optional rule: at least one hard part goes to Opus or GPT.

### 6. Qwen cannot do real work
- **Where:** `src/agents.js` `terminalSpec('local')` runs `llama-cli` (chat only, no file tools).
- **Fix idea:**
  - Run `llama-server` (OpenAI-compatible, port 8089, already tested) and drive Qwen through a coding agent that can edit files.
    Candidates: Codex CLI with a local provider, or a small Council tool loop.
  - Turn Qwen's "thinking" off for small jobs (`--reasoning off`) for speed.

### 7. All agents share one folder, with no git and no isolation
- **You see:** project folder `C:\Users\GNG\Desktop\b` is images, not a git repo. Five agents would edit the same files.
- **Where:** `main.js` `pty:create` → `cwd: opts.cwd || store.data.project`. Map tabs always use the project folder.
- **Fix idea:**
  - Approve requires a git folder: offer "Init git" right on the plan card.
  - Each part gets its own worktree (see 1).

### 8. The plan has no order
- **Where:** plan JSON (`bossPrompt` schema in `src/boss.js`) has no `after` field. "Wire up index.js" and "CHANGELOG" start at the same time as the parts they depend on.
- **Fix idea:** add `"after": ["p1","p2"]` to the schema. The runner starts a part only when its inputs are merged. The map draws those links as dashed arrows.

### 9. Everything runs at once and uses a lot of resources
- **Where:** each click starts a process. Nothing limits how many run at once. Qwen holds about 5.5 GB of graphics memory while its tab is open.
- **Fix idea:**
  - Runner limit: at most N agents at once (setting, default 3).
  - Qwen loads only when a Qwen part is running, and unloads after.

## B. More problems found by reading the code and testing

10. **Tab saving writes the whole data file constantly.**
    - **Path:** `renderer/tabs.js` `persist()` runs on every `pty:data` → `api.wsTabs` → `boss.saveTabs` → `store.save()`, which rewrites the whole `council-data.json` (all tasks, logs, up to 20 kB of text per tab) about every 1.5 s while any tab prints.
    - **Fix:** save tab text only on switch or close, or every 30 s; store tab text in a separate file per project.
11. **Removing a project leaves its tabs running, hidden forever.**
    - **Path:** `boss.js` `remove()` and `renderer/boss.js` delete handler do not close `Tabs` with that `ws`.
    - **Fix:** close them, with a confirm.
12. **"Council tasks" in the sidebar shows all projects' tasks.**
    - **Path:** `renderer/renderer.js` `renderTasks` uses all of `state.tasks`.
    - **Fix:** filter by the active project's folder.
13. **Interactive tabs are not sandboxed.**
    - The sidebar says "Claude builders are locked to their task folder", but that is only true for council-task builders (`runAgent` build mode). Map and terminal tabs run with full user rights.
    - **Fix:** use the same lock for runner agents, and say clearly which tabs are locked.
14. **The Boss has no timeout and no cancel.**
    - **Path:** `boss.js` `send()`. If `runAgent` hangs, the project stays "thinking" until Council restarts.
    - **Fix:** a 5-minute timeout plus a Stop button.
15. **Codex warns that its approval policy rejects requests.**
    - Seen in the GPT test output: "This thread is configured to ask a human for approval. `codex exec` ... immediately rejects approval requests".
    - When GPT *builds*, any command needing approval fails silently.
    - **Fix:** pass `-c approval_policy="never"` with the sandbox flags in `buildInvocation` (`src/agents.js`), and check build mode.
16. **The plan silently keeps only 6 parts.**
    - **Path:** `extractPlan()` uses `slice(0, MAX_AGENTS)`.
    - **Fix:** keep every part, and run at most N at once (see 9).
17. **Changing a part's agent on the plan card does not recheck anything.**
    - **Path:** `boss.js` `setPart`.
    - **Fix:** show a warning if, for example, a hard part is given to Qwen.
18. **The update button has not been tested end to end.**
    - **Path:** `main.js` `updateCheck` / `updateInstall`. The update folder `G:\council\dist` is hard-coded, and the button quits without the main-process "tasks running" dialog.
    - **Fix:** make the folder a setting; use `confirmQuit` logic; test it with 0.5.1.
19. **Restored Claude/GPT tabs use `--continue` / `resume --last`.**
    - In a folder with no earlier chat they exit, then restart fresh. That's handled, but it flickers. If the folder has an *unrelated* old chat, they continue the wrong conversation.
    - **Fix:** save each tab's session id and resume that exact one.
20. **The Boss sees only the last 30 messages, and records only tasks whose folder matches exactly.**
    - Folders differing in letter case are compared lowercase; that's fine. But plans from removed projects are lost.
    - **Fix:** keep a project-independent history file.
21. **Usage meter missing.**
    - Only "Boss chat so far" is shown. The car-style token gauge per model is still to do (`ws.usage` is already collected per agent).

## C. Suggested order after the reset
1. Team runner (1, 7, 8, 9, 2): worktrees, briefs, order, limit, right model.
2. No trust prompts for runner agents (3), plus sandboxing (13) and the Codex approval flag (15).
3. Boss: streaming, Stop button, timeout, quota-aware GPT (4, 14, 5).
4. Qwen as a real coding agent via llama-server (6).
5. Merge and Output tab, then "ask the agent why it broke, swap its model".
6. Token gauge (21), saving cost (10), small fixes (11, 12, 16–20).
