#!/usr/bin/env node
// Council guard: a Claude Code "PreToolUse" hook attached to builder agents.
//
// Claude Code's --restricted mode already confines file edits to the task folder.
// This hook adds the missing piece: it inspects every shell command (Bash /
// PowerShell) and every file edit before it runs, and blocks anything that
// reaches outside the task folder or changes the computer itself.
//
// It is a strong guard-rail against mistakes, not an OS-level sandbox: a command
// that hides a path inside generated code (e.g. node -e "...") is not caught.
//
// Exit code 2 = block; the reason on stderr is shown to the agent so it can adapt.
'use strict';
const path = require('path');

function norm(p) {
  let s = String(p || '').trim().replace(/^["']+|["']+$/g, '').replace(/\\/g, '/');
  const m = s.match(/^\/([a-zA-Z])(\/|$)/); // Git Bash: /c/Users -> c:/Users
  if (m) s = `${m[1]}:/${s.slice(3)}`;
  s = path.win32.normalize(s).replace(/\\/g, '/');
  if (s.length > 3) s = s.replace(/\/+$/, '');
  return s.toLowerCase();
}
const inside = (p, root) => p === root || p.startsWith(root.endsWith('/') ? root : root + '/');

const ROOT = norm(process.env.COUNCIL_WORKTREE || process.cwd());
// Only the "throw output away" devices are allowed outside the folder. (Builders that need
// scratch space use a tmp/ folder inside their own task folder.)
const ALLOWED_OUTSIDE = ['/dev/null', 'nul'];
const okPath = p => inside(p, ROOT) || ALLOWED_OUTSIDE.some(a => inside(p, a));

const DENY = [
  [/\bgit\s+(push|checkout|switch|merge|rebase|worktree|remote|filter-branch|update-ref|replace)\b/i,
    'git push/checkout/switch/merge/rebase/worktree are done by Council itself, not by builders'],
  [/\bgit\s+reset\s+--hard\b/i, 'git reset --hard is not allowed'],
  [/\bgit\s+branch\s+(-[a-zA-Z]*[dDmM]\b|--delete|--move)/i, 'deleting or renaming branches is not allowed'],
  [/\bgit\s+config\s+(--global|--system)\b/i, 'changing global git settings is not allowed'],
  [/\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|login|logout|adduser|owner|token|deprecate)\b/i,
    'publishing and account commands are not allowed'],
  [/\b(npm|pnpm|bun)\s+(i|install|add|un|uninstall|rm|remove|update|up|link)\b[^|;&]*\s(-g|--global)\b/i,
    'global installs change the whole computer; install into the project instead'],
  [/\byarn\s+global\b/i, 'global installs change the whole computer; install into the project instead'],
  [/(^|[;&|]\s*)format(\.com)?\s+[a-z]:/i, 'formatting drives is not allowed'],
  [/\b(shutdown|restart-computer|stop-computer|diskpart|bcdedit|regedit|schtasks|takeown|icacls|vssadmin|wmic|setx)\b/i,
    'commands that change the computer itself are not allowed'],
  [/\breg(\.exe)?\s+(add|delete|import|copy|restore|load|unload)\b/i, 'registry changes are not allowed'],
  [/\b(set|new|remove)-item(property)?\b[^|;&]*\bhk(lm|cu|cr|u|cc):/i, 'registry changes are not allowed'],
  [/\bset-executionpolicy\b/i, 'changing the PowerShell execution policy is not allowed'],
  [/\b(sudo|runas)\b|-verb\s+runas/i, 'admin (elevated) commands are not allowed'],
  [/\b(invoke-expression|iex)\b/i, 'Invoke-Expression is not allowed'],
  [/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]*\|\s*(sh|bash|zsh|pwsh|powershell|cmd|python3?|node)\b/i,
    'piping a download straight into a shell is not allowed'],
];
const PIP_INSTALL = /\bpip3?(\.exe)?\s+install\b|\s-m\s+pip\s+install\b/i;
const IN_VENV = /\.venv|\bvenv\b|\benv[\\/]|\s(-t|--target|--prefix)\s/i;

const OUTSIDE_VARS = /(\$\{?(HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|WINDIR)\}?\b)|(%(USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|SYSTEMROOT|WINDIR|HOMEPATH|HOMEDRIVE)%)|(\$env:(USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|WINDIR|HOMEPATH|HOMEDRIVE|HOME)\b)/i;
// Unix-style absolute paths that really point at the file system (not URL paths like "/api/users").
const UNIX_FS = /^\/([a-zA-Z](\/|$)|(etc|usr|bin|sbin|home|root|var|opt|mnt|proc|sys|dev|boot|lib|srv|tmp)(\/|$)|\*?$)/;

function tokens(cmd) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(cmd))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

const CD_WORDS = /^(cd|pushd|set-location|sl|chdir)$/i;

// "git -C . push", "git.exe push", "git --no-pager checkout", "C:/Git/cmd/git.exe" push ...
// all mean "git push": drop the path, ".exe" and git's global options before checking.
const GIT_GLOBAL = /(?:[\w.:\\/-]*[\\/])?\bgit(?:\.exe)?["']?((?:\s+(?:-[Cc]\s*(?:"[^"]*"|'[^']*'|\S+)|--(?:git-dir|work-tree|namespace|exec-path|config-env|super-prefix)(?:=\S+|\s+\S+)|--[a-z][\w-]*|-[pP]))*)(?=\s)/gi;
const normGit = cmd => String(cmd).replace(GIT_GLOBAL, 'git');

// Bash only. "cat > file <<'EOF'" writes the literal text that follows into a file; bash runs
// nothing in it. Code in that text such as path.join(__dirname, '..') must not be judged as a
// path, so such bodies are dropped before the path checks below. This is deliberately strict
// (whitelist): it applies only when
//   - every "<<" in the command is on a line that is exactly: cat|tee, plain words/paths and
//     "> path" redirects, and one heredoc with a QUOTED end tag (unquoted <<EOF expands $(...)),
//   - each body has its end tag, and
//   - what is left (all lines outside the bodies) has no pipe, bracket, brace, backtick,
//     substitution, process substitution, comment or line continuation: nothing that could
//     feed the "file text" into a shell or hide a heredoc,
//   - every line outside the bodies has balanced quotes (so no header sits inside a string),
//   - nothing redefines what "cat"/"tee" means (alias, hash, PATH, functions, shopt...), and
//   - the command has no CR, vertical tab or form feed (bash and JavaScript see those differently).
// Otherwise nothing is dropped, and the command is checked exactly as before.
// Known limit (same as before, and the same as the Write tool): a file written now can be run by
// a later command; the Codex sandbox, not this text check, is what confines that.
const ANY_HEREDOC = /(?<!<)<<(?!<)/g;
const ARGS = String.raw`(?:[ \t]+(?:-a|>>?[ \t]*[\w./-]+|[\w./-]+))*`;
const DATA_HEAD = new RegExp(String.raw`^[ \t]*(?:cat|tee)${ARGS}[ \t]+<<(-?)[ \t]*(['"])([A-Za-z_][\w.-]*)\2(?=[ \t]|$)${ARGS}[ \t]*$`);
const REDEFINE = /\b(alias|unalias|hash|enable|shopt|function|builtin|command|eval|source|exec|declare|typeset|export|set|unset|trap|PATH|BASH_ENV|ENV|IFS|BASH_ALIASES|BASH_CMDS)\b/;
// Shell quote state after reading a line, starting from state q ('' = not inside quotes).
// Tracked across lines, the way bash reads them: '"' "  leaves a double-quoted string open
// even though each quote character appears twice. (Backslashes are refused before this runs.)
function quoteState(line, q) {
  for (const c of line) {
    if (q) { if (c === q) q = ''; }
    else if (c === "'" || c === '"') q = c;
  }
  return q;
}
function dropDataHeredocs(cmd) {
  const src = String(cmd);
  if (/[\r\v\f]/.test(src)) return src;
  const lines = src.split('\n');
  const out = [];
  let q = ''; // quote state at the start of the current line
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ops = line.match(ANY_HEREDOC);
    out.push(line);
    if (line.includes('\\')) return src; // \" would fool the quote tracking
    if (!ops) { q = quoteState(line, q); continue; }
    if (q) return src; // this "<<" sits inside a string: it is not a heredoc header
    const m = ops.length === 1 && line.match(DATA_HEAD);
    if (!m) return src;
    const [whole, dash, qt, tag] = m;
    if (quoteState(whole.replace(`${qt}${tag}${qt}`, ''), '')) return src;
    let j = i + 1;
    while (j < lines.length && (dash ? lines[j].replace(/^\t+/, '') : lines[j]) !== tag) j++;
    if (j >= lines.length) return src; // no end tag
    out.push(lines[j]);
    i = j;
  }
  if (q) return src; // a string is left open at the end
  const rest = out.join('\n');
  if (/[|`(){}#]|\\$/m.test(rest) || REDEFINE.test(rest)) return src;
  return rest;
}

function checkCommand(cmd, cwd, tool = 'Bash') {
  const plain = normGit(cmd);
  for (const [re, why] of DENY) if (re.test(cmd) || re.test(plain)) return why;
  if (PIP_INSTALL.test(cmd) && !IN_VENV.test(cmd)) {
    return 'pip install would change the whole computer; create a virtual env first (python -m venv .venv) and use .venv/Scripts/pip';
  }
  if (tool === 'Bash') cmd = dropDataHeredocs(cmd); // paths below are judged on what runs, not on file text being written
  if (OUTSIDE_VARS.test(cmd)) return 'the command refers to folders outside the task folder (home, AppData, Program Files, Windows)';
  const toks = tokens(cmd);
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    // Follow "cd sub && ... ../x" so relative paths are judged from where they really run.
    if (CD_WORDS.test(toks[i - 1] || '') && !/^[-;&|]/.test(tok)) {
      const next = path.win32.resolve(cwd, tok.replace(/^\/([a-zA-Z])(\/|$)/, '$1:/'));
      if (!okPath(norm(next))) return `"${tok}" is outside the task folder`;
      cwd = next;
      continue;
    }
    if (/^\\\\/.test(tok)) return `network paths are not allowed (${tok})`;
    const drive = tok.search(/(?<![A-Za-z0-9])[a-zA-Z]:[\\/]/);
    let cand = null;
    if (drive >= 0) cand = tok.slice(drive);
    else {
      const t = tok.replace(/^[0-9]*[<>|&]+/, '').replace(/^--?[\w-]+=/, '');
      if (/^~([\\/]|$)/.test(t)) return 'the home folder (~) is outside the task folder';
      if (UNIX_FS.test(t)) cand = t;
      else if (/(^|[\\/])\.\.([\\/]|$)/.test(t)) cand = path.win32.resolve(cwd, t);
    }
    if (cand) {
      const p = norm(cand);
      if (!okPath(p)) return `"${tok}" is outside the task folder`;
    }
  }
  return null;
}

// ---------- Real lock: run the command inside Codex's Windows sandbox ----------
// The sandbox (a restricted Windows token) lets the command write only inside the
// task folder (plus the temp folder, which npm/pip caches need). Reads still work.
const MAX_WRAPPED = 24000; // stay well under Windows' 32k command-line limit

function sandboxArgs(quote) {
  const root = (process.env.COUNCIL_WORKTREE || process.cwd()).replace(/\\/g, '/');
  const args = ['sandbox', '-c', 'sandbox_mode=workspace-write',
    '-c', quote(`sandbox_workspace_write.writable_roots=['${root}']`)]; // TOML literal string: no " needed
  // Always said, also when off: your own Codex settings may have it on.
  args.push('-c', `sandbox_workspace_write.network_access=${process.env.COUNCIL_SANDBOX_NET === '1'}`);
  return args;
}

// The command's only way to the internet (see gate.js), set for the command itself: Claude must not use it.
function gateVars() {
  let v = {}; try { v = JSON.parse(process.env.COUNCIL_GATE || '{}'); } catch {}
  return Object.entries(v).filter(([k, x]) => /^\w+$/.test(k) && !/['\r\n]/.test(x));
}

function wrapCommand(tool, cmd) {
  const exe = (process.env.COUNCIL_SANDBOX_EXE || '').replace(/\\/g, '/');
  if (!exe) return null;
  if (tool === 'Bash') {
    const b64 = Buffer.from(gateVars().map(([k, v]) => `export ${k}='${v}'\n`).join('') + cmd, 'utf8').toString('base64');
    const bash = (process.env.COUNCIL_BASH || 'bash').replace(/\\/g, '/');
    const dq = s => `"${s.replace(/(["\\$`])/g, '\\$1')}"`;
    return [`"${exe}"`, ...sandboxArgs(dq), '--', `"${bash}"`, '-c', `'eval "$(printf %s ${b64} | base64 -d)"'`].join(' ');
  }
  const enc = Buffer.from(gateVars().map(([k, v]) => `$env:${k}='${v}'\n`).join('') + cmd, 'utf16le').toString('base64');
  const ps = (process.env.COUNCIL_PWSH || 'powershell.exe').replace(/\\/g, '/');
  const dq = s => `"${s.replace(/(["`$])/g, '`$1')}"`;
  return ['&', `"${exe}"`, ...sandboxArgs(dq), '--', `"${ps}"`, '-NoProfile', '-NonInteractive', '-EncodedCommand', enc].join(' ');
}

if (require.main === module) {
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  let ev;
  try { ev = JSON.parse(raw); } catch { process.exit(0); }
  const tool = ev.tool_name || '';
  const input = ev.tool_input || {};
  const cwd = ev.cwd || process.env.COUNCIL_WORKTREE || process.cwd();
  let problem = null;
  let wrapped = null;
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = input.file_path || input.notebook_path;
    if (p && !inside(norm(path.win32.resolve(cwd, p)), ROOT)) problem = `edits must stay inside the task folder`;
  } else if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(input.command || '');
    problem = checkCommand(cmd, cwd, tool);
    if (!problem) {
      wrapped = wrapCommand(tool, cmd);
      if (wrapped && wrapped.length > MAX_WRAPPED) {
        problem = 'this command is too long to run safely; save it as a script file in the task folder and run that';
      }
    }
  }
  if (problem) {
    process.stderr.write(`Blocked by Council guard: ${problem}. Work only inside the task folder (${ROOT}), using relative paths.`);
    process.exit(2);
  }
  if (wrapped) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'Council: runs inside the task-folder sandbox',
        updatedInput: { ...input, command: wrapped },
      },
    }));
  }
  process.exit(0);
});
}

module.exports = { checkCommand, norm, wrapCommand, dropDataHeredocs }; // for tests
