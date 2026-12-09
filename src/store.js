// Tiny JSON-file store: settings, current project, and task history.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  claudePath: '',          // blank = auto-detect
  codexPath: '',           // blank = auto-detect
  opusModel: 'opus',       // Claude Code model alias (leader / heavy builds)
  sonnetModel: 'sonnet',   // Claude Code model alias (small tasks)
  codexModel: 'gpt-6.2-sol',      // GPT model for normal building and thinking (cheaper go-to model)
  codexStrongModel: 'gpt-6.2-astra', // GPT model for hard parts and the final review
  haikuModel: 'haiku',     // Claude model for tiny helper steps
  leanTabs: true,          // AI tabs you open start without your own MCP servers / Codex plugins (saves many tokens)
  peer: 'gpt',             // who critiques the leader: 'gpt' or 'sonnet'
  maxRounds: 3,            // debate rounds before asking you to break the tie
  approveBeforeBuild: true, // pause for your OK before an agent writes code
  builderCommands: true,   // builders may run commands (npm install, tests) in their own folder
  builderNetwork: true,    // builders' commands may reach package sites (needed for npm install)
  builderSites: '',        // more sites builders' commands may reach, e.g. "github.com"; "*" = the whole internet
  hidePrivate: true,       // hide your Claude, ChatGPT and Council sign-ins and chats from builders' commands
  claudeSandbox: true,     // run Claude builders' commands inside Codex's Windows sandbox
  maxCallsPerTask: 25,     // safety limit on AI calls per task, to protect your usage
  keepInTray: true,        // closing the window keeps Council (and running tasks) going in the tray
  autoResume: true,        // tasks cut off by quitting / a restart continue on next launch
  startWithWindows: false, // launch Council (hidden in the tray) when Windows starts
  localModel: "",         // model for the Local tab: a .gguf file (run with llama.cpp), or a name for lms/ollama
  llamaDir: "",           // folder with llama-cli.exe / llama-server.exe (blank = look in G:\council-tools\llama)
  localContext: 16384,    // memory window for the local model, in tokens
  localCmd: "",           // custom command for the Local tab (blank = auto)
  teamMax: 3,             // how many team agents may work at the same time (1-6)
  updateDir: "",          // folder with newer Council-Setup-x.y.z.exe files (blank = G:\council\dist)
  gptEffortThink: "medium", // GPT thinking level for plans, critiques, votes, reviews ("" = Codex default)
  gptEffortBuild: "medium", // GPT thinking level when it builds or fixes a clash
  gptEffortHard: "high",    // GPT thinking level for hard parts and the final review
  smallTaskBuilder: "balance", // who builds small tasks: balance (Sonnet, or GPT when Sonnet is busy), sonnet, gpt
};

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const objs = v => Array.isArray(v) ? v.filter(isObj) : [];
const str = v => typeof v === 'string' ? v : '';

const opt = v => typeof v === 'string' ? v : undefined; // optional text: keep "not set" as not set
const strs = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
const time = v => typeof v === 'number' && isFinite(v) ? v : undefined;
const AGENT_IDS = ['opus', 'sonnet', 'gpt', 'local'];

// One team part, its run and its result, checked field by field (a hand-edited or damaged
// file can hold a number, null or a list where text belongs).
function cleanPart(p, i) {
  return { ...p, id: str(p.id) || `p${i + 1}`, title: str(p.title) || `Part ${i + 1}`,
    agent: AGENT_IDS.includes(p.agent) ? p.agent : 'sonnet', difficulty: str(p.difficulty) || 'medium',
    goal: str(p.goal), why: opt(p.why), files: strs(p.files), after: strs(p.after),
    status: opt(p.status), summary: opt(p.summary), error: opt(p.error), model: opt(p.model), redoNote: opt(p.redoNote), userNotes: strs(p.userNotes),
    dir: opt(p.dir), branch: opt(p.branch), tab: opt(p.tab), startedAt: time(p.startedAt) };
}
function cleanRun(r) {
  if (!isObj(r)) return undefined;
  const run = { ...r, id: str(r.id) || Date.now().toString(36), dir: str(r.dir), branch: str(r.branch),
    baseBranch: str(r.baseBranch) || 'main', baseCommit: str(r.baseCommit), status: str(r.status) || 'paused',
    finishedAt: time(r.finishedAt) };
  // Without its folder and branch a team cannot go on: show it as failed (Clear plan still works).
  if ((!run.dir || !run.branch) && run.status !== 'merged') run.status = 'failed';
  return run;
}
function cleanOutput(o) {
  if (!isObj(o)) return null;
  return { ...o, ready: !!o.ready, problems: strs(o.problems), files: str(o.files), diffCut: strs(o.diffCut), head: str(o.head),
    reviews: objs(o.reviews).map(r => ({ ...r, by: str(r.by) || 'Reviewer', text: str(r.text), verdict: opt(r.verdict) })),
    parts: objs(o.parts).map(x => ({ ...x, title: str(x.title), agent: str(x.agent), model: str(x.model), summary: str(x.summary) })),
    tests: isObj(o.tests) ? { ...o.tests, ok: !!o.tests.ok, tail: str(o.tests.tail) } : undefined };
}
function cleanPlan(p) {
  if (!isObj(p) || !Array.isArray(p.parts)) return null;
  return { ...p, summary: str(p.summary), status: str(p.status) || 'draft', at: time(p.at),
    parts: objs(p.parts).map(cleanPart), run: cleanRun(p.run), output: cleanOutput(p.output) };
}

// One project as saved: anything missing or of the wrong type is repaired, so a damaged
// entry can never crash Council.
function cleanWorkspace(w, i) {
  const plan = cleanPlan(w.plan);
  return {
    ...w,
    id: str(w.id) || `ws${Date.now().toString(36)}${i}`,
    name: str(w.name) || 'Project',
    folder: str(w.folder),
    chat: objs(w.chat).map(m => ({ ...m, who: str(m.who) || 'system', text: str(m.text) })),
    tabs: objs(w.tabs).map(t => ({ ...t, kind: str(t.kind), title: str(t.title), text: str(t.text), part: str(t.part), model: str(t.model) })),
    plan,
    plans: objs(w.plans).map(cleanPlan).filter(Boolean),
    usage: isObj(w.usage) ? w.usage : {},
  };
}

// How good is a saved file? 'bad': the list of projects cannot be read (or is gone although the
// backup has one), so the backup is better. 'hurt': something inside has the wrong type; Council
// repairs it and carries on. 'good': fine. Missing fields are normal (older versions had fewer).
function health(d, backup) {
  if (!isObj(d)) return 'bad';
  const none = v => v === undefined || v === null;
  if (!none(d.workspaces) && !Array.isArray(d.workspaces)) return 'bad';
  if (none(d.workspaces) && (d.workspaces === null || (isObj(backup) && objs(backup.workspaces).length))) return 'bad';
  const list = (v, ok) => none(v) || (Array.isArray(v) && v.every(ok));
  const text = v => none(v) || typeof v === 'string';
  const obj = (v, ok) => none(v) || (isObj(v) && ok(v));
  const plan = p => isObj(p) && Array.isArray(p.parts)
    && p.parts.every(x => isObj(x) && [x.id, x.title, x.goal, x.summary, x.dir, x.branch].every(text) && list(x.files, text) && list(x.after, text))
    && obj(p.run, r => [r.id, r.dir, r.branch, r.status].every(text))
    && obj(p.output, o => list(o.reviews, r => isObj(r) && text(r.text)) && list(o.problems, text));
  const good = list(d.tasks, isObj) && obj(d.settings, () => true) && list(d.workspaces, w => isObj(w)
    && [w.id, w.name, w.folder].every(text) && list(w.chat, m => isObj(m) && text(m.text)) && list(w.tabs, isObj)
    && (none(w.plan) || plan(w.plan)) && list(w.plans, plan));
  return good ? 'good' : 'hurt';
}
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'council-data.json');
    this.backup = this.file + '.bak';
    this.problem = ''; // shown to you once if the saved data could not be read
    let data = {};
    let raw = null;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch {}
    if (raw !== null) {
      try { data = JSON.parse(raw); } catch { data = null; }
      const old = readJson(this.backup);
      const state = health(data, old);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const aside = path.join(dir, `council-data.broken-${stamp}.json`);
      if (state !== 'good') try { fs.copyFileSync(this.file, aside); } catch {} // never lose the damaged file: it may still help
      if (state === 'bad') {
        const restored = isObj(old) && health(old) !== 'bad';
        const salvaged = !restored && isObj(data);
        data = restored ? old : salvaged ? data : {};
        this.problem = `Council's saved data could not be read. The damaged file was kept as ${aside}. ${restored ? 'Council loaded the last good backup instead.' : salvaged ? 'No good backup was found, so Council kept what it could still read.' : 'No backup was found, so Council started empty.'}`;
      } else if (state === 'hurt') {
        // The backup may still hold what is damaged here: keep a copy that later saves do not replace.
        const kept = path.join(dir, `council-data.backup-${stamp}.json`);
        let saved = false;
        if (health(old) === 'good') try { fs.copyFileSync(this.backup, kept); saved = true; } catch {}
        this.problem = `Some of Council's saved data was damaged. Council repaired what it could. The damaged file was kept as ${aside}.${saved ? ` The last good backup was kept as ${kept}.` : ''}`;
      }
    }
    this.data = {
      settings: { ...DEFAULT_SETTINGS, ...(isObj(data.settings) ? data.settings : {}) },
      project: str(data.project),
      tasks: objs(data.tasks).map(t => ({ ...t, title: str(t.title), project: str(t.project), status: str(t.status) })),
      workspaces: objs(data.workspaces).map(cleanWorkspace), // projects: Boss chat, tabs, plans
      activeWs: str(data.activeWs),
      workspacesMade: !!data.workspacesMade,
    };
    this._timer = null;
    this._lastBackup = 0;
    // 0.6.4 token saving: move old defaults to the cheaper ones once (blank GPT model meant the
    // account default, often the most expensive model at "xhigh").
    const st = this.data.settings;
    if (!st.tokenPlan064) {
      if (!st.codexModel) st.codexModel = DEFAULT_SETTINGS.codexModel;
      if (st.gptEffortBuild === 'high' || !st.gptEffortBuild) st.gptEffortBuild = 'medium';
      st.tokenPlan064 = true;
    }
  }
  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
  }
  // Safe write: new data goes to a temporary file first and then replaces the old one in one
  // step, so a crash or power cut never leaves a half-written file. A backup copy of the last
  // good file is kept (refreshed at most once a minute).
  flush() {
    clearTimeout(this._timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    if (Date.now() - this._lastBackup > 60000) {
      // Back up only a sound file: a damaged one must never replace the last good backup. The copy
      // is also written in one step, so a crash cannot leave half a backup.
      try {
        if (health(readJson(this.file), readJson(this.backup)) === 'good') {
          fs.copyFileSync(this.file, this.backup + '.tmp');
          fs.renameSync(this.backup + '.tmp', this.backup);
          this._lastBackup = Date.now();
        }
      } catch {}
    }
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, DEFAULT_SETTINGS, health };
