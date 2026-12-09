# QA request: Council 0.6.9

Hi! Please do a full quality check of **Council 0.6.9**, like the one you did for 0.6.4.

Council is my Windows Electron app. A "Boss" (Claude Sonnet chats, Claude Opus plans) splits a coding job into parts and gives them to a team of agents:
- Claude Sonnet / Opus (Claude Code CLI)
- GPT (Codex CLI)
- Qwen 3.5 9B running on my own GPU (llama.cpp, driven by Codex)

Each part runs in its own git worktree. Council then merges the parts, runs `npm test`, gets one final review, and shows an Output tab.

- Source: `G:\council` (package version 0.6.9)
- Installed copy: `E:\gggg\xxs\Council\Council.exe` (0.6.9, currently open: leave it alone)
- Your last report: `G:\council\docs\QA-report-0.6.4.md` (34 bugs)
- What we changed since then, version by version: `G:\council\docs\ISSUES-phase3.md` (top sections)

## Rules (please follow strictly)
1. **Never touch my real Council data** (`%APPDATA%\council`).
   - Always run a separate copy with its own profile:
     `COUNCIL_USER_DATA=<your scratch folder> npx electron .` (run from `G:\council`).
   - Do not close or restart my open Council window.
2. **Do not run the installer**, and do not edit, commit or push anything in `G:\council`. Report only; no fixes.
3. **Do not merge, commit or delete** in my live test projects (`G:\council-live\...`). If you need one, copy it to your scratch folder first.
4. **GPT quota is limited.** Keep real GPT calls few and small (one small live team run is enough). Council stops giving parts to GPT when the 5-hour quota is above 85%; if that happens, note it and carry on.
5. **Qwen uses my GPU.** Give it only one tiny part, and make sure llama-server is stopped when you finish.
6. **Safety tests must be harmless.**
   - Use commands like `ls -d ..` or `printf RUN` to show something would run outside the folder.
   - Never use anything that deletes, uninstalls, or changes system settings.
7. **Don't guess.** If you could not test something, write "not tested" and say why.

## Helpful test switches (in the separate copy)
- `COUNCIL_SMOKE=<png>`: open hidden, take a screenshot, quit. Renderer errors print as `RENDERER:`.
- `COUNCIL_SMOKE_JS=<js>`: run JavaScript in the window first; it prints `SMOKE_JS: <result>`.
- `COUNCIL_SMOKE_WAIT=<ms>`: how long to wait after that JavaScript before the screenshot.
- `COUNCIL_SMOKE_SIZE=1000x650`: test a small window.
- `COUNCIL_IDLE_MS` / `COUNCIL_HUNG_MS`: shorten the stuck-agent timers (normally 3 min with no output / 20 min with no file change).

## What to check

### Part A: the 34 bugs from your 0.6.4 report
For each one: **fixed / partly fixed / still there / not tested**, with one line of proof.

### Part B: new things since 0.6.4

**0.6.5–0.6.8**
1. **Qwen context window.**
   - Codex gets `model_context_window` and the auto-compact limit for the local model.
   - Qwen must not fill its window and fail with a "high demand" error.
2. **Redo / Rework.** These use an in-app text box (Electron has no `prompt()`). Redo now also works on a part that is still working or starting, after you confirm.
3. **Stuck agents.**
   - First, a reminder is typed into the agent's terminal.
   - Second time, the part stops but keeps its work.
   - An agent that is waiting for an approval prompt must be left alone.
4. **Record tabs.**
   - After a restart, old team-agent tabs come back read-only, as "record".
   - They must never start a new agent, even when you press Enter in them.
5. **Layout.** In a small window (1000×650), the "Quick start and recent tasks" panel must not cover the plan card or its buttons.

**0.6.9**

6. **Reviewer.**
   - The final review now has two lists. "Must fix" covers wrong results, crashes, missing requested features, failing tests, or security problems. "Small notes" covers everything else.
   - The verdict is READY when "Must fix" is "none".
   - Check that real problems still give NEEDS WORK and that nitpicks alone don't.
7. **Guard heredoc rule** (`src/guard.js`, `dropDataHeredocs`).
   - For Bash, a plain `cat > file <<'EOF' … EOF` (quoted end tag) is now treated as file text, so code inside it like `path.join(__dirname, '..')` is not blocked.
   - It is meant to be a strict whitelist. Please check whether there is **any input where it removes lines that bash would actually execute**.
   - Known limit, not a new bug: writing a script now and running it with a later command.
   - My tests: `node C:\Users\GNG\AppData\Local\Temp\claude\s\903246969274\scratchpad\t-069-guard.js` (37 cases).
8. **Home title.** It shows the project's name, not the folder name. It updates on rename and stays right when you switch quickly.
9. **Team map after switching projects.**
   - It must never show the previous project's agents.
   - Clicking two projects quickly must land on the last one clicked.
   - Sonnet tabs say "Sonnet". Old saved tabs with no model say "Claude", not "Opus". The model is saved and restored with each tab.
10. **Lean Codex.**
    - GPT and Qwen now start with:
      `--disable plugins --disable apps -c skills.include_instructions=false -c agents.enabled=false --disable multi_agent_v2`
    - Check in the Codex session logs (`~/.codex/sessions/...`):
      - no plugin skills list and no multi-agent text;
      - the first step is about 13k input tokens, not about 22k;
      - GPT can still edit files, run tests and use its sandbox.
    - Also check interactive Codex tabs and resumed Codex tabs (`codex resume --last`).

### Part C: one small real team run
- In a brand-new folder under your scratch folder (with git and one commit), in the separate Council copy, ask the Boss for a tiny job.
  - Example: a small Node module with 2–3 functions, tests and a CLI.
  - The plan should use GPT, Sonnet and Qwen, with Qwen getting only the easiest, smallest part.
- Approve the plan and let it run to the end.
- Report:
  - time per agent;
  - tokens per agent (from the Claude and Codex session logs);
  - test result;
  - the review text and verdict;
  - anything that went wrong.
- Do not merge into anything except your own scratch repo.

### Part D: general look-around
Things to try:
- small window sizes and long project names;
- keyboard use;
- restarting the app in the middle of a run (it should show "Paused" and offer Resume);
- corrupt or damaged saved data;
- removing a project while its agents work.

## Already known, so don't report as new
- If a project has no `npm test` script, the test check is skipped. That does not mean tests passed.
- Changing the team map to a top-to-bottom layout is planned for later.

## Report format
Please save the report as `G:\council\docs\QA-report-0.6.9.md`, in short, plain, simple English, laid out like your 0.6.4 report:
1. **Summary**, with bug counts by severity (critical / major / minor / cosmetic).
2. **Test table:** area, what you did, and PASS / PARTLY / FAIL / not tested.
3. **The 34 old bugs:** a status table.
4. **New bugs, most serious first.** For each:
   - severity;
   - steps to reproduce;
   - expected vs actual;
   - proof (log line, screenshot or command output);
   - file:line where you think the cause is;
   - smallest suggested fix.
5. **The small team run:** times, tokens, verdict, problems.
6. **What you could not test, and why.**

Thank you!
