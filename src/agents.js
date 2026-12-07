// Runs the AI command-line agents (Claude Code and OpenAI Codex) headlessly.
// Prompts always go in via stdin, so long multi-line text never has to survive
// Windows command-line quoting.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const APPDATA = process.env.APPDATA || '';
const NPM_ROOT = path.join(APPDATA, 'npm', 'node_modules');

function whereAll(name) {
  try {
    return execFileSync('where.exe', [name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch { return []; }
}

const isRealExe = p => {
  try { return /\.exe$/i.test(p) && fs.statSync(p).size > 100000; } catch { return false; }
};

// A launch spec is { cmd, pre: [args before ours], shell }.
function fromConfigured(p) {
  p = (p || '').trim().replace(/^"|"$/g, '');
  if (!p) return null;
  if (/\.(js|cjs|mjs)$/i.test(p)) return { cmd: 'node', pre: [p], shell: false };
  if (/\.exe$/i.test(p)) return { cmd: p, pre: [], shell: false };
  return { cmd: `"${p}"`, pre: [], shell: true }; // .cmd / .bat
}

function resolveClaude(settings) {
  const c = fromConfigured(settings.claudePath);
  if (c) return c;
  const onPath = whereAll('claude').find(isRealExe);
  if (onPath) return { cmd: onPath, pre: [], shell: false };
  // npm install whose postinstall didn't run: the real binary is nested.
  const nested = path.join(NPM_ROOT, '@anthropic-ai', 'claude-code', 'node_modules',
    '@anthropic-ai', 'claude-code-win32-x64', 'claude.exe');
  if (isRealExe(nested)) return { cmd: nested, pre: [], shell: false };
  const local = path.join(process.env.USERPROFILE || '', '.local', 'bin', 'claude.exe');
  if (isRealExe(local)) return { cmd: local, pre: [], shell: false };
  return null;
}

function resolveCodex(settings) {
  const c = fromConfigured(settings.codexPath);
  if (c) return c;
  const onPath = whereAll('codex');
  const exe = onPath.find(isRealExe);
  if (exe) return { cmd: exe, pre: [], shell: false };
  const js = path.join(NPM_ROOT, '@openai', 'codex', 'bin', 'codex.js');
  if (fs.existsSync(js)) return { cmd: 'node', pre: [js], shell: false };
  const cmd = onPath.find(p => /\.cmd$/i.test(p));
  if (cmd) return { cmd: `"${cmd}"`, pre: [], shell: true };
  return null;
}

function buildInvocation(who, mode, settings) {
  if (who === 'gpt') {
    const spec = resolveCodex(settings);
    if (!spec) return null;
    const args = ['exec', '--skip-git-repo-check'];
    if (settings.codexModel) args.push('-m', settings.codexModel);
    args.push('--sandbox', mode === 'build' ? 'workspace-write' : 'read-only');
    if (mode === 'build' && settings.builderNetwork) args.push('-c', 'sandbox_workspace_write.network_access=true');
    args.push('-'); // read the prompt from stdin
    return { ...spec, args: [...spec.pre, ...args] };
  }
  const spec = resolveClaude(settings);
  if (!spec) return null;
  const model = who === 'sonnet' ? settings.sonnetModel : settings.opusModel;
  const args = ['-p', '--model', model, '--output-format', 'json'];
  if (mode === 'build') {
    args.push('--permission-mode', 'acceptEdits');
    if (settings.builderCommands) {
      // Builders may run commands, but never push, rewrite history, or touch other branches.
      args.push('--allowedTools', 'Bash', 'PowerShell',
        '--disallowedTools', 'Bash(git push:*)', 'Bash(git reset --hard:*)', 'Bash(git checkout:*)',
        'Bash(git switch:*)', 'Bash(git merge:*)', 'Bash(git rebase:*)', 'Bash(git branch -D:*)');
    }
  }
  return { ...spec, args: [...spec.pre, ...args] };
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); }
  catch { try { child.kill(); } catch {} }
}

// Pull the answer text and usage numbers out of each CLI's output.
function parseResult(who, out, err) {
  if (who === 'gpt') {
    const m = (err + '\n' + out).match(/tokens used[:\s]*([\d,]+)/i);
    return { text: out.trim(), usage: { tokens: m ? Number(m[1].replace(/,/g, '')) : 0, cost: 0 } };
  }
  try {
    const j = JSON.parse(out.slice(out.indexOf('{')));
    const u = j.usage || {};
    const tokens = (u.input_tokens || 0) + (u.output_tokens || 0) +
      (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (j.is_error) throw Object.assign(new Error(String(j.result || j.subtype || 'Claude error')), { claude: true });
    return { text: String(j.result ?? '').trim(), usage: { tokens, cost: Number(j.total_cost_usd) || 0 } };
  } catch (e) {
    if (e.claude) throw e;
    return { text: out.trim(), usage: { tokens: 0, cost: 0 } };
  }
}

/**
 * Run one agent turn. Resolves with { text, usage: { tokens, cost } }.
 * opts: { who: 'opus'|'sonnet'|'gpt', prompt, cwd, mode: 'think'|'build',
 *         settings, onData(chunk), onSpawn(child) }
 */
function runAgent({ who, prompt, cwd, mode = 'think', settings, onData = () => {}, onSpawn = () => {} }) {
  return new Promise((resolve, reject) => {
    const inv = buildInvocation(who, mode, settings);
    if (!inv) {
      return reject(new Error(who === 'gpt'
        ? 'Codex CLI not found. Install it with: npm install -g @openai/codex  then run: codex login'
        : 'Claude Code CLI not found. Set its path in Settings.'));
    }
    let child;
    try {
      child = spawn(inv.cmd, inv.args, { cwd, shell: inv.shell, windowsHide: true, env: process.env });
    } catch (e) { return reject(e); }
    onSpawn(child);
    let out = '', err = '';
    child.stdout.on('data', d => { const s = d.toString(); out += s; if (who === 'gpt') onData(s); });
    child.stderr.on('data', d => { const s = d.toString(); err += s; onData(s); });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) { try { resolve(parseResult(who, out, err)); } catch (e) { reject(e); } }
      else reject(new Error(`${who} exited with code ${code}: ${(err || out).slice(-1200)}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

/** Quick health check: returns { ok, detail } for each agent. */
function probe(settings) {
  const check = (spec, args) => {
    if (!spec) return { ok: false, detail: 'not installed' };
    try {
      const outp = execFileSync(spec.shell ? 'cmd.exe' : spec.cmd,
        spec.shell ? ['/d', '/s', '/c', `${spec.cmd} ${args.join(' ')}`] : [...spec.pre, ...args],
        { encoding: 'utf8', windowsHide: true, timeout: 20000 });
      return { ok: true, detail: outp.trim().split(/\r?\n/)[0] };
    } catch (e) { return { ok: false, detail: (e.message || '').slice(0, 200) }; }
  };
  const cs = resolveClaude(settings);
  let claude = check(cs, ['--version']);
  if (claude.ok) {
    let raw = '';
    try {
      raw = execFileSync(cs.cmd, [...cs.pre, 'auth', 'status'], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    } catch (e) { raw = String(e.stdout || ''); } // exits non-zero when signed out
    try {
      const st = JSON.parse(raw.slice(raw.indexOf('{')));
      if (st.loggedIn === false) claude = { ok: false, detail: `${claude.detail} — NOT SIGNED IN. Run: "${cs.cmd}" auth login` };
    } catch { /* older CLI without "auth status": assume fine */ }
  }
  return {
    claude,
    codex: check(resolveCodex(settings), ['--version']),
  };
}

module.exports = { runAgent, probe, killTree };
