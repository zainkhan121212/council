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

  // spec: an exact { file, args } to run (Council's own agents); otherwise worked out from kind.
  // env: extra environment variables. meta: anything the caller wants back in list().
  create({ id, kind, cwd, cols, rows, resume, model, spec: given, env: extra, meta }, settings) {
    if (this.list.has(id)) return { ok: true, cwd, existing: true };
    const spec = given || terminalSpec(kind, settings, { resume, model });
    if (spec.error) return { ok: false, error: spec.error };
    const dir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    let proc;
    try {
      proc = pty.spawn(spec.file, spec.args, {
        name: 'xterm-256color', cols: cols || 100, rows: rows || 30, cwd: dir,
        env: { ...cleanEnv(), ...(extra || {}) },
        useConptyDll: false,
      });
    } catch (e) { return { ok: false, error: `Could not start ${kind}: ${e.message}` }; }
    // Batch output a little so a flood of text doesn't swamp the window.
    let buf = '', timer = null;
    // outVersion numbers the output; screenVersion is the newest one the window has drawn (see screen()).
    const rec = { proc, kind, backlog: '', meta: meta || {}, lastOut: Date.now(), outVersion: 0, screenVersion: 0, behindSince: 0, needs: false };
    const flush = rec.flush = () => {
      clearTimeout(timer); timer = null;
      if (buf) { const data = buf; buf = ''; this.send('pty:data', { id, data, version: rec.outVersion }); }
    };
    proc.onData(d => {
      rec.lastOut = Date.now();
      if (rec.screenVersion === rec.outVersion) rec.behindSince = rec.lastOut;
      rec.outVersion++;
      rec.backlog = (rec.backlog + d).slice(-200000); // so a tab opened later still shows everything
      if (rec.onData) rec.onData(d);
      buf += d;
      if (!timer) timer = setTimeout(flush, 8);
    });
    proc.onExit(({ exitCode }) => {
      flush(); // the last bit of output is sent once, here, not again by the timer
      this.list.delete(id);
      this.send('pty:exit', { id, code: exitCode });
      if (rec.onExit) rec.onExit(exitCode);
    });
    this.list.set(id, rec);
    return { ok: true, cwd: dir };
  }

  backlog(id) { const t = this.list.get(id); return t ? t.backlog : ''; }
  // Everything so far plus its number, so a tab opened later neither misses nor repeats output.
  snapshot(id) { const t = this.list.get(id); if (!t) return null; t.flush(); return { data: t.backlog, version: t.outVersion }; }
  // The window has drawn the output up to `version`; needs: the screen shows an approval question.
  screen(id, version, needs) {
    const t = this.list.get(id);
    if (!t || !Number.isInteger(version) || version < t.screenVersion || version > t.outVersion) return;
    t.screenVersion = version; t.needs = needs === true;
  }
  get(id) { return this.list.get(id); }
  write(id, data) { const t = this.list.get(id); if (t) t.proc.write(data); }
  resize(id, cols, rows) { const t = this.list.get(id); if (t && cols > 0 && rows > 0) { try { t.proc.resize(cols, rows); } catch {} } }
  kill(id) { const t = this.list.get(id); if (t) { try { t.proc.kill(); } catch {} this.list.delete(id); } }
  killAll() { for (const id of [...this.list.keys()]) this.kill(id); }
  count() { return this.list.size; }
}

module.exports = { Terminals };
