// Runs the AI command-line agents (Claude Code and OpenAI Codex) headlessly.
// Prompts always go in via stdin, so long multi-line text never has to survive
// Windows command-line quoting.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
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

// ---------- Sandbox helpers ----------
const cache = {};
function once(key, fn) { if (!(key in cache)) cache[key] = fn(); return cache[key]; }

function findFile(dir, name, depth) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) if (e.isFile() && e.name.toLowerCase() === name) return path.join(dir, e.name);
  if (depth <= 0) return null;
  for (const e of entries) if (e.isDirectory()) { const f = findFile(path.join(dir, e.name), name, depth - 1); if (f) return f; }
  return null;
}
// Codex's native binary: its "sandbox" command runs any command under a restricted Windows token.
const codexSandboxExe = () => once('codexExe', () => {
  const known = path.join(NPM_ROOT, '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64',
    'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
  if (isRealExe(known)) return known;
  const found = findFile(path.join(NPM_ROOT, '@openai'), 'codex.exe', 8);
  return found && isRealExe(found) ? found : null;
});
const gitBash = () => once('bash', () => {
  for (const g of whereAll('git')) {
    const b = path.join(path.dirname(path.dirname(g)), 'bin', 'bash.exe');
    if (fs.existsSync(b)) return b;
  }
  return whereAll('bash').find(p => !/system32/i.test(p)) || null;
});
const pwshExe = () => once('pwsh', () => whereAll('pwsh').find(p => /\.exe$/i.test(p)) || 'powershell.exe');

/** How each builder is contained right now (shown in the app). */
function containment(settings) {
  const sbx = !!codexSandboxExe();
  return {
    gpt: 'sandbox',
    claude: !settings.builderCommands ? 'no-commands'
      : settings.claudeSandbox !== false && sbx && gitBash() ? 'sandbox' : 'guard',
  };
}

// Package-manager caches normally live in AppData, which the sandboxes lock.
// Point them at the temp folder (allowed) so npm/pip installs keep working.
function cacheEnv() {
  const base = path.join(os.tmpdir(), 'council-cache');
  return {
    npm_config_cache: path.join(base, 'npm'),
    PIP_CACHE_DIR: path.join(base, 'pip'),
    YARN_CACHE_FOLDER: path.join(base, 'yarn'),
  };
}

// ---------- Claude builder guard (PreToolUse hook) ----------
const fwd = p => p.replace(/\\/g, '/');
function guardSettingsFile() {
  // In the packaged app guard.js is unpacked from app.asar so a plain `node` can run it.
  const guard = fwd(path.join(__dirname, 'guard.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'));
  const node = fwd(whereAll('node').find(p => /\.exe$/i.test(p)) || 'node');
  const settings = {
    hooks: {
      PreToolUse: [{
        matcher: 'Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit',
        hooks: [{ type: 'command', command: `"${node}" "${guard}"`, timeout: 20 }],
      }],
    },
  };
  const dir = path.join(os.tmpdir(), 'council');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'guard-settings.json');
  const text = JSON.stringify(settings, null, 2);
  try { if (fs.readFileSync(file, 'utf8') === text) return file; } catch {}
  fs.writeFileSync(file, text);
  return file;
}

const READ_TOOLS = ['Read', 'Glob', 'Grep'];
const GIT_DENY = ['Bash(git push:*)', 'Bash(git reset --hard:*)', 'Bash(git checkout:*)', 'Bash(git switch:*)',
  'Bash(git merge:*)', 'Bash(git rebase:*)', 'Bash(git branch -D:*)', 'Bash(git worktree:*)'];

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'];
function effortFor(mode, settings) {
  const v = String((mode === 'build' ? settings.gptEffortBuild : settings.gptEffortThink) || '').trim().toLowerCase();
  return EFFORTS.includes(v) ? v : '';
}

function buildInvocation(who, mode, settings) {
  if (who === 'gpt') {
    const spec = resolveCodex(settings);
    if (!spec) return null;
    const args = ['exec', '--skip-git-repo-check'];
    if (settings.codexModel) args.push('-m', settings.codexModel);
    // Codex has a real OS sandbox: read-only for thinking, write-only-inside-the-folder for building.
    args.push('--sandbox', mode === 'build' ? 'workspace-write' : 'read-only');
    if (mode === 'build' && settings.builderNetwork) args.push('-c', 'sandbox_workspace_write.network_access=true');
    // How hard GPT thinks. Planning, critiques, votes and reviews rarely need the top level,
    // and "xhigh" burns through the Codex usage limit fast. Blank = the user's Codex default.
    const effort = effortFor(mode, settings);
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
    args.push('-'); // read the prompt from stdin
    return { ...spec, args: [...spec.pre, ...args] };
  }
  const spec = resolveClaude(settings);
  if (!spec) return null;
  const model = who === 'sonnet' ? settings.sonnetModel : settings.opusModel;
  // --restricted: file tools confined to the working folder, user/project settings ignored,
  // no command tools unless named in --tools. --permission-prompts none: anything that would
  // need a human's approval is denied automatically.
  const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--restricted', '--permission-prompts', 'none'];
  if (mode === 'build') {
    const tools = [...READ_TOOLS, 'Write', 'Edit'];
    if (settings.builderCommands) tools.push('Bash', 'PowerShell');
    args.push('--tools', tools.join(','), '--permission-mode', 'acceptEdits');
    if (settings.builderCommands) args.push('--allowedTools', 'Bash', 'PowerShell', '--disallowedTools', ...GIT_DENY);
    args.push('--settings', guardSettingsFile()); // the guard checks every command and edit
  } else {
    args.push('--tools', READ_TOOLS.join(','));
  }
  return { ...spec, args: [...spec.pre, ...args] };
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); }
  catch { try { child.kill(); } catch {} }
}

// ---------- Claude stream-json -> readable live text ----------
function brief(input) {
  if (!input || typeof input !== 'object') return '';
  const v = input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.path ?? input.url;
  return String(v ?? JSON.stringify(input)).replace(/\s+/g, ' ').slice(0, 160);
}
function resultText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(x => (x && x.text) || '').join('');
  return '';
}

class ClaudeStream {
  constructor(onData) {
    // Track whether output currently ends mid-line, so tool lines always start on a new line.
    this.atLineStart = true;
    this.onData = s => { if (!s) return; onData(s); this.atLineStart = s.endsWith('\n'); };
    this.nl = () => { if (!this.atLineStart) this.onData('\n'); };
    this.buf = ''; this.final = null; this.streamed = new Set(); this.thinking = new Set(); this.cur = null; }
  feed(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line) this.line(line);
    }
  }
  end() { if (this.buf.trim()) this.line(this.buf.trim()); this.buf = ''; return this.final; }
  line(line) {
    let ev;
    try { ev = JSON.parse(line); } catch { this.onData(line + '\n'); return; }
    const out = this.onData;
    if (ev.type === 'stream_event') {
      const e = ev.event || {};
      if (e.type === 'message_start') this.cur = e.message && e.message.id;
      else if (e.type === 'content_block_delta' && e.delta) {
        if (e.delta.type === 'text_delta') { out(e.delta.text); this.streamed.add(this.cur); }
        else if (e.delta.type === 'thinking_delta' && !this.thinking.has(this.cur)) { this.thinking.add(this.cur); this.nl(); out('(thinking…)\n'); }
      } else if (e.type === 'message_stop') this.nl();
    } else if (ev.type === 'assistant' && ev.message) {
      for (const b of ev.message.content || []) {
        if (b.type === 'tool_use') { this.nl(); out(`→ ${b.name}: ${brief(b.input)}\n`); }
        else if (b.type === 'text' && !this.streamed.has(ev.message.id)) { this.nl(); out(b.text + '\n'); }
      }
    } else if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
      for (const b of ev.message.content) {
        if (b.type !== 'tool_result') continue;
        this.nl();
        const t = resultText(b.content).trim().replace(/\s*\n\s*/g, ' ⏎ ');
        out(`  ${b.is_error ? '✗' : '↳'} ${t.slice(0, 300)}${t.length > 300 ? '…' : ''}\n`);
      }
    } else if (ev.type === 'result') this.final = ev;
  }
}

function claudeUsage(r) {
  const u = (r && r.usage) || {};
  // New tokens only: cached re-reads are cheap and would make every number look huge.
  const tokens = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
  return { tokens, cost: Number(r && r.total_cost_usd) || 0 };
}

/**
 * Run one agent turn. Resolves with { text, usage: { tokens, cost } }.
 * opts: { who: 'opus'|'sonnet'|'gpt', prompt, cwd, mode: 'think'|'build',
 *         settings, onData(chunk), onSpawn(child) }
 */
function runAgent({ who, prompt, cwd, mode = 'think', settings, onData = () => {}, onSpawn = () => {} }) {
  return new Promise((resolve, reject) => {
    let inv;
    try { inv = buildInvocation(who, mode, settings); } catch (e) { return reject(e); }
    if (!inv) {
      return reject(new Error(who === 'gpt'
        ? 'Codex CLI not found. Install it with: npm install -g @openai/codex  then run: codex login'
        : 'Claude Code CLI not found. Set its path in Settings.'));
    }
    const env = { ...process.env, ...cacheEnv(), COUNCIL_WORKTREE: cwd };
    if (who !== 'gpt' && mode === 'build' && containment(settings).claude === 'sandbox') {
      Object.assign(env, {
        COUNCIL_SANDBOX_EXE: codexSandboxExe(),
        COUNCIL_SANDBOX_NET: settings.builderNetwork ? '1' : '0',
        COUNCIL_BASH: gitBash(),
        COUNCIL_PWSH: pwshExe(),
      });
    }
    let child;
    try {
      child = spawn(inv.cmd, inv.args, { cwd, shell: inv.shell, windowsHide: true, env });
    } catch (e) { return reject(e); }
    onSpawn(child);
    const stream = who === 'gpt' ? null : new ClaudeStream(onData);
    let out = '', err = '';
    child.stdout.on('data', d => {
      const s = d.toString();
      if (stream) stream.feed(s); else { out += s; onData(s); }
    });
    child.stderr.on('data', d => { const s = d.toString(); err += s; onData(s); });
    child.on('error', reject);
    child.on('close', code => {
      if (who === 'gpt') {
        if (code !== 0) return reject(new Error(`GPT (Codex) exited with code ${code}: ${(err || out).slice(-1200)}`));
        const m = (err + '\n' + out).match(/tokens used[:\s]*([\d,]+)/i);
        return resolve({ text: out.trim(), usage: { tokens: m ? Number(m[1].replace(/,/g, '')) : 0, cost: 0 } });
      }
      const r = stream.end();
      if (!r) return reject(new Error(`Claude exited with code ${code} without an answer: ${err.slice(-1200)}`));
      if (r.is_error || r.subtype !== 'success') {
        return reject(new Error(`Claude stopped (${r.subtype || 'error'}): ${String(r.result || err || '').slice(-1200)}`));
      }
      resolve({ text: String(r.result ?? '').trim(), usage: claudeUsage(r) });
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
        { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
      return { ok: true, detail: outp.trim().split(/\r?\n/)[0] };
    } catch (e) { return { ok: false, detail: (e.message || '').slice(0, 200) }; }
  };
  const cs = resolveClaude(settings);
  let claude = check(cs, ['--version']);
  if (claude.ok) {
    let raw = '';
    try {
      raw = execFileSync(cs.cmd, [...cs.pre, 'auth', 'status'], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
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

/**
 * How to start an interactive terminal tab of each kind.
 * Returns { file, args } for node-pty, or { error } with a friendly fix.
 */
function terminalSpec(kind, settings) {
  const fromSpec = s => ({ file: s.shell ? 'cmd.exe' : (s.cmd === 'node' ? (whereAll('node').find(p => /\.exe$/i.test(p)) || 'node.exe') : s.cmd),
    args: s.shell ? ['/d', '/c', s.cmd.replace(/^"|"$/g, '')] : [...s.pre] });
  if (kind === 'claude') {
    const s = resolveClaude(settings);
    return s ? fromSpec(s) : { error: 'Claude Code CLI not found. Set its path in Settings.' };
  }
  if (kind === 'codex') {
    const s = resolveCodex(settings);
    return s ? fromSpec(s) : { error: 'Codex CLI not installed. Run: npm install -g @openai/codex  then: codex login' };
  }
  if (kind === 'local') {
    const lms = (settings.localCmd || '').trim();
    if (lms) return { file: 'pwsh.exe', args: ['-NoLogo', '-Command', lms] };
    const exe = whereAll('lms').find(p => /\.exe$/i.test(p)) ||
      [path.join(process.env.USERPROFILE || '', '.lmstudio', 'bin', 'lms.exe')].find(p => fs.existsSync(p));
    if (exe) return { file: exe, args: ['chat', ...(settings.localModel ? [settings.localModel] : [])] };
    const ollama = whereAll('ollama').find(p => /\.exe$/i.test(p));
    if (ollama) return { file: ollama, args: ['run', settings.localModel || 'qwen3'] };
    return { error: 'No local model runner found. Install LM Studio (lmstudio.ai) or Ollama (ollama.com), download a model such as Qwen, then try again.' };
  }
  if (kind === 'bash') {
    const b = gitBash();
    return b ? { file: b, args: ['--login', '-i'] } : { error: 'Git Bash not found.' };
  }
  return { file: pwshExe(), args: ['-NoLogo'] };
}

module.exports = { runAgent, probe, killTree, ClaudeStream, containment, terminalSpec, buildInvocation };
