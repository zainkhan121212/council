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
  builderNetwork: true,    // builders may use the internet (needed for npm install)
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
    status: opt(p.status), summary: opt(p.summary), error: opt(p.error), model: opt(p.model), redoNote: opt(p.redoNote),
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
      if (!isObj(data)) {
        // Never overwrite unreadable data: put it aside, and fall back to the last good backup.
        const aside = path.join(dir, `council-data.broken-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        try { fs.copyFileSync(this.file, aside); } catch {}
        let restored = false;
        try { const b = JSON.parse(fs.readFileSync(this.backup, 'utf8')); if (isObj(b)) { data = b; restored = true; } } catch {}
        if (!restored) data = {};
        this.problem = `Council's saved data could not be read. The damaged file was kept as ${aside}. ${restored ? 'Council loaded the last good backup instead.' : 'No backup was found, so Council started empty.'}`;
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
      // Back up only a file that holds real Council data: a damaged one ("null", a list...) must
      // never replace the last good backup.
      try { if (isObj(JSON.parse(fs.readFileSync(this.file, 'utf8')))) { fs.copyFileSync(this.file, this.backup); this._lastBackup = Date.now(); } } catch {}
    }
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
