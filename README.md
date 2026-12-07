# Council

A Windows desktop app where AI agents work as a **council** instead of just running side by side.

1. **Opus (lead)** writes a proposal for your request.
2. **GPT via Codex (peer)** critiques it in its own words and ends with `VERDICT: AGREE` or `VERDICT: CHANGES`.
3. Opus revises, and this repeats until they agree. After *Max debate rounds* without agreement, **you** decide.
4. **Both vote** on size and builder. If both say small, **Sonnet** builds. If it's heavy, the builder is whoever both picked (Opus or GPT); if the votes split, the lead's pick wins.
5. The builder works in its **own git worktree and branch** (`council/task-…`), so several tasks can run in parallel.
6. The **other AI reviews** the diff.
7. You **Merge**, **Rework** or **Reject**.

Until Codex is installed, Claude Sonnet stands in as the peer.

## One-time setup

```powershell
cd G:\council
npm install
node node_modules/electron/install.js      # npm 12 skips install scripts, so fetch Electron manually
```

The agents use their own CLIs with **your** subscriptions:

- **Claude Code CLI**: must be signed in. The app's Agents panel shows the exact `auth login` command if it isn't.
- **Codex CLI** (GPT): `npm install -g @openai/codex`, then `codex login`.

## Run

Double-click `start.cmd`, or run `npm start`.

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
| Builders can run commands | builders may run npm, tests, etc. inside their own task folder; git push, reset, checkout and merge stay blocked |
| GPT builder can use the internet | lets Codex run `npm install` and similar |
| Max AI calls per task | safety cap, so a runaway debate can't drain your usage (default 25) |

Each task shows its usage: AI calls, tokens, time, and Claude's API-price estimate. On a subscription the estimate isn't a real charge; it just helps you compare tasks.

Data (settings and task history) is stored in `%APPDATA%\council\council-data.json`.
