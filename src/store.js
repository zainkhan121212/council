// Tiny JSON-file store: settings, current project, and task history.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  claudePath: '',          // blank = auto-detect
  codexPath: '',           // blank = auto-detect
  opusModel: 'opus',       // Claude Code model alias (leader / heavy builds)
  sonnetModel: 'sonnet',   // Claude Code model alias (small tasks)
  codexModel: '',          // blank = Codex default for your account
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
  localModel: "",         // model for the Local terminal tab (e.g. qwen3)
  localCmd: "",           // custom command for the Local tab (blank = auto)
  gptEffortThink: "medium", // GPT thinking level for plans, critiques, votes, reviews ("" = Codex default)
  gptEffortBuild: "high",   // GPT thinking level when it builds or fixes a clash
  smallTaskBuilder: "balance", // who builds small tasks: balance (Sonnet, or GPT when Sonnet is busy), sonnet, gpt
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'council-data.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    this.data = {
      settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
      project: data.project || '',
      tasks: data.tasks || [],
    };
    this._timer = null;
  }
  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
  }
  flush() {
    clearTimeout(this._timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
