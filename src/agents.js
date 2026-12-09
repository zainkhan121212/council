// Runs the AI command-line agents (Claude Code and OpenAI Codex) headlessly.
// Prompts always go in via stdin, so long multi-line text never has to survive
// Windows command-line quoting.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sites } = require('./gate');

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
// Codex installed another way (a codex.exe on PATH or set in Settings) has the same command.
const sandboxExe = settings => {
  const own = codexSandboxExe(), c = own ? null : resolveCodex(settings);
  return own || (c && isRealExe(c.cmd) ? c.cmd : null);
};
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
  const sbx = !!sandboxExe(settings);
  // Commands run in the Windows sandbox. If it is wanted but missing, commands are turned off
  // (fail safe); only turning the sandbox off in Settings allows commands behind the guard alone.
  const want = settings.claudeSandbox !== false;
  return {
    gpt: 'sandbox',
    claude: !settings.builderCommands ? 'no-commands'
      : !want ? 'guard' : sbx && gitBash() ? 'sandbox' : 'no-sandbox',
    net: !settings.builderNetwork || (!openNet(settings) && !(gate && gate.port)) ? 'off' : openNet(settings) ? 'open' : 'packages',
  };
}

// Package-manager caches normally live in AppData, which the sandboxes lock.
// Point them at the temp folder (allowed) so npm/pip installs keep working.
function cacheEnv() {
  const base = path.join(os.tmpdir(), 'council-cache');
  return {
    npm_config_cache: path.join(base, 'npm'),
    // Your own newer npm lives in AppData\npm, which the sandbox cannot open: in PowerShell every "npm" would
    // fail. With another place for global packages, npm uses the copy that came with Node.
    npm_config_prefix: path.join(base, 'npm-global'),
    PIP_CACHE_DIR: path.join(base, 'pip'),
    YARN_CACHE_FOLDER: path.join(base, 'yarn'),
  };
}

// ---------- Internet for agents' commands ----------
// Commands in the sandbox have no direct internet. With "builderNetwork" they get the gate (gate.js),
// which lets only package sites through. "*" in the extra sites gives them the whole internet.
let gate = null;
const useGate = g => { gate = g; };
const openNet = settings => !!settings.builderNetwork && sites(settings.builderSites).includes('*');
const gateEnv = (settings, label) => gate && settings.builderNetwork && !openNet(settings) ? gate.env(label) : {};
// For Codex's own commands only (Codex itself must still reach ChatGPT).
function codexNet(settings, label) {
  const env = Object.entries(gateEnv(settings, label)).map(([k, v]) => `${k}='${v}'`).join(',');
  return ['-c', `sandbox_workspace_write.network_access=${openNet(settings)}`, ...(env ? ['-c', `shell_environment_policy.set={${env}}`] : [])];
}
// For Claude's commands: guard.js puts each one in the sandbox with these.
const guardEnv = (settings, label) => ({ COUNCIL_SANDBOX_EXE: sandboxExe(settings), COUNCIL_SANDBOX_NET: openNet(settings) ? '1' : '0',
  COUNCIL_GATE: JSON.stringify(gateEnv(settings, label)), COUNCIL_BASH: gitBash(), COUNCIL_PWSH: pwshExe() });

/**
 * How to run a project's own "npm test" (or `command`, e.g. the install before it): { cmd, args, opts }, or { error } when it may not run.
 * The team's agents wrote those tests, so they run inside the same Windows sandbox as the agents'
 * commands (write only inside `dir` and the temp folder). If the sandbox is wanted but missing,
 * nothing runs (fail safe); only turning it off in Settings runs the tests without it.
 */
function projectTestSpec(dir, settings, label, command = 'npm test') {
  const opts = { cwd: dir, windowsHide: true, env: { ...process.env, ...cacheEnv(), npm_config_update_notifier: 'false' } };
  if (settings.claudeSandbox === false) return { cmd: command, args: [], opts: { ...opts, shell: true } };
  const exe = sandboxExe(settings);
  Object.assign(opts.env, gateEnv(settings, label));
  if (!exe) return { error: 'The Windows sandbox (from Codex) was not found, so Council did not run the project\'s tests. Install Codex: npm install -g @openai/codex' };
  const args = ['sandbox', '-c', 'sandbox_mode=workspace-write',
    '-c', `sandbox_workspace_write.writable_roots=${JSON.stringify([fwd(dir)])}`,
    '-c', `sandbox_workspace_write.network_access=${openNet(settings)}`,
    '--', 'cmd.exe', '/d', '/s', '/c', command];
  return { cmd: exe, args, opts };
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
// Council's agents never need your own MCP servers or Codex plugins (browser, desktop control...).
// Loading them costs tens of thousands of tokens per step, so Council's runs leave them out.
const CLAUDE_LEAN = ['--strict-mcp-config'];
// Lean Codex: no plugins/apps (their skills list cost ~3.5k tokens on EVERY step), no skills
// catalog and no sub-agent text. "-c plugins={}" alone did not do it: Codex merges tables
// instead of replacing them. File edits, shell, tests and the sandbox are not affected.
const CODEX_LEAN = ['-c', 'mcp_servers={}', '-c', 'plugins={}', '--disable', 'plugins', '--disable', 'apps',
  '-c', 'skills.include_instructions=false', '-c', 'agents.enabled=false', '--disable', 'multi_agent_v2'];
const GIT_DENY = ['Bash(git push:*)', 'Bash(git reset --hard:*)', 'Bash(git checkout:*)', 'Bash(git switch:*)',
  'Bash(git merge:*)', 'Bash(git rebase:*)', 'Bash(git branch -D:*)', 'Bash(git worktree:*)'];

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'];
function effortFor(mode, settings) {
  const v = String((mode === 'build' ? settings.gptEffortBuild : settings.gptEffortThink) || '').trim().toLowerCase();
  return EFFORTS.includes(v) ? v : '';
}

// Which GPT model and thinking level for a job. Normal building uses the cheaper go-to model;
// the strong model is kept for hard parts and the final review, so the quota lasts longer.
function gptModelFor(kind, settings) {
  const strong = settings.codexStrongModel || settings.codexModel || '';
  const pick = v => { v = String(v || '').trim().toLowerCase(); return EFFORTS.includes(v) ? v : ''; };
  if (kind === 'hard') return { model: strong, effort: pick(settings.gptEffortHard) || 'high' };
  if (kind === 'review') return { model: strong, effort: pick(settings.gptEffortHard) || 'high' };
  return { model: settings.codexModel || '', effort: kind === 'build' ? pick(settings.gptEffortBuild) : pick(settings.gptEffortThink) };
}

// opts (optional): { tools: [...] (think mode; [] = no tools), maxTurns, system (replaces Claude Code's
// own long system prompt: much cheaper for plain chat), model + effort (GPT) }
function buildInvocation(who, mode, settings, opts = {}) {
  if (who === 'gpt') {
    const spec = resolveCodex(settings);
    if (!spec) return null;
    const args = ['exec', '--skip-git-repo-check', ...CODEX_LEAN];
    const gm = opts.model || settings.codexModel;
    if (gm) args.push('-m', gm);
    // Codex has a real OS sandbox: read-only for thinking, write-only-inside-the-folder for building.
    args.push('--sandbox', mode === 'build' ? 'workspace-write' : 'read-only');
    // Nobody can answer an approval question in exec mode: never ask, just stay inside the sandbox.
    args.push('-c', 'approval_policy="never"');
    if (mode === 'build') args.push(...codexNet(settings, opts.label));
    // How hard GPT thinks. Planning, critiques, votes and reviews rarely need the top level,
    // and "xhigh" burns through the Codex usage limit fast. Blank = the user's Codex default.
    const effort = opts.effort || effortFor(mode, settings);
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
    args.push('-'); // read the prompt from stdin
    return { ...spec, args: [...spec.pre, ...args] };
  }
  const spec = resolveClaude(settings);
  if (!spec) return null;
  const model = who === 'haiku' ? (settings.haikuModel || 'haiku') : who === 'sonnet' ? (settings.sonnetModel || 'sonnet') : (settings.opusModel || 'opus');
  // --restricted: file tools confined to the working folder, user/project settings ignored,
  // no command tools unless named in --tools. --permission-prompts none: anything that would
  // need a human's approval is denied automatically.
  const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--restricted', '--permission-prompts', 'none', ...CLAUDE_LEAN];
  if (mode === 'build') {
    const tools = [...READ_TOOLS, 'Write', 'Edit'];
    const lock = containment(settings).claude;
    const cmds = lock === 'sandbox' || lock === 'guard';
    if (cmds) tools.push('Bash', 'PowerShell');
    args.push('--tools', tools.join(','), '--permission-mode', 'acceptEdits');
    if (cmds) args.push('--allowedTools', 'Bash', 'PowerShell', '--disallowedTools', ...GIT_DENY);
    args.push('--settings', guardSettingsFile()); // the guard checks every command and edit
  } else {
    args.push('--tools', (Array.isArray(opts.tools) ? opts.tools : READ_TOOLS).join(','), '--no-session-persistence');
    if (opts.system) args.push('--system-prompt', opts.system);
  }
  if (opts.maxTurns) args.push('--max-turns', String(opts.maxTurns));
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
function runAgent({ who, prompt, cwd, mode = 'think', settings, opts = {}, onData = () => {}, onSpawn = () => {} }) {
  return new Promise((resolve, reject) => {
    let inv;
    try { inv = buildInvocation(who, mode, settings, opts); } catch (e) { return reject(e); }
    if (!inv) {
      return reject(new Error(who === 'gpt'
        ? 'Codex CLI not found. Install it with: npm install -g @openai/codex  then run: codex login'
        : 'Claude Code CLI not found. Set its path in Settings.'));
    }
    const env = { ...process.env, ...cacheEnv(), COUNCIL_WORKTREE: cwd };
    if (who !== 'gpt' && mode === 'build' && containment(settings).claude === 'sandbox') {
      Object.assign(env, guardEnv(settings, opts.label));
    }
    let child;
    try {
      // A .cmd/.bat CLI runs through cmd.exe, which glues the arguments together: quote each one
      // ourselves so empty ones (--tools "") and ones with spaces survive.
      const args = inv.shell ? inv.args.map(a => /^[\w.:\/=,@+-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`) : inv.args;
      child = spawn(inv.cmd, args, { cwd, shell: inv.shell, windowsHide: true, env });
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

// llama.cpp (runs a .gguf model file directly). Light settings: whole model on the
// graphics card, a 16k memory window with a compressed (q8_0) cache, one request at a time.
function llamaExe(name, settings) {
  const dirs = [(settings.llamaDir || '').trim(), 'G:\\council-tools\\llama',
    path.join(process.env.USERPROFILE || '', '.council', 'llama')].filter(Boolean);
  for (const d of dirs) { const p = path.join(d, name + '.exe'); if (fs.existsSync(p)) return p; }
  return whereAll(name).find(p => /\.exe$/i.test(p)) || '';
}
function llamaArgs(settings) {
  const ctx = String(parseInt(settings.localContext, 10) || 16384);
  const threads = String(Math.max(2, Math.min(8, Math.floor((require('os').cpus().length || 4) / 2))));
  return ['-ngl', '99', '-c', ctx, '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '-t', threads];
}

/**
 * How to start an interactive terminal tab of each kind.
 * Returns { file, args } for node-pty, or { error } with a friendly fix.
 */
function terminalSpec(kind, settings, opts = {}) {
  // opts.resume: continue this folder's last conversation (Claude --continue, Codex resume --last)
  const fromSpec = s => ({ file: s.shell ? 'cmd.exe' : (s.cmd === 'node' ? (whereAll('node').find(p => /\.exe$/i.test(p)) || 'node.exe') : s.cmd),
    args: s.shell ? ['/d', '/c', s.cmd.replace(/^"|"$/g, '')] : [...s.pre] });
  if (kind === 'claude') {
    const s = resolveClaude(settings);
    if (!s) return { error: 'Claude Code CLI not found. Set its path in Settings.' };
    const r = fromSpec(s);
    if (opts.model) r.args.push('--model', opts.model === 'sonnet' ? (settings.sonnetModel || 'sonnet') : (settings.opusModel || 'opus'));
    if (opts.lean ?? settings.leanTabs !== false) r.args.push(...CLAUDE_LEAN);
    if (opts.resume) r.args.push('--continue');
    return r;
  }
  if (kind === 'codex') {
    const s = resolveCodex(settings);
    if (!s) return { error: 'Codex CLI not installed. Run: npm install -g @openai/codex  then: codex login' };
    const r = fromSpec(s);
    if (opts.resume) r.args.push('resume', '--last');
    if (opts.lean ?? settings.leanTabs !== false) r.args.push(...CODEX_LEAN);
    return r;
  }
  if (kind === 'local') {
    const lms = (settings.localCmd || '').trim();
    if (lms) return { file: 'pwsh.exe', args: ['-NoLogo', '-Command', lms] };
    const gguf = (settings.localModel || '').trim().replace(/^"|"$/g, '');
    if (/\.gguf$/i.test(gguf)) {
      if (!fs.existsSync(gguf)) return { error: `Model file not found: ${gguf}` };
      const cli = llamaExe('llama-cli', settings);
      if (!cli) return { error: 'llama.cpp not found. Set "llama.cpp folder" in Settings (the folder that holds llama-cli.exe).' };
      return { file: cli, args: ['-m', gguf, ...llamaArgs(settings)] }; // llama-cli chats by default
    }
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

// ---------- Team agents: interactive, visible in a tab, started by Council with a job brief ----------
// They work in their own git worktree. Edits are allowed; the guard keeps them inside the folder;
// anything else (commands outside the allow list, network, other folders) asks you in the tab.
const QWEN = { port: 8089, alias: 'qwen3.5-9b' };
// The window llama-server is started with for agents (they need room for their tool list).
const qwenCtx = settings => Math.max(32768, parseInt(settings.localContext, 10) || 0);
function teamAgentSpec(agent, settings, prompt, opts = {}) {
  if (agent === 'opus' || agent === 'sonnet') {
    const s = resolveClaude(settings);
    if (!s) return { error: 'Claude Code CLI not found. Set its path in Settings.' };
    const r = terminalSpec('claude', settings, { model: agent, lean: true });
    if (r.error) return r;
    // The same lock as headless builders: --restricted keeps file tools in the folder (and skips
    // your personal settings, which also saves ~25k tokens); commands run inside the Windows
    // sandbox through the guard. If the sandbox is wanted but missing, commands are turned off.
    const sbx = sandboxExe(settings), bash = gitBash();
    const wantSandbox = settings.claudeSandbox !== false;
    const cmds = !!settings.builderCommands && (!wantSandbox || !!(sbx && bash));
    const tools = ['Read', 'Glob', 'Grep', 'Write', 'Edit', ...(cmds ? ['Bash', 'PowerShell'] : [])];
    r.args.push('--restricted', '--tools', tools.join(','), '--permission-mode', 'acceptEdits',
      '--allowedTools', 'Read', 'Glob', 'Grep', 'Write', 'Edit',
      ...(cmds ? ['Bash(npm test:*)', 'Bash(npm run:*)', 'Bash(node:*)', 'Bash(npx:*)', 'PowerShell'] : []),
      '--disallowedTools', ...GIT_DENY, '--settings', guardSettingsFile(), prompt);
    r.env = cmds && wantSandbox ? guardEnv(settings, opts.label) : {};
    if (settings.builderCommands && !cmds) r.note = 'The Windows sandbox (from Codex) was not found, so this Claude agent may edit files but not run commands.';
    return r;
  }
  if (agent === 'gpt' || agent === 'local') {
    const s = resolveCodex(settings);
    if (!s) return { error: 'Codex CLI not installed. Run: npm install -g @openai/codex  then: codex login' };
    const r = terminalSpec('codex', settings, { lean: true });
    if (r.error) return r;
    r.args.push('--sandbox', 'workspace-write', '--ask-for-approval', 'on-request');
    r.args.push(...codexNet(settings, opts.label));
    if (agent === 'local') {
      // Qwen on this PC through llama-server, driven by Codex so it can read, edit and run tests.
      r.args.push('-c', 'model_provider=qwen', '-c', 'model_providers.qwen.name="Qwen (this PC)"',
        '-c', `model_providers.qwen.base_url="http://127.0.0.1:${QWEN.port}/v1"`, '-c', 'model_providers.qwen.wire_api="responses"',
        '-m', QWEN.alias, '-c', 'model_reasoning_effort="low"',
        // Codex does not know a local model's window, so it never shortens the chat and llama-server
        // rejects the request once it is full ("high demand" error). Tell it the size and compact early.
        '-c', `model_context_window=${qwenCtx(settings)}`, '-c', `model_auto_compact_token_limit=${Math.floor(qwenCtx(settings) * 0.75)}`);
    } else {
      const gm = gptModelFor(opts.hard ? 'hard' : 'build', settings);
      if (gm.model) r.args.push('-m', gm.model);
      if (gm.effort) r.args.push('-c', `model_reasoning_effort="${gm.effort}"`);
    }
    r.args.push(prompt);
    return r;
  }
  return { error: `Unknown agent: ${agent}` };
}

// llama-server for Qwen: started when a Qwen part runs, stopped when none is left.
let llamaProc = null;
function llamaTemplate() {
  for (const p of [path.join(path.dirname(llamaExe('llama-server', {}) || ''), '..', 'qwen-agent.jinja'), 'G:\\council-tools\\qwen-agent.jinja']) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return '';
}
async function qwenUp() {
  try { const r = await fetch(`http://127.0.0.1:${QWEN.port}/health`); if (r.ok) return true; } catch {}
  return false;
}
// Two Qwen parts starting at once share one start (never two servers).
let qwenStarting = null;
function startQwen(settings) {
  if (!qwenStarting) qwenStarting = startQwenNow(settings).finally(() => { qwenStarting = null; });
  return qwenStarting;
}
async function startQwenNow(settings) {
  if (await qwenUp()) return { ok: true };
  const exe = llamaExe('llama-server', settings);
  const model = String(settings.localModel || '').replace(/^"|"$/g, '');
  if (!exe) return { ok: false, error: 'llama-server.exe not found (Settings: llama.cpp folder).' };
  if (!/\.gguf$/i.test(model)) return { ok: false, error: 'Set "Local model" in Settings to your .gguf file.' };
  if (!fs.existsSync(model)) return { ok: false, error: `The local model file was not found: ${model} (Settings: Local model).` };
  const ctx = qwenCtx(settings);
  const args = ['-m', model, ...llamaArgs({ ...settings, localContext: ctx }), '--parallel', '1', '--host', '127.0.0.1',
    '--port', String(QWEN.port), '--alias', QWEN.alias, '--jinja'];
  const tpl = llamaTemplate(); if (tpl) args.push('--chat-template-file', tpl);
  let failed = '', proc;
  try { proc = spawn(exe, args, { windowsHide: true, stdio: 'ignore' }); }
  catch (e) { return { ok: false, error: `Could not start llama-server (${exe}): ${e.message}` }; }
  llamaProc = proc;
  // A broken or blocked llama-server.exe reports an "error" event: answer with a clear message instead of crashing Council.
  proc.on('error', e => { failed = `Could not start llama-server (${exe}): ${e.message}`; if (llamaProc === proc) llamaProc = null; });
  proc.on('exit', code => {
    if (!failed) failed = `llama-server stopped right away (exit code ${code}). The model may not fit in graphics memory, or Qwen was stopped.`;
    if (llamaProc === proc) llamaProc = null;
  });
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 1000));
    if (failed) return { ok: false, error: failed };
    if (await qwenUp()) return { ok: true };
  }
  killTree(proc);
  return { ok: false, error: 'Qwen did not start within a minute.' };
}
function stopQwen() { if (llamaProc) { killTree(llamaProc); llamaProc = null; } }

module.exports = { cacheEnv, gptModelFor, teamAgentSpec, projectTestSpec, useGate, startQwen, stopQwen, QWEN, runAgent, probe, killTree, ClaudeStream, containment, terminalSpec, buildInvocation, llamaExe, llamaArgs };
