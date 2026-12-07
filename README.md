# Council

A Windows desktop app where AI agents work as a **council** instead of just running side by side.

1. **Opus (lead)** writes a proposal for your request.
2. **GPT via Codex (peer)** critiques it in its own words and ends with `VERDICT: AGREE` or `VERDICT: CHANGES`.
3. Opus revises, and this repeats until they agree. After *Max debate rounds* without agreement, **you** decide.
4. **Both vote** on size and builder. If both say small, **Sonnet** builds. If it's heavy, the builder is whoever both picked (Opus or GPT); if the votes split, the lead's pick wins.
5. The builder works in its **own git worktree and branch** (`council/task-…`), so several tasks can run in parallel.
6. The **other AI reviews** the diff, inside the task folder, so it can open and run the new files.
7. You **Merge**, **Rework** or **Reject**. If the merge would **clash** with work merged earlier, Council stops *before* touching your project. **Let AI fix the clash** combines both versions on the task's own branch, has it reviewed again, and then you merge.

Until Codex is installed, Claude Sonnet stands in as the peer.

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
- npm/pip caches are moved to the temp folder so installs work inside the sandbox.

The Agents panel shows the current lock status. Without Codex installed, Claude builders fall back to the guard only.

## Closing the app

Closing the window keeps Council running in the **system tray**, and tasks keep working. **Quit** from the tray icon asks first if tasks are running. Tasks cut off by quitting, a crash or a restart show as **Paused** and continue automatically the next time Council opens (setting: *Continue paused tasks*). You can also turn on *Start with Windows*.

## Settings

| Setting | Meaning |
|---|---|
| Claude / Codex CLI path | blank = auto-detect |
| Lead / heavy model | Claude model alias for Opus (`opus`) |
| Small-task model | Claude model alias for Sonnet (`sonnet`) |
| GPT model for Codex | blank = your Codex account default |
| Peer critic | `gpt` or `sonnet` |
| Max debate rounds | rounds before you break the tie |
| Ask me before building | pause after the vote for your OK (recommended) |
| Builders can run commands | npm, tests, etc., inside their own task folder |
| Builders can use the internet | needed for `npm install` |
| Lock Claude builders in the Windows sandbox | recommended; needs Codex installed |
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
npm run dist                               # build the installer into dist\
```

Data (settings and task history) is stored in `%APPDATA%\Council\council-data.json`.
