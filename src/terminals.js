// Interactive terminal tabs (Claude, GPT/Codex, local models, PowerShell, Git Bash),
// powered by node-pty - the same engine VS Code's terminal uses.
const pty = require('@lydell/node-pty');
const os = require('os');
const fs = require('fs');
const { terminalSpec } = require('./agents');

// A terminal tab is a fresh, normal session: drop markers that tell an agent it is running
// inside another Claude Code session (they are present if Council itself was started from one).
function cleanEnv() {
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_(CHILD_SESSION|ENTRYPOINT|SSE_PORT|SESSION_ID))$/i.test(k)) delete env[k];
  return env;
}

class Terminals {
  constructor(send) {
    this.send = send;   // (channel, payload) -> renderer
    this.list = new Map(); // id -> { proc, kind }
  }

  create({ id, kind, cwd, cols, rows }, settings) {
    const spec = terminalSpec(kind, settings);
    if (spec.error) return { ok: false, error: spec.error };
    const dir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    let proc;
    try {
      proc = pty.spawn(spec.file, spec.args, {
        name: 'xterm-256color', cols: cols || 100, rows: rows || 30, cwd: dir,
        env: cleanEnv(),
        useConptyDll: false,
      });
    } catch (e) { return { ok: false, error: `Could not start ${kind}: ${e.message}` }; }
    // Batch output a little so a flood of text doesn't swamp the window.
    let buf = '', timer = null;
    proc.onData(d => {
      buf += d;
      if (!timer) timer = setTimeout(() => { this.send('pty:data', { id, data: buf }); buf = ''; timer = null; }, 8);
    });
    proc.onExit(({ exitCode }) => {
      if (buf) this.send('pty:data', { id, data: buf });
      this.list.delete(id);
      this.send('pty:exit', { id, code: exitCode });
    });
    this.list.set(id, { proc, kind });
    return { ok: true, cwd: dir };
  }

  write(id, data) { const t = this.list.get(id); if (t) t.proc.write(data); }
  resize(id, cols, rows) { const t = this.list.get(id); if (t && cols > 0 && rows > 0) { try { t.proc.resize(cols, rows); } catch {} } }
  kill(id) { const t = this.list.get(id); if (t) { try { t.proc.kill(); } catch {} this.list.delete(id); } }
  killAll() { for (const id of [...this.list.keys()]) this.kill(id); }
  count() { return this.list.size; }
}

module.exports = { Terminals };
