// Team runner: turns an approved Boss plan into real work.
//  - A "team branch" (own worktree) collects the finished parts; your project is not touched
//    until you press "Merge into <branch>" on the Output view.
//  - Each part gets its own worktree (branched from the team branch, so it sees parts merged
//    before it), a written job brief, and its agent started visibly in a tab.
//  - Parts wait for the parts they depend on ("after"). At most `teamMax` agents run at once.
//  - An agent signals it is finished by writing .council/done.md (first line DONE or FAILED).
//    Council then commits its work, merges it into the team branch (one merge at a time; an AI
//    fixes clashes), and starts the next parts.
//  - When every part is merged, tests run (in the sandbox, without freezing the app) and ONE reviewer
//    checks it. "Ready" only when the tests pass and the review says READY; otherwise "Needs work".
//  - If your project changed since the team started, Council tests both together before merging.
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync, spawn } = require('child_process');
const g = require('./git');
const agentsMod = require('./agents'); // runAgent, startQwen and stopQwen are looked up when used, so tests can stand in for them
const { teamAgentSpec, gptModelFor, killTree } = agentsMod;
const { usageToday } = require('./usage');
// What an agent prints when its plan's quota is used up (Codex: "You've hit your usage limit ... try again at 4:50 AM").
const OUT_OF_QUOTA = /hit your usage limit|usage limit\. Upgrade|purchase more credits|rate limit reached/i;
// Keep some GPT quota in reserve: no new GPT parts above these levels (5-hour and weekly window).
const GPT_RESERVE = { fiveHour: 85, weekly: 95 };
// Who takes over a part when GPT cannot: easy -> free local Qwen (if set up), medium -> Sonnet, hard -> Opus.
const fallbackFor = (p, settings) => p.difficulty === 'hard' ? 'opus'
  : p.difficulty === 'easy' && /\.gguf$/i.test(String((settings && settings.localModel) || '').trim().replace(/^"|"$/g, '')) ? 'local' : 'sonnet';
const DIFF_MAX = 60000; // characters of diff the reviewer gets; the rest is listed by file name
const TEST_TIMEOUT = 5 * 60 * 1000;

const OPTS = { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const git = (cwd, args) => execFileSync('git', args, { cwd, ...OPTS }).trim();
const gitTry = (cwd, args) => { const r = spawnSync('git', args, { cwd, ...OPTS }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }; };
// File names exactly as they are (café.txt stays café.txt): NUL-separated, no quoting.
const GITX = ['--literal-pathspecs', '-c', 'core.quotePath=false'];
const zlist = s => String(s || '').split('\0').filter(Boolean);

const MODEL = { opus: 'Claude Opus', sonnet: 'Claude Sonnet', gpt: 'GPT (Codex)', local: 'Qwen 3.5 9B (this PC)' };
const CLAUDE_MODEL = { opus: 'opus', sonnet: 'sonnet' }; // shown on the team map; saved with the tab
const KIND = { opus: 'claude', sonnet: 'claude', gpt: 'codex', local: 'local' };
const ACTIVE = ['starting', 'working', 'merging'];
const DEAD = ['failed', 'stopped', 'paused'];
// A team agent that goes quiet without writing done.md: its turn ended (no output for IDLE_MS)
// or it hangs on one step (output, but no file in its folder changed for HUNG_MS).
// Council reminds it once; if it is still stuck after that, the part is stopped so you can Redo it.
const IDLE_MS = +process.env.COUNCIL_IDLE_MS || 3 * 60 * 1000;
const HUNG_MS = +process.env.COUNCIL_HUNG_MS || 20 * 60 * 1000;
const SCAN_MS = Math.min(30000, Math.max(2000, Math.floor(IDLE_MS / 4)));
// An agent waiting for your approval is not stuck: that is your call (the tab already asks you).
const NEEDS_OK = /Do you want to (proceed|make this edit|create|run|allow|fetch)|Would you like to (run|make|allow)|Allow (command|this|once|for this)|approve this|needs your approval|\[y\/N\]|\(y\/n\)/i;
const NUDGE = 'Council: you seem to have stopped before finishing. Read .council/brief.md again and finish the job (make the tests pass). When you are done, create .council/done.md exactly as the brief says. If you cannot finish, create .council/done.md with FAILED on the first line and say why.';
// Newest change time of the files in a folder (skips .git, node_modules and Council's own files).
function newestChange(dir, limit = 4000) {
  let newest = 0, seen = 0;
  const walk = d => {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (++seen > limit) return;
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.council') continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else { try { const m = fs.statSync(f).mtimeMs; if (m > newest) newest = m; } catch {} }
    }
  };
  walk(dir);
  return newest;
}
const START_PROMPT = 'Read the file .council/brief.md in this folder and do the job it describes. When you are completely finished, create the file .council/done.md exactly as the brief says.';

function brief(w, plan, p) {
  const others = plan.parts.filter(x => x.id !== p.id).map(x => `- ${x.title} (${MODEL[x.agent]}): ${x.files.join(', ') || 'files not set'}`).join('\n');
  return `# Your job: ${p.title}

You are one agent on a team led by the Boss (Claude Opus). Other agents build the other parts at the same time, each in their own copy of the project.
Project: ${w.name}
Whole job: ${plan.summary || ''}

## Your part
${p.goal || p.title}
Difficulty: ${p.difficulty}
Files you own (change only these, unless a tiny change elsewhere is unavoidable): ${p.files.join(', ') || 'choose sensible new files'}
${p.after && p.after.length ? `Parts finished before yours (their code is already in this folder): ${p.after.map(id => (plan.parts.find(x => x.id === id) || {}).title || id).join(', ')}\n` : ''}${(p.userNotes || []).length ? `\nThe user changed this part later. This wins over the text above:\n${p.userNotes.map(x => `- ${x}`).join('\n')}\n` : ''}${p.redoNote ? `\nNote from Council about this part:\n${p.redoNote}\n` : ''}
Other parts (do NOT build them):
${others || '- none'}

## Rules
- Work only inside this folder. Your files go into the folder itself, never into .council: that is only for the brief and done.md, and anything else in it is thrown away. Read only the files you need, and follow the existing style.
- Keep it simple: make the smallest change that does the job. Reuse code the project already has; prefer the standard library over new packages.
- No extra layers, options, or "for later" code nobody asked for. But do keep real input checks and error handling.
- Add or update a few meaningful tests for your part and run them (for example: npm test). Fix failures in your own files.
  If "Your part" says no tests, or to leave tests or other files alone, follow that instead: your part's own instructions win over these general rules.
${p.agent === 'local' ? `- Writing a file with PowerShell: put the text in a single-quoted here-string (@' ... '@). In double quotes (@" ... "@) PowerShell removes things like $5 or \${name}. To change a file, overwrite it; do not delete it first.
` : ''}- Do not run git commands. Council commits your work for you.
- Do not ask questions unless you are truly blocked. Make sensible choices and mention them in done.md.

## When you are finished
Create the file .council/done.md. First line: DONE (or FAILED: <reason> if you could not finish).
Then 3 to 6 short lines: what you changed, which files, and the test result.
`;
}

// Small models sometimes write their files next to the brief, in .council, which is never saved.
// The files this part should make are moved to their place, if nothing is there yet.
function outOfCouncil(p) {
  const root = path.join(p.dir, '.council');
  return p.files.filter(f => {
    const from = path.resolve(root, f), to = path.resolve(p.dir, f);
    if (!from.startsWith(root + path.sep) || to === root || to.startsWith(root + path.sep) || fs.existsSync(to)) return false;
    try { if (!fs.lstatSync(from).isFile()) return false; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); return true; } catch { return false; }
  });
}

let reviewSeq = 0; // numbers each final review (see finish)

// Is the agent showing an approval question? 'asking' | 'clear' | 'unknown'.
// The window draws each agent's terminal and reports what the screen shows, with the number of the
// output it has drawn. When that is the newest output, the screen decides: an old, answered
// question further up no longer counts. While newer output is still being drawn: unknown, so wait.
// If the window cannot keep up (hidden windows draw slowly) or does not report at all, the recent
// text decides (careful: a recent question counts).
const DRAW_MS = 5000;
function screenState(rec) {
  if (!rec) return 'unknown';
  if (rec.outVersion !== undefined) {
    if (rec.screenVersion === rec.outVersion) return rec.needs ? 'asking' : 'clear';
    if (Date.now() - (rec.behindSince || 0) < DRAW_MS) return 'unknown';
  }
  if (rec.needs) return 'asking';
  const tail = String(rec.backlog || '').slice(-12000).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const re = new RegExp(NEEDS_OK.source, 'gi');
  let last = -1, m;
  while ((m = re.exec(tail))) last = m.index;
  return last >= 0 && tail.length - last < 5000 ? 'asking' : 'clear';
}

// done.md: 'done' | 'failed' | 'unfinished' (exists but first line is not DONE/FAILED) | null (missing)
function doneState(file) {
  let t;
  try { t = fs.readFileSync(file, 'utf8'); } catch { return { state: null, text: '' }; }
  const first = (t.split(/\r?\n/).find(l => l.trim()) || '').trim().replace(/^[#*\s]+/, '');
  return { state: /^DONE\b/i.test(first) ? 'done' : /^FAILED\b/i.test(first) ? 'failed' : 'unfinished', text: t.trim() };
}
// The reviewer's verdict: 'ready' | 'needs' | null (no clear verdict).
// READY counts only when the review agrees with itself:
//   - the very last line is the verdict (a "Correction: ..." after READY cancels it), and
//   - there is exactly one "Must fix" section, and it clearly says there is nothing to fix.
// Markdown around words is ignored, never inside them ("REA_DY" is not READY).
const plainLine = l => l.trim().replace(/^(?:>\s*)+/, '').replace(/^#{1,6}\s+/, '')
  .replace(/(^|[\s:(])[*_`]+(?=\S)/g, '$1').replace(/(\S)[*_`]+(?=$|[\s:.,!)])/g, '$1').trim();
// "none" and its usual wordings, alone or followed only by sentences that say all is well.
// Anything else ("None, but it crashes") is not a clear "none".
const NONE = String.raw`(?:none|nothing|n\/a|none found|nothing found|nothing to fix|nothing blocking|no (?:must[ -]fix |blocking )?(?:items|issues|problems)(?: found)?)`;
const WELL = String.raw`(?:(?:everything|all parts)(?: (?:the task|you) asked for| that was asked for)? (?:works?|is working)(?: (?:as (?:asked|expected|described)|correctly|fine))?|(?:all |the |all the )?tests (?:all )?pass)`;
const NOTHING_TO_FIX = new RegExp(`^${NONE}[.!]?(?:\\s+${WELL}(?:,? and ${WELL})*[.!]?)*$`, 'i');

function lastVerdict(text) {
  const last = plainLine(String(text || '').trim().split(/\r?\n/).pop());
  const m = /^VERDICT:\s*(READY|NEEDS WORK)\.?$/i.exec(last);
  return m ? (/^READY$/i.test(m[1]) ? 'ready' : 'needs') : null;
}
function verdict(text) {
  const v = lastVerdict(text);
  if (v !== 'ready') return v;
  let sections = 0, inside = false;
  const body = [];
  for (const raw of String(text).trim().split(/\r?\n/).slice(0, -1)) {
    const line = plainLine(raw);
    const head = /^(?:\d+[.)]\s*)?must[ -]fix\b\s*[:\u2013\u2014-]?\s*(.*)$/i.exec(line);
    if (head) { sections++; inside = true; body.push(head[1]); }
    else if (/^(?:\d+[.)]\s*)?small notes\b/i.test(line)) inside = false;
    else if (inside && !/^[-*_]{3,}$/.test(line)) body.push(line.replace(/^[-*\u2022]\s+/, '')); // "---" is only a divider
  }
  const said = body.map(plainLine).filter(Boolean).join(' ');
  return sections === 1 && NOTHING_TO_FIX.test(said) ? 'ready' : 'needs';
}
const UNCLEAR = 'the review does not clearly say that nothing must be fixed';
const testProblem = t => !t || t.ok ? [] : [t.notRun ? 'the tests could not run safely' : 'the tests fail'];
// Is a saved result really approved? Checked again from the review text itself, never from a saved "ready".
function approved(o) {
  const real = (o && o.reviews || []).filter(r => !r.failed);
  return !!(o && o.ready) && real.length > 0 && real.every(r => verdict(r.text) === 'ready') && (!o.tests || o.tests.ok);
}

// ---------- packages (npm) ----------
// "npm ci" installs exactly what the lock file says and changes no file of the project; the other one is for
// projects without a (matching) lock file.
const FLAGS = '--no-audit --no-fund --prefer-offline';
const CI = `npm ci ${FLAGS}`, INSTALL = `npm install --no-package-lock ${FLAGS}`;
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json'];
const packageJson = dir => { try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); return p && typeof p === 'object' ? p : null; } catch { return null; } };
const needs = pkg => ({ ...(pkg && pkg.devDependencies), ...(pkg && pkg.dependencies) });
/** The packages (and their exact versions) a commit asks for, as one text to compare. */
function packagesAt(dir, commit) {
  const r = gitTry(dir, ['show', `${commit}:package.json`]);
  let list = {}; try { list = r.code === 0 ? needs(JSON.parse(r.out)) : {}; } catch {}
  return JSON.stringify([Object.entries(list).sort(), LOCKS.map(f => gitTry(dir, ['rev-parse', '-q', '--verify', `${commit}:${f}`]).out)]);
}
/** Does this folder need packages that your project's own node_modules (found by Node in a parent folder) can't give?
 *  'changed': the team changed them. 'missing': your project does not have them installed. '': no. */
function newPackages(run) {
  const names = Object.keys(needs(packageJson(run.dir)));
  if (!names.length) return '';
  if (run.baseCommit && packagesAt(run.dir, 'HEAD') !== packagesAt(run.dir, run.baseCommit)) return 'changed';
  return names.some(name => {
    for (let d = run.dir; ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, 'node_modules', name))) return false;
      if (d === path.dirname(d)) return true;
    }
  }) ? 'missing' : '';
}

class Team extends EventEmitter {
  constructor({ store, boss, terminals, send }) {
    super();
    Object.assign(this, { store, boss, terminals, send });
    this.timers = new Map();
    this.queues = new Map();   // run id -> promise: merges into one team folder happen one at a time
    this.tests = new Map();    // run id -> running "npm test" process
    this.fixers = new Map();   // run id -> AI that is combining a merge clash
    this.cancelled = new Set(); // run ids whose test before merging was stopped
    // Work that was going on when Council closed is paused; "Resume team" continues it.
    for (const w of boss.list()) {
      const r = w.plan && w.plan.run;
      if (r && r.status === 'ready' && w.plan.output && !approved(w.plan.output)) { this.unapprove(w.plan); store.save(); }
      if (r && r.status === 'checking') { // closed while testing before a merge: only the throwaway folder is left
        g.removeWorktree(w.folder, this.checkDir(r), '', false);
        r.status = w.plan.output && w.plan.output.ready ? 'ready' : 'needswork'; store.save();
      }
      if (!r || !['running', 'reviewing', 'blocked'].includes(r.status)) continue;
      if (r.dir && fs.existsSync(path.join(r.dir, '.git'))) {
        const mh = gitTry(r.dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
        if (mh.code === 0) gitTry(r.dir, ['merge', '--abort']); // a merge cut off half-way: start it again cleanly
      }
      for (const p of w.plan.parts) {
        if (['working', 'starting'].includes(p.status)) Object.assign(p, { status: 'paused', keepWork: true });
        if (p.status === 'merging') Object.assign(p, { status: 'paused', remerge: true });
      }
      r.status = r.status === 'blocked' ? 'blocked' : 'paused';
    }
  }
  get settings() { return this.store.data.settings; }
  limit() { return Math.max(1, Math.min(6, parseInt(this.settings.teamMax, 10) || 3)); }
  save(w) { this.boss.emitWs(w); }
  note(w, text) { this.boss.say(w, 'system', text); }
  // false once the plan was cleared or replaced, or its project was removed
  here(w, plan) { return this.boss.ws(w.id) === w && w.plan === plan && !!plan.run; }
  owns(w, plan, p) { return this.here(w, plan) && plan.parts.includes(p); }
  // A result saved as ready whose review does not support it: "Needs work" (Merge anyway still works).
  unapprove(plan) {
    const o = plan.output;
    o.ready = false;
    o.problems = [...testProblem(o.tests), UNCLEAR];
    plan.run.status = 'needswork';
  }

  // ---------- start ----------
  start(wsId) {
    const w = this.boss.ws(wsId);
    const plan = w && w.plan;
    if (!plan) return { error: 'No plan to start.' };
    if (plan.run) return { error: 'This plan has already started.' };
    if (!w.folder) return { error: 'This project has no folder yet. Choose one on the left first.' };
    const st = g.status(w.folder);
    if (!st.repo || !st.hasCommit) return { error: 'The project folder must be a git repository with at least one commit. Press "Init git" on the left, then Approve again.', needGit: true };
    const id = Date.now().toString(36);
    const dir = path.join(w.folder, '.council', 'worktrees', `team-${id}`);
    const baseBranch = st.branch, baseCommit = git(w.folder, ['rev-parse', 'HEAD']);
    const branch = `council/team-${id}`;
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    this.exclude(w.folder);
    git(w.folder, ['worktree', 'add', '-b', branch, dir, baseCommit]);
    plan.status = 'approved'; plan.approvedAt = Date.now();
    plan.run = { id, branch, dir, baseBranch, baseCommit, status: 'running', startedAt: Date.now() };
    for (const p of plan.parts) Object.assign(p, { status: 'waiting', model: MODEL[p.agent], summary: '', tab: '' });
    this.note(w, `Team started on its own branch "${branch}". Up to ${this.limit()} agents work at once; each opens in its own tab. Your project stays as it is until you merge at the end.`);
    this.tick(w);
    return { ok: true };
  }
  exclude(project) {
    try {
      const file = path.resolve(project, git(project, ['rev-parse', '--git-common-dir']), 'info', 'exclude');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!/^\.council\/$/m.test(cur)) fs.appendFileSync(file, `${cur.endsWith('\n') || !cur ? '' : '\n'}.council/\n`);
    } catch {}
  }

  // ---------- scheduling ----------
  tick(w) {
    const plan = w.plan, run = plan && plan.run;
    if (!run || run.status !== 'running') { this.qwenCheck(); return; }
    const byId = id => plan.parts.find(x => x.id === id);
    const merged = id => { const x = byId(id); return !x || x.status === 'merged'; };
    // The part this one (directly or not) waits for that failed or stopped, if any: then it can never start.
    const stuckOn = (x, seen = new Set()) => {
      for (const id of x.after || []) {
        const d = byId(id);
        if (!d || seen.has(id)) continue;
        seen.add(id);
        if (DEAD.includes(d.status)) return d;
        if (d.status === 'waiting') { const r = stuckOn(d, seen); if (r) return r; }
      }
      return null;
    };
    let working = plan.parts.filter(p => ACTIVE.includes(p.status)).length;
    for (const p of plan.parts) {
      if (working >= this.limit()) break;
      if (p.status !== 'waiting') continue;
      if ((p.after || []).every(merged)) { working++; this.startPart(w, p).catch(e => this.partFailed(w, plan, p, e)); }
    }
    if (plan.parts.every(p => p.status === 'merged')) {
      this.finish(w).catch(e => { if (w.plan === plan) { run.status = 'failed'; this.note(w, `Final review failed: ${e.message}`); this.save(w); } });
    } else if (!plan.parts.some(p => ACTIVE.includes(p.status) || (p.status === 'waiting' && !stuckOn(p)))) {
      run.status = 'blocked';
      const bad = plan.parts.filter(p => DEAD.includes(p.status)).map(p => `"${p.title}" (${p.status})`);
      const waiting = plan.parts.filter(p => p.status === 'waiting').map(p => `"${p.title}"`);
      this.note(w, `The team is stuck: ${bad.join(', ') || 'a part'} did not finish${waiting.length ? `, and ${waiting.join(', ')} ${waiting.length > 1 ? 'wait' : 'waits'} for it` : ''}. Press "Redo" on it (you can pick another agent), or "Stop team".`);
    }
    this.qwenCheck();
    this.save(w);
  }
  // Qwen is shared by every project: stop it only when no project has a Qwen part starting or working.
  qwenCheck() {
    const busy = this.boss.list().some(x => x.plan && x.plan.run && x.plan.parts.some(p => p.agent === 'local' && ['starting', 'working'].includes(p.status)));
    if (!busy) agentsMod.stopQwen();
  }

  // GPT out of quota? Returns when it comes back (ms), or 0 when GPT can work now.
  gptBlockedUntil() {
    if (!this.boss.gptAvailable()) return this.boss.gptUntil;
    try {
      const L = usageToday().gptLimits;
      const lim = { fiveHour: L && L.fiveHour, weekly: L && L.weekly };
      for (const k of Object.keys(lim)) { const x = lim[k]; if (x && x.usedPercent >= GPT_RESERVE[k] && x.resetsAt > Date.now()) return x.resetsAt; }
    } catch {}
    return 0;
  }
  // Give a part to another agent (GPT ran out of quota): the chat says who took over and why.
  // The work done so far stays in the part's folder, and the new agent is told to continue it.
  reassign(w, p, why) {
    const from = MODEL[p.agent], to = fallbackFor(p, this.settings);
    Object.assign(p, { agent: to, model: MODEL[to], redoNote: why, keepWork: true });
    this.note(w, `${why} ${MODEL[to]} builds "${p.title}" instead of ${from}, continuing from the work already done.`);
  }

  async startPart(w, p) {
    const plan = w.plan, run = plan.run;
    if (p.agent === 'gpt') {
      const until = this.gptBlockedUntil();
      if (until) this.reassign(w, p, `GPT is near or over its quota until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, so Council saves the rest for reviews.`);
    }
    p.status = 'starting'; p.startedAt = Date.now(); p.error = ''; this.save(w);
    const dir = path.join(w.folder, '.council', 'worktrees', `team-${run.id}-${p.id}`);
    const branch = `council/team-${run.id}-${p.id}`;
    // Keep the folder when another agent takes over or the team resumes: half-done work is not thrown away.
    // (Its own .git must be there: in a half-removed folder git would act on your own project.)
    const keep = p.keepWork && fs.existsSync(path.join(dir, '.git'));
    let handoff = '';
    if (keep) {
      const changed = [['diff', '--name-only', '-z', 'HEAD'], ['ls-files', '--others', '--exclude-standard', '-z']]
        .flatMap(a => zlist(gitTry(dir, [...GITX, ...a]).out)).filter(f => !f.startsWith('.council'));
      if (changed.length) handoff = `\nWork already done in this folder by an earlier agent (changed files: ${changed.slice(0, 30).join(', ')}). Check it, keep what is good, and finish the job. Do not start over.\n`;
    } else {
      if (fs.existsSync(dir)) { try { git(w.folder, ['worktree', 'remove', '--force', dir]); } catch {} }
      gitTry(w.folder, ['worktree', 'prune']);
      gitTry(w.folder, ['branch', '-D', branch]);
      git(w.folder, ['worktree', 'add', '-b', branch, dir, run.branch]); // starts from everything merged so far
    }
    p.keepWork = false;
    fs.mkdirSync(path.join(dir, '.council'), { recursive: true });
    if (fs.existsSync(this.earlierFile(run, p))) {
      fs.copyFileSync(this.earlierFile(run, p), path.join(dir, '.council', 'earlier-work.diff'));
      handoff += '\nAn earlier agent finished this part, but its work could not be combined with the other parts. Its whole change is in .council/earlier-work.diff. Read it and reuse what is good, fitted to the code that is in this folder now.\n';
    }
    fs.writeFileSync(path.join(dir, '.council', 'brief.md'), brief(w, plan, p) + handoff);
    try { fs.unlinkSync(path.join(dir, '.council', 'done.md')); } catch {}
    Object.assign(p, { dir, branch });
    if (p.agent === 'local') {
      this.note(w, 'Starting Qwen on your graphics card…');
      const q = await agentsMod.startQwen(this.settings);
      // The team may have been stopped, cleared or replaced while Qwen was loading: start nothing then.
      if (!this.owns(w, plan, p) || run.status !== 'running' || p.status !== 'starting') {
        if (p.status === 'starting') Object.assign(p, { status: 'paused', keepWork: true });
        this.qwenCheck(); return;
      }
      if (!q.ok) throw new Error(q.error);
    }
    const spec = teamAgentSpec(p.agent, this.settings, START_PROMPT, { hard: p.difficulty === 'hard', label: w.id });
    if (spec.error) throw new Error(spec.error);
    if (spec.note) this.note(w, spec.note);
    const tab = `team-${w.id}-${p.id}-${(p.tries = (p.tries || 0) + 1)}`;
    const title = `${MODEL[p.agent].split(' (')[0].replace('Claude ', '')} · ${p.title}`.slice(0, 44);
    const r = this.terminals.create({ id: tab, kind: KIND[p.agent], cwd: dir, cols: 120, rows: 34, spec,
      env: { ...agentsMod.cacheEnv(), ...(spec.env || {}), COUNCIL_WORKTREE: dir, npm_config_cache: path.join(dir, '.council', 'npm-cache'), npm_config_update_notifier: 'false' },
      meta: { ws: w.id, part: p.id, title, model: CLAUDE_MODEL[p.agent] || '' } }, this.settings);
    if (!r.ok) throw new Error(r.error);
    const rec = this.terminals.get(tab);
    if (rec) rec.onExit = code => this.agentExited(w, plan, p, tab, code);
    Object.assign(p, { tab, status: 'working' });
    this.send('team:tab', { id: tab, ws: w.id, part: p.id, kind: KIND[p.agent], title, model: CLAUDE_MODEL[p.agent] || '' });
    this.watch(w, plan, p);
    this.save(w);
  }

  watch(w, plan, p) {
    clearInterval(this.timers.get(p.tab));
    const file = path.join(p.dir, '.council', 'done.md');
    const tab = p.tab;
    const act = { since: Date.now(), changed: Date.now(), scanned: 0, newest: 0, nudgedAt: 0 };
    this.timers.set(tab, setInterval(() => {
      if (p.status !== 'working' || p.tab !== tab || !this.owns(w, plan, p)) return clearInterval(this.timers.get(tab));
      this.stuckCheck(w, plan, p, tab, act);
      if (p.status !== 'working') return;
      if (p.agent === 'gpt') { // GPT stops with "usage limit" and then just sits there: hand the part to Claude
        const tail = this.terminals.backlog(tab).slice(-4000).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
        if (OUT_OF_QUOTA.test(tail)) {
          clearInterval(this.timers.get(tab));
          const at = this.boss.gptFailed(new Error(tail.slice(tail.search(OUT_OF_QUOTA))));
          p.status = 'waiting';
          try { this.terminals.kill(tab); } catch {}
          this.reassign(w, p, `GPT ran out of quota${at ? ` (until ${at})` : ''} while working.`);
          return this.tick(w);
        }
      }
      // Only a finished done.md counts (first line DONE or FAILED); wait a moment so it is fully written.
      const d = doneState(file);
      if (d.state === 'done' || d.state === 'failed') { clearInterval(this.timers.get(tab)); setTimeout(() => this.partDone(w, plan, p), 1500); }
    }, 2500));
  }

  // Is the agent stuck? First time: remind it (Esc first if it hangs on a step). Second time: stop the part.
  stuckCheck(w, plan, p, tab, act) {
    const rec = this.terminals.get(tab);
    if (!rec || ['done', 'failed'].includes(doneState(path.join(p.dir, '.council', 'done.md')).state)) return; // finished: watch() takes it
    const now = Date.now();
    if (now - act.scanned >= SCAN_MS) {
      act.scanned = now;
      const n = newestChange(p.dir);
      if (n > act.newest) { if (act.newest) act.changed = now; act.newest = n; }
    }
    if (act.nudging) return; // a reminder is being typed right now
    const screen = screenState(rec);
    if (screen === 'asking') { act.changed = now; return; } // waiting for you, not stuck
    if (screen === 'unknown') return; // the newest output is still being drawn: look again in a moment
    const from = Math.max(act.since, act.nudgedAt);
    const quiet = now - Math.max(rec.lastOut || 0, from);
    const still = now - Math.max(act.changed, from);
    const idle = quiet >= IDLE_MS, hung = still >= HUNG_MS;
    if (!idle && !hung) return;
    const why = idle ? `went quiet for ${Math.round(quiet / 60000)} min` : `changed no file for ${Math.round(still / 60000)} min`;
    if (!act.nudgedAt) { this.nudge(w, plan, p, tab, act, why, hung && !idle).catch(() => {}); return; }
    clearInterval(this.timers.get(tab));
    Object.assign(p, { status: 'stopped', keepWork: true, error: `stuck: ${why} after a reminder` });
    try { this.terminals.kill(tab); } catch {}
    this.note(w, `${MODEL[p.agent]} is stuck on "${p.title}" (${why}, even after a reminder), so Council stopped it. Its files are kept. Press "Redo" to let the same agent (or one you pick on the plan card) continue from them.`);
    this.tick(w);
  }

  // Type the reminder. Before every keystroke the screen is checked again: an approval question may
  // have appeared meanwhile, and Council never types into one. Then the reminder does not count, so
  // the agent gets a real one later instead of being stopped without it.
  async nudge(w, plan, p, tab, act, why, interrupt) {
    const rec = this.terminals.get(tab);
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const free = async () => {
      for (let i = 0; i < DRAW_MS / 100 + 20; i++) { // longer than DRAW_MS, so "unknown" always settles
        if (p.tab !== tab || p.status !== 'working' || !this.owns(w, plan, p) || this.terminals.get(tab) !== rec) return false;
        const s = screenState(rec);
        if (s !== 'unknown') return s === 'clear';
        await wait(100);
      }
      return false;
    };
    act.nudging = true;
    try {
      if (interrupt) { this.terminals.write(tab, '\x1b'); await wait(1500); } // interrupt the step it hangs on
      if (!await free()) return;
      this.terminals.write(tab, NUDGE);
      await wait(400);
      if (!await free()) return;
      this.terminals.write(tab, '\r');
      act.nudgedAt = Date.now();
      this.note(w, `${MODEL[p.agent]} ${why} on "${p.title}" without finishing. Council reminded it to finish (or report FAILED).`);
    } finally { act.nudging = false; }
  }

  agentExited(w, plan, p, tab, code) {
    if (p.tab !== tab || p.status !== 'working' || !this.owns(w, plan, p)) return;
    clearInterval(this.timers.get(tab));
    const d = doneState(path.join(p.dir, '.council', 'done.md'));
    if (d.state === 'done' || d.state === 'failed') return this.partDone(w, plan, p);
    p.status = 'stopped'; p.keepWork = true;
    this.note(w, d.state === 'unfinished'
      ? `${MODEL[p.agent]} stopped on "${p.title}" and its done.md does not start with DONE or FAILED. Use "Redo" to run it again (its files are kept), or give it to another agent.`
      : `${MODEL[p.agent]} stopped before finishing "${p.title}" (exit code ${code}). Use "Redo" to start it again, or give it to another agent.`);
    this.tick(w);
  }

  partFailed(w, plan, p, e) {
    if (!this.owns(w, plan, p)) return;
    p.status = 'failed'; p.keepWork = true; p.error = String(e.message || e); // half-done work from before may be in its folder
    this.note(w, `"${p.title}" could not run: ${p.error}`);
    this.tick(w);
  }

  async partDone(w, plan, p) {
    if (p.status !== 'working' || !this.owns(w, plan, p)) return;
    const d = doneState(path.join(p.dir, '.council', 'done.md'));
    if (d.state !== 'done' && d.state !== 'failed') return this.watch(w, plan, p); // changed again: keep waiting
    p.status = 'merging'; this.save(w);
    p.summary = d.text.slice(0, 1500); p.finishedAt = Date.now();
    clearInterval(this.timers.get(p.tab));
    try { this.terminals.kill(p.tab); } catch {}
    if (d.state === 'failed') {
      p.status = 'failed'; p.keepWork = true;
      this.note(w, `${MODEL[p.agent]} could not finish "${p.title}": ${d.text.split('\n')[0]}. Its files are kept: "Redo" continues from them, with the same agent or another one.`);
      return this.tick(w);
    }
    try {
      const moved = outOfCouncil(p);
      if (moved.length) this.note(w, `${MODEL[p.agent]} had put ${moved.join(', ')} into Council's private folder by mistake. Council moved ${moved.length > 1 ? 'them' : 'it'} to the right place.`);
      g.commitAll(p.dir, `Team part ${p.id}: ${p.title} (${MODEL[p.agent]})`);
      await this.serial(plan.run.id, () => this.mergePart(w, plan, p));
      if (!this.owns(w, plan, p)) return;
      p.status = 'merged'; p.remerge = false;
      try { fs.rmSync(this.earlierFile(plan.run, p), { force: true }); } catch {}
      g.removeWorktree(w.folder, p.dir, p.branch, false);
      this.note(w, `${MODEL[p.agent]} finished "${p.title}". Merged into the team branch.`);
    } catch (e) {
      if (!this.owns(w, plan, p)) return;
      p.status = 'failed'; p.error = e.message; this.note(w, `Could not merge "${p.title}": ${e.message}`);
    }
    this.tick(w);
  }
  // A finished part that could not be merged: its whole change is kept here for the next agent.
  earlierFile(run, p) { return path.join(run.dir, '.council', `earlier-${p.id}.diff`); }
  keepEarlier(run, p) {
    g.commitAll(p.dir, `Team part ${p.id}: ${p.title} (not merged)`);
    const r = spawnSync('git', ['diff', '--binary', `${run.branch}...${p.branch}`], { cwd: p.dir, ...OPTS, encoding: 'buffer' }); // bytes: not every file is UTF-8
    if (r.status !== 0) throw new Error(String(r.stderr || 'git diff failed').slice(0, 300));
    if (!r.stdout.length) return;
    fs.mkdirSync(path.join(run.dir, '.council'), { recursive: true });
    fs.writeFileSync(this.earlierFile(run, p), r.stdout);
  }
  // Run merges into one team folder one after another, never two at once.
  serial(key, fn) {
    const next = (this.queues.get(key) || Promise.resolve()).then(fn);
    this.queues.set(key, next.catch(() => {}));
    return next;
  }

  async mergePart(w, plan, p) {
    const run = plan.run;
    const gone = () => { if (!this.owns(w, plan, p)) throw new Error('the project was removed or its plan cleared'); };
    gone(); // it may have waited for another part's merge
    const r = gitTry(run.dir, ['merge', '--no-ff', '--no-edit', '-m', `Merge team part ${p.id}: ${p.title}`, p.branch]);
    if (r.code === 0) return;
    const files = zlist(gitTry(run.dir, [...GITX, 'diff', '--name-only', '-z', '--diff-filter=U']).out);
    if (!files.length) { gitTry(run.dir, ['merge', '--abort']); throw new Error((r.err || r.out).slice(0, 300)); }
    const fixer = p.agent === 'local' ? 'sonnet' : p.agent;
    this.note(w, `"${p.title}" clashes with earlier parts in ${files.join(', ')}. ${MODEL[fixer]} is combining both versions…`);
    try {
      await agentsMod.runAgent({ who: fixer === 'gpt' && !this.boss.gptAvailable() ? 'sonnet' : fixer, mode: 'build', cwd: run.dir, settings: this.settings, opts: { label: w.id },
        onSpawn: child => this.fixers.set(run.id, child),
        prompt: `This folder is a git merge in progress. These files have clash markers (<<<<<<< ======= >>>>>>>): ${files.join(', ')}.\nKeep the work of BOTH sides: part "${p.title}" and the parts merged before it. Remove every clash marker, keep the code working, and run the tests if there are any. Do not run git commands.` });
      gone();
      if (g.markersLeft(run.dir, files).length) throw new Error(`clash markers are still in ${files.join(', ')}`);
      git(run.dir, ['add', '-A']);
      git(run.dir, ['commit', '--no-edit', '-m', `Merge team part ${p.id}: ${p.title} (clash fixed)`]);
    } catch (e) { // never leave a half-finished merge behind: the team folder goes back to a clean state
      // (only if it is still a worktree: in a half-removed folder git would act on your own project)
      if (fs.existsSync(path.join(run.dir, '.git'))) gitTry(run.dir, ['merge', '--abort']);
      throw e;
    } finally { this.fixers.delete(run.id); }
  }
  stopFixer(run) { const c = this.fixers.get(run.id); if (c) killTree(c); }

  // npm test without freezing Council: runs in the background, inside the sandbox (see projectTestSpec),
  // stopped by "Stop team" or after 5 minutes. No "npm test" in the project: undefined.
  // The folder can use the packages of your project; if the team needs others, they are installed first.
  // go(): false once it was stopped.
  async runTests(run, label, go = () => true) {
    const pkg = packageJson(run.dir);
    if (!pkg || !pkg.scripts || !pkg.scripts.test) return undefined;
    let failed = '';
    const why = newPackages(run);
    if (why) {
      const lock = LOCKS.some(f => fs.existsSync(path.join(run.dir, f)));
      let i = await this.npm(run, label, lock ? CI : INSTALL);
      if (lock && !i.ok && go() && /EUSAGE|can only install packages when/i.test(i.tail)) i = await this.npm(run, label, INSTALL); // the lock file does not match
      if (i.notRun) return i;
      if (!go()) return { ok: false, tail: 'Stopped.' };
      if (!i.ok) failed = `Council could not install the project's packages first:\n${i.tail.slice(-1200)}\n\n`;
      if (failed && why === 'changed') return { ok: false, tail: failed.trim() }; // tests with the old packages would prove nothing
    }
    const t = await this.npm(run, label, 'npm test');
    return t.ok || !failed ? t : { ...t, tail: failed + t.tail };
  }
  npm(run, label, command) {
    const spec = agentsMod.projectTestSpec(run.dir, this.settings, label, command);
    if (spec.error) return Promise.resolve({ ok: false, notRun: true, tail: spec.error });
    return new Promise(resolve => {
      let out = '', done = false, timedOut = false;
      const keep = s => { out = (out + s).slice(-20000); };
      let child;
      try { child = spawn(spec.cmd, spec.args, spec.opts); }
      catch (e) { return resolve({ ok: false, tail: String(e.message || e) }); }
      this.tests.set(run.id, child);
      const end = r => { if (done) return; done = true; clearTimeout(timer); if (this.tests.get(run.id) === child) this.tests.delete(run.id); if (!this.closing) resolve(r); }; // after Stop and Resume a newer test run may be listed
      const timer = setTimeout(() => { timedOut = true; killTree(child); }, TEST_TIMEOUT);
      child.stdout.on('data', d => keep(d.toString()));
      child.stderr.on('data', d => keep(d.toString()));
      child.on('error', e => end({ ok: false, tail: String(e.message || e) }));
      child.on('close', code => end({ ok: code === 0 && !timedOut, tail: (timedOut ? `"${command.split(' -')[0]}" took longer than 5 minutes and was stopped.\n` : '') + out.split('\n').slice(-25).join('\n') }));
    });
  }

  // ---------- the end: tests + review ----------
  async finish(w) {
    const plan = w.plan, run = plan.run;
    if (run.status !== 'running') return;
    run.status = 'reviewing'; this.save(w);
    // Each review gets its own number. After Stop and Resume a new review starts; a late answer
    // from the old one must not overwrite it, so only the newest attempt may save a result.
    const me = run.review = ++reviewSeq;
    const live = () => w.plan === plan && run.status === 'reviewing' && run.review === me; // not stopped, cleared, replaced or restarted
    try { await this.review(w, plan, run, live); }
    catch (e) { if (live()) throw e; } // an old, abandoned review failing late changes nothing
  }
  async review(w, plan, run, live) {
    this.note(w, 'All parts are merged. Running the tests and reviewing the whole result…');
    const out = { parts: plan.parts.map(p => ({ title: p.title, agent: p.agent, model: MODEL[p.agent], summary: p.summary })) };
    out.files = gitTry(run.dir, [...GITX, 'diff', '--stat', `${run.baseCommit}..HEAD`]).out;
    out.tests = await this.runTests(run, w.id, live);
    if (!live()) return;
    const { diff, left } = this.reviewDiff(run);
    out.diffCut = left;
    const ask = `Your team finished "${plan.summary}" in project "${w.name}". Review the combined change below${out.tests ? ` (tests ${out.tests.notRun ? 'were NOT RUN' : out.tests.ok ? 'pass' : 'FAIL'})` : ''}.
You are in the team's folder and may open files to check them, but keep it short.
Write for the user in short, plain, simple English:
1. What was built and how to use it (2-5 lines).
2. Must fix: problems that block using it, and which part/agent they belong to. Only these count:
   wrong results or a crash in normal use, something the task asked for that is missing or broken,
   tests that fail (or no tests for the main behaviour the task asked to be tested), a security or data-loss risk.
   If there are none, write only the word "none" here and put every other remark under "Small notes".
3. Small notes: anything else worth improving later (style, rounding, rare edge cases, polish). Keep it short.
End with exactly one line: "VERDICT: READY" when "Must fix" is none, otherwise "VERDICT: NEEDS WORK". Write nothing after it.

Parts (judge "Must fix" against what each part was asked to do):
${plan.parts.map(p => `- ${p.title} by ${MODEL[p.agent]}: ${String(p.goal || '').slice(0, 400)}${(p.userNotes || []).length ? `\n  LATER the user changed this part. This wins over the task above: ${p.userNotes.join(' / ').slice(-1500)}` : ''}`).join('\n')}
${out.tests ? `\nTest output (end):\n${out.tests.tail}\n` : ''}
Diff${left.length ? ` (CUT SHORT: these changed files are not shown below; open them if they matter: ${left.join(', ')})` : ''}:
${diff}`;
    // One reviewer, not two: GPT (strong model) when it has quota and did not build most of
    // the work; otherwise the Boss (Opus). If the first choice fails, the other one tries.
    const gptBuilt = plan.parts.filter(p => p.agent === 'gpt').length * 2 > plan.parts.length;
    const order = this.boss.gptAvailable() && !this.gptBlockedUntil() && !gptBuilt ? ['gpt', 'opus'] : ['opus'];
    out.reviews = [];
    for (const who of order) {
      const by = who === 'gpt' ? 'GPT' : 'Boss (Claude Opus)';
      try {
        const text = who === 'gpt'
          ? await this.boss.call(w, 'gpt', ask, false, { cwd: run.dir, ...gptModelFor('review', this.settings) })
          : await this.boss.call(w, 'opus', ask, false, { cwd: run.dir, tools: ['Read', 'Glob', 'Grep'], maxTurns: 10 });
        out.reviews.push({ by, text: text.trim(), verdict: verdict(text) });
        break;
      } catch (e) {
        if (who === 'gpt') this.boss.gptFailed(e);
        const why = String(e.message || e).split('\n').map(x => x.trim()).filter(Boolean).pop() || (who === 'gpt' && !this.boss.gptAvailable() ? 'GPT is out of quota right now.' : 'no answer');
        out.reviews.push({ by, text: `Could not review: ${why.slice(0, 200)}`, failed: true });
      }
      if (!live()) return;
    }
    if (!live()) return;
    // Ready only if every review that ran clearly says so (see verdict) and the tests pass.
    const real = out.reviews.filter(r => !r.failed);
    out.ready = real.length > 0 && real.every(r => r.verdict === 'ready') && (!out.tests || out.tests.ok);
    out.problems = [
      ...testProblem(out.tests),
      ...(!real.length ? ['nobody could review it'] : real.some(r => lastVerdict(r.text) === 'needs') ? ['the review found problems'] : real.some(r => r.verdict !== 'ready') ? [UNCLEAR] : []),
    ];
    out.head = gitTry(run.dir, ['rev-parse', 'HEAD']).out;
    plan.output = out; run.status = out.ready ? 'ready' : 'needswork'; run.finishedAt = Date.now();
    this.note(w, out.ready
      ? `The team is done${out.tests ? '; tests pass' : ''}. Open the Output tab to see the result, then merge it into "${run.baseBranch}".`
      : `The team finished, but it needs work: ${out.problems.join(' and ')}. Open the Output tab to see why. You can Redo a part, or merge anyway.`);
    this.send('team:output', { ws: w.id });
    this.save(w);
  }

  // The diff for the reviewer, file by file, up to DIFF_MAX characters. Lock files are skipped
  // (long and not worth reading); files that do not fit are listed by name, never dropped silently.
  reviewDiff(run) {
    const range = `${run.baseCommit}..HEAD`;
    const files = zlist(gitTry(run.dir, [...GITX, 'diff', '--name-only', '-z', range]).out);
    let diff = '';
    const left = [];
    for (const f of files) {
      if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(f)) { diff += `(lock file ${f} changed; not shown)\n`; continue; }
      const d = gitTry(run.dir, [...GITX, 'diff', range, '--', f]);
      if (d.code !== 0 || !d.out) { left.push(`${f} (its change could not be shown)`); continue; }
      if (diff.length + d.out.length > DIFF_MAX) left.push(f); else diff += d.out + '\n';
    }
    return { diff, left };
  }

  // Your project got new commits after the team started. Merging could then give a mix nobody ever
  // tested. So Council makes that mix in a throwaway folder and tests it there: your project and the
  // team's folder stay as they are. Returns { sha, tests } (tests: undefined without "npm test") or { stopped }.
  checkDir(run) { return `${run.dir}-check`; }
  async combine(w, plan, base, head) {
    const run = plan.run, dir = this.checkDir(run);
    const n = gitTry(w.folder, ['rev-list', '--count', `${run.branch}..${base}`]).out;
    run.status = 'checking';
    this.note(w, `"${run.baseBranch}" has ${n} new commit${n === '1' ? '' : 's'} since the team started. Council tests both together before merging…`);
    try {
      g.removeWorktree(w.folder, dir, '', false); // left over from a crash
      git(w.folder, ['worktree', 'add', '--detach', dir, head]);
      git(dir, ['merge', '--no-ff', '-m', `Bring in the newest "${run.baseBranch}"`, base]);
      const sha = git(dir, ['rev-parse', 'HEAD']);
      const tests = await this.runTests({ id: run.id, dir, baseCommit: run.baseCommit }, w.id, () => !this.cancelled.has(run.id) && this.here(w, plan));
      return this.cancelled.delete(run.id) || !this.here(w, plan) ? { stopped: true } : { sha, tests };
    } finally {
      run.status = plan.output.ready ? 'ready' : 'needswork';
      g.removeWorktree(w.folder, dir, '', false);
    }
  }
  // The mix fails its tests: the team continues from it, so that Redo can fix it. (Not possible if
  // someone changed the same files in the team's folder; then Redo works without your newest changes.)
  adopt(plan, base, sha) {
    const run = plan.run, o = plan.output;
    if (gitTry(run.dir, ['merge', '--ff-only', sha]).code !== 0) return;
    o.head = sha;
    run.baseCommit = base; // from here on "the team's change" is measured from your newest commit
    o.files = gitTry(run.dir, [...GITX, 'diff', '--stat', `${base}..${sha}`]).out;
  }

  // force: merge even though the tests fail or the review found problems (the user confirmed it).
  // One at a time per team: a second click waits, then finds the work already merged.
  async mergeToBase(wsId, force) {
    const w = this.boss.ws(wsId), run = w && w.plan && w.plan.run;
    if (!run) return { error: 'Nothing finished to merge.' };
    if (run.status === 'checking') return { error: 'Council is already testing this before merging.' };
    return this.serial(run.id, () => this.mergeNow(wsId, force));
  }
  async mergeNow(wsId, force) {
    const w = this.boss.ws(wsId), plan = w && w.plan, run = plan && plan.run;
    if (!run || !['ready', 'needswork'].includes(run.status)) return { error: 'Nothing finished to merge.' };
    if (!plan.parts.every(p => p.status === 'merged')) return { error: 'Some parts are not finished yet.' };
    const o = plan.output;
    if (!o) return { error: 'The final review has not run yet.' };
    const head = gitTry(run.dir, ['rev-parse', 'HEAD']).out;
    if (o.head && o.head !== head) return { error: 'The team changed after its review. Wait for the new review.' };
    if (o.ready && !approved(o)) { this.unapprove(plan); this.save(w); }
    if (!o.ready && !force) return { error: `This result needs work: ${(o.problems || ['it was not approved']).join(' and ')}.`, needForce: true, problems: o.problems || [] };
    const wt = { branch: run.branch, baseBranch: run.baseBranch, baseCommit: run.baseCommit };
    let before = '', tested = null, untested = null;
    try {
      g.checkMerge(w.folder, wt);
      const base = git(w.folder, ['rev-parse', '--verify', `refs/heads/${run.baseBranch}`]);
      const has = gitTry(w.folder, ['merge-base', '--is-ancestor', base, head]).code === 0;
      let exact = has ? head : ''; // the commit that was tested with everything in your project
      // You were told about exactly this mix and want it anyway: then you get that one, nothing newer.
      const u = o.unchecked, accepted = force && u && u.base === base && u.head === head && gitTry(w.folder, ['cat-file', '-e', `${u.sha}^{commit}`]).code === 0;
      if (!has && accepted) { exact = u.sha; if (u.notRun) untested = u; }
      if (!exact) {
        const c = await this.combine(w, plan, base, head);
        if (c.stopped) {
          if (this.here(w, plan)) this.note(w, 'The test before merging was stopped. Nothing was merged.');
          return { error: 'The test was stopped. Nothing was merged.' };
        }
        if (!c.tests || c.tests.notRun) {
          o.unchecked = { base, head, sha: c.sha, notRun: true, tests: c.tests };
          const why = c.tests ? testProblem(c.tests)[0] : 'this project has no "npm test"';
          return { error: `"${run.baseBranch}" changed after the team started, and ${why}, so Council could not check that both work together.`, needForce: true };
        }
        const problems = (o.problems || []).filter(x => !/^the tests (fail|could not run)/.test(x)); // this test run is the newest word
        if (!c.tests.ok) {
          Object.assign(o, { tests: c.tests, problems });
          const why = `the tests fail together with your newest changes in "${run.baseBranch}"`;
          this.adopt(plan, base, c.sha);
          o.unchecked = { base, head, sha: c.sha };
          o.ready = false; run.status = 'needswork';
          o.problems.push(why);
          this.note(w, `Not merged: ${why}. Your project is unchanged. The Output tab shows the test output. "Redo" on a part lets an agent fix it: it gets that output.`);
          if (this.store.flush) this.store.flush(); // git and the saved data must agree, even after a crash
          return { error: `${why}. Your project is unchanged. See the Output tab.`, needForce: !!force }; // you chose "anyway" before this was known: ask again
        }
        exact = c.sha; tested = { tests: c.tests, problems };
      }
      before = packagesAt(w.folder, base);
      // Your project gets precisely these files, or nothing if it changed meanwhile.
      g.merge(w.folder, { ...wt, branch: exact }, `Merge team: ${plan.summary}`, base);
    } catch (e) { return { error: e.message }; }
    finally { if (this.here(w, plan)) this.save(w); }
    // Only now is it true for your project:
    if (tested) {
      Object.assign(o, tested);
      if (!o.ready && !o.problems.length && approved({ ...o, ready: true })) o.ready = true; // only the tests were wrong, and your newer project fixed that
    }
    if (untested && untested.tests) o.tests = untested.tests;
    run.status = 'merged'; plan.status = 'done'; run.mergedAt = Date.now();
    o.mergedAnyway = !o.ready ? 'although it needed work' : untested ? 'not tested together with your newest changes' : '';
    g.removeWorktree(w.folder, run.dir, run.branch, true);
    for (const p of plan.parts) if (p.branch) gitTry(w.folder, ['branch', '-D', p.branch]);
    const pk = packagesAt(w.folder, `refs/heads/${run.baseBranch}`) === before ? '' : ' The packages of your project changed: run "npm install" in it before you use it.';
    this.note(w, `Merged into "${run.baseBranch}"${o.mergedAnyway ? ` (you chose this: ${o.mergedAnyway})` : ''}. Done.${pk}`);
    return { ok: true };
  }

  // ---------- user controls ----------
  redo(wsId, partId, agent, note) {
    const w = this.boss.ws(wsId), plan = w && w.plan, p = plan && plan.parts.find(x => x.id === partId);
    if (!p || !plan.run) return { error: 'Start the team first.' };
    const run = plan.run;
    if (run.status === 'reviewing') return { error: 'Wait until the final review is finished.' };
    if (run.status === 'checking') return { error: 'Wait until the test before merging is finished.' };
    if (run.status === 'merged') return { error: 'This team is already merged. Ask the Boss for a new plan instead.' };
    if (p.status === 'merging') return { error: 'This part is being merged right now. Try again in a moment.' };
    // A stopped, paused or failed part keeps its files (Council told the user so): the next agent continues
    // from them. If its work was finished but not merged, the new agent gets that change to reuse.
    // A working part (the user confirmed dropping it) or a merged one starts fresh.
    const own = !!p.dir && fs.existsSync(path.join(p.dir, '.git'));
    const idle = ['stopped', 'paused', 'failed'].includes(p.status);
    const keep = idle && own && !!p.keepWork;
    if (idle && own && !keep) {
      try { this.keepEarlier(run, p); }
      catch (e) { return { error: `Could not save this part's earlier work, so nothing was changed: ${e.message}` }; }
    }
    if (ACTIVE.includes(p.status)) { clearInterval(this.timers.get(p.tab)); try { this.terminals.kill(p.tab); } catch {} }
    if (p.dir && p.status !== 'merged' && !keep) g.removeWorktree(w.folder, p.dir, p.branch, true);
    const before = p.agent;
    if (agent && MODEL[agent]) p.agent = agent;
    // The next agent learns why it is needed: your note, what the last agent reported, and failing tests.
    const o = plan.output;
    if (note) p.userNotes = [...(p.userNotes || []), String(note)]; // the reviewer and later agents must know them too
    p.redoNote = [...(!note || p.status === 'failed' ? [p.summary, p.error] : []),
      o && o.tests && !o.tests.ok && !o.tests.notRun ? `The tests of the whole project failed. End of their output:\n${o.tests.tail.slice(-3000)}` : ''].filter(Boolean).join('\n\n');
    Object.assign(p, { status: 'waiting', model: MODEL[p.agent], summary: '', error: '', keepWork: keep, remerge: false });
    if (plan.output) { plan.output = null; this.send('team:output', { ws: w.id }); } // the old review no longer fits
    if (['paused', 'stopped'].includes(run.status)) { // the rest of a paused team continues too
      for (const x of plan.parts) if (x !== p && ['paused', 'stopped'].includes(x.status)) Object.assign(x, { status: 'waiting', keepWork: true });
    }
    run.status = 'running';
    this.note(w, `Redoing "${p.title}" with ${MODEL[p.agent]}${before !== p.agent ? ` (was ${MODEL[before]})` : ''}.`);
    this.tick(w);
    return { ok: true };
  }
  resume(wsId) {
    const w = this.boss.ws(wsId), plan = w && w.plan, run = plan && plan.run;
    if (!run) return { error: 'No team to resume.' };
    if (!['paused', 'stopped', 'blocked'].includes(run.status)) return { error: 'This team is not paused.' };
    run.status = 'running';
    for (const p of plan.parts) {
      if (p.remerge) { p.status = 'working'; this.partDone(w, plan, p); continue; } // was being merged: merge again
      if (['paused', 'stopped'].includes(p.status)) {
        Object.assign(p, { status: 'waiting', keepWork: true, redoNote: 'The team was paused while this part was being built. Some files may already be done: check them, then finish the job.' });
      }
    }
    this.tick(w);
    return { ok: true };
  }
  stop(wsId) {
    const w = this.boss.ws(wsId), plan = w && w.plan, run = plan && plan.run;
    if (!run) return { error: 'No team running.' };
    if (run.status === 'checking') { // mergeNow() notices and says so; nothing was changed
      this.cancelled.add(run.id);
      const t = this.tests.get(run.id); if (t) killTree(t);
      return { ok: true };
    }
    for (const p of plan.parts) if (['working', 'starting'].includes(p.status)) {
      clearInterval(this.timers.get(p.tab));
      try { this.terminals.kill(p.tab); } catch {}
      Object.assign(p, { status: 'stopped', keepWork: true });
    }
    const t = this.tests.get(run.id); if (t) killTree(t);
    if (['running', 'reviewing', 'blocked'].includes(run.status)) run.status = 'stopped';
    this.qwenCheck();
    this.note(w, 'Team stopped. "Resume team" continues; "Redo" restarts one part.');
    this.save(w);
    return { ok: true };
  }
  // Council closes: no test run stays behind, and its cut-off result counts for nothing.
  shutdown() { this.closing = true; for (const t of this.tests.values()) killTree(t); }
  // The project is removed from the list: stop its agents but touch no files. Unfinished parts
  // stay in .council/worktrees and on their branches, as the remove dialog promises.
  detach(wsId) {
    const w = this.boss.ws(wsId), run = w && w.plan && w.plan.run;
    if (!run) return { ok: true };
    if (run.status !== 'merged') this.stop(wsId);
    this.stopFixer(run);
    this.queues.delete(run.id);
    return { ok: true };
  }
  // Clear the plan card: stop the team and remove its folders. The team branch stays in git.
  clear(wsId) {
    const w = this.boss.ws(wsId), plan = w && w.plan, run = plan && plan.run;
    if (!run) return { ok: true };
    if (!['merged'].includes(run.status)) this.stop(wsId);
    this.stopFixer(run);
    for (const p of plan.parts) if (p.dir && p.status !== 'merged') g.removeWorktree(w.folder, p.dir, p.branch, true);
    if (run.status !== 'merged' && run.dir) {
      g.removeWorktree(w.folder, run.dir, run.branch, false);
      this.note(w, `The team's work so far is kept in git on branch "${run.branch}".`);
    }
    this.queues.delete(run.id);
    return { ok: true };
  }
}

module.exports = { brief, Team, MODEL, verdict, doneState };
