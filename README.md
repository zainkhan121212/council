# Council

A Windows desktop app where several AI agents work as one team on your project:
a **Boss** (Claude) plans the work, a team of **Claude, GPT and a local Qwen** model builds it in parallel,
and a reviewer checks the result before you merge.

The agents run through their own command-line tools with **your** subscriptions (Claude Code, Codex CLI)
and a local model on your graphics card. There are no API keys and no extra bill.

## How a team works

1. **Projects**: each project on the left has its own folder, Boss chat, saved tabs and plans.
2. **Talk to the Boss** (Claude Sonnet) about what you want. Press **Plan it** and Claude Opus reads the project and writes a plan: a few parts, each with a difficulty and an agent.
3. **Check the plan** on the right. Change the agent for any part (Opus, Sonnet, GPT or local Qwen), then **Approve**.
4. **The team builds.** Each part runs in its own git worktree and branch, in a visible tab, in the right order. Hard parts go to the strongest models, easy parts to Sonnet or Qwen. If GPT is near its quota, its parts go to Claude.
5. **Council merges** the finished parts, runs `npm test` (inside the sandbox), and **one reviewer** (GPT, or Opus as a fallback) checks the whole change: what was built, **Must fix**, **Small notes**, and a verdict.
6. **You decide**: Merge into your branch, **Redo** a part (same or another agent), or **Merge anyway**. If your project changed while the team worked, Council first tests both together in a throwaway folder, also for **Merge anyway**.

A watchdog reminds an agent that goes quiet and stops it if it stays stuck; its files are kept so Redo can continue from them.
An agent waiting for your approval is never typed into: its tab blinks and Windows notifies you.

The older **council task** flow is still there (`Ctrl+Shift+N`): Opus proposes, GPT critiques until they agree, both vote on who builds, and the other one reviews.

## Tabs and terminals

Next to the **Council** tab you can open as many terminal tabs as you like (**+**, or `Ctrl+Shift+T`):

| Tab | What runs |
|---|---|
| **Claude** | Claude Code, interactive |
| **GPT** | OpenAI Codex, interactive |
| **Local** | An open-source model such as Qwen: LM Studio (`lms chat`) or Ollama (`ollama run qwen3`). Set the model in Settings → *Local model* |
| **PowerShell** / **Bash** | Plain shells |

They are real terminals (xterm.js + node-pty, the same engine VS Code uses) and start in your project folder.

- **Send to**: type a message once at the bottom and send it to every ticked agent, e.g. ask Claude, GPT and Qwen the same question.
- **Hand off selection**: select text in one tab (say, GPT's answer) and paste it into another (say, Claude) for a second opinion.
- **Command palette**: `Ctrl+Shift+P` finds every command, tab and task. The ones you use most come first.
- **New council task**: `Ctrl+Shift+N`, then `Ctrl+Enter` to start it.
- **Shortcuts**: `Ctrl+Tab` switches tabs, `Ctrl+1…9` jumps to a tab, and `Ctrl+Shift+W` closes one. Inside a terminal, `Ctrl+C` copies when text is selected and `Ctrl+V` pastes. On the Council tab, `Ctrl+T` and `Ctrl+K` work too. Inside terminals those keys belong to the shell.

## Install

Run `dist\Council-Setup-<version>.exe` (built with `npm run dist`). It installs for your user only, with Start menu and desktop shortcuts.

The installer isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.

The agents use their own CLIs with **your** subscriptions; there are no API keys and no extra bill:

- **Claude Code CLI**: must be signed in. The app's Agents panel shows the exact `auth login` command if it isn't.
- **Codex CLI** (GPT): `npm install -g @openai/codex`, then `codex login`.

## Safety: builders are locked to their task folder

- **GPT builders** run inside Codex's Windows sandbox (`--sandbox workspace-write`). They can only write inside their task folder, plus the temp folder.
- **Claude builders** run in Claude Code's `--restricted` mode, so file edits are confined to the task folder. Every command also passes through `src/guard.js`, which:
  1. blocks risky commands up front with a clear reason: git push/checkout/merge/reset, global installs, publishing, registry or system changes, admin rights, download-and-run, and paths outside the folder;
  2. runs every allowed command **inside the same Codex Windows sandbox**, so even tricks like `node -e "write ../file"` are stopped by Windows itself.
- Thinking steps (proposals, critiques, votes, reviews) are read-only for both AIs.
- **Internet:** commands in the sandbox have no direct connection. They reach only package sites (npm, yarn, pip, nodejs.org) through a small gate in Council (`src/gate.js`). You can add sites in Settings.
- **Your sign-ins:** your Claude, ChatGPT and Council sign-ins and chats are hidden from commands in the sandbox (`src/private.js`, a Windows permission on those files). Other personal files can still be read, but not changed.
- npm/pip caches are moved to the temp folder so installs work inside the sandbox.

The Agents panel shows the current lock status. Without Codex installed, Claude builders can edit files but not run commands.

## Closing the app

Closing the window keeps Council running in the **system tray**, and tasks keep working. **Quit** from the tray icon asks first if tasks are running. Tasks cut off by quitting, a crash or a restart show as **Paused** and continue automatically the next time Council opens (setting: *Continue paused tasks*). You can also turn on *Start with Windows*.

## Settings

| Setting | Meaning |
|---|---|
| Claude / Codex CLI path | blank = auto-detect |
| Lead / heavy model | Claude model alias for Opus (`opus`) |
| Small-task model | Claude model alias for Sonnet (`sonnet`) |
| GPT model for Codex | model for normal building; a stronger one is used for hard parts and reviews |
| Peer critic | `gpt` or `sonnet` |
| Max debate rounds | rounds before you break the tie |
| Ask me before building | pause after the vote for your OK (recommended) |
| Builders can run commands | npm, tests, etc., inside their own task folder |
| Builders can use the internet | needed for `npm install`; package sites only |
| Other sites builders may reach | for example `github.com`; `*` = the whole internet |
| Hide my AI sign-ins and chats from builders | recommended; off removes the Windows permission again |
| Lock Claude builders in the Windows sandbox | recommended; needs Codex installed |
| Team agents at once | how many team agents may work at the same time (1–6, default 3) |
| Max AI calls per task | safety cap, so a runaway debate can't drain your usage (default 25) |
| Keep running in the tray | closing the window doesn't stop tasks |
| Continue paused tasks | resume interrupted tasks on launch |
| Start with Windows | launch hidden in the tray at login |

Each task shows its usage: AI calls, new tokens (cached re-reads excluded), time, and Claude's API-price estimate. On a subscription the estimate isn't a real charge; it just helps you compare tasks.

## Development

```powershell
npm install
node node_modules/electron/install.js      # npm 12 skips install scripts, so fetch Electron manually
npm start                                  # or double-click start.cmd
npm test                                   # unit and team tests (Node 22+, git on PATH)
npm run dist                               # build the installer into dist
```

Data (settings, projects and history) is stored in `%APPDATA%\Council\council-data.json`, with a backup next to it.

### Versions and releases

- Work is committed to `main`; every push runs the tests on GitHub Actions (`.github/workflows/ci.yml`).
- Each version updates `version` in `package.json` and `CHANGELOG.md`, gets a git tag (`v0.6.10`) and a GitHub Release with its installer.
- To go back to an older version: `git checkout v0.6.10` (or download that release's installer).
