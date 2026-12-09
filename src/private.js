// Hides your Claude, ChatGPT and Council sign-ins and chats from the agents' commands.
// Codex's Windows sandbox runs commands as two separate Windows users, which can read most of your files.
// A "deny read" rule for those users on these few places stops them. (Not for their group "CodexSandboxUsers":
// Codex keeps giving that group read access to everything in your home folder, which wipes such a rule.)
// It changes nothing for you, Claude, Codex or Council themselves. The rule stays on the files until
// the setting "hidePrivate" is turned off, and it also holds for sandboxed commands of the ChatGPT app.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const USERS = ['CodexSandboxOffline', 'CodexSandboxOnline'];

function privatePlaces(userData) {
  const home = os.homedir();
  const codex = process.env.CODEX_HOME || path.join(home, '.codex'); // not the whole folder: the sandbox keeps its own files there
  let files = []; try { files = fs.readdirSync(codex).filter(f => /\.(sqlite(-wal|-shm)?|jsonl)$|global-state/.test(f)); } catch {} // its databases: chats, logs, memories
  const own = new Set(['auth.json', '.credentials.json', 'sessions', 'archived_sessions', 'history.jsonl', 'sqlite', 'attachments', 'dictation-history', ...files]);
  return [process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), path.join(home, '.claude.json'), ...[...own].map(f => path.join(codex, f)), userData].filter(Boolean);
}

const icacls = args => new Promise(resolve => execFile('icacls', args, { windowsHide: true, encoding: 'utf8', timeout: 60000 },
  (e, out) => resolve({ ok: !e, out: String(out || '') })));
/** How many of the sandbox users may not read it (-1: Windows did not say). */
const rules = async p => {
  const { ok, out } = await icacls([p]);
  if (!ok) return -1;
  return USERS.filter(u => { const m = new RegExp(`${u}:(?:\\([A-Z,]+\\))*?\\(DENY\\)\\(([^)]*)\\)`, 'i').exec(out); return m && m[1].split(',').some(r => ['R', 'RX', 'M', 'F'].includes(r)); }).length;
};

/** Hide one file or folder (or show it again). Resolves true when it is as asked. */
async function setHidden(p, hide) {
  let dir; try { dir = fs.statSync(p).isDirectory(); } catch { return true; } // not there: nothing to hide
  const want = hide ? USERS.length : 0;
  if (await rules(p) === want) return true;
  await icacls(hide ? [p, '/deny', ...USERS.map(u => `${u}:${dir ? '(OI)(CI)' : ''}(R)`)] : [p, '/remove:d', ...USERS]);
  return await rules(p) === want || !fs.existsSync(p); // a temporary file may be gone by now
}

class Private {
  constructor(places) { this.places = places; this.want = null; this.failed = new Set(); this.watching = []; this.queue = Promise.resolve(); this.retry = null; this.done = false; }
  /** true: hidden. false: not (all) hidden. null: not known yet. */
  get hidden() { return this.done ? this.want === true && !this.failed.size : null; }
  // One after the other, and always what the setting says by then: an older request can't undo a newer one.
  set(places) {
    const job = this.queue.then(async () => {
      if (this.want === null) return;
      await Promise.all(places.map(async p => { if (await setHidden(p, this.want).catch(() => false)) this.failed.delete(p); else this.failed.add(p); }));
      clearTimeout(this.retry);
      if (this.failed.size) { this.retry = setTimeout(() => this.set([...this.failed]), 10000); this.retry.unref(); }
    });
    this.queue = job.catch(() => {});
    return this.queue;
  }
  /** Applies the setting now and, while hiding, again whenever a file is replaced (a renewed sign-in is a new file). */
  async apply(hide) {
    this.unwatch();
    this.want = hide;
    if (hide) for (const p of this.places) { // (new files inside a hidden folder are hidden by Windows itself)
      fs.watchFile(p, { interval: 1000, persistent: false, bigint: true }, (now, old) => {
        if (now.ino && (now.ino !== old.ino || now.birthtimeMs !== old.birthtimeMs)) this.set([p]); // another file, not just new text in it
      });
      this.watching.push(p);
    }
    await this.set(this.places);
    this.done = true;
    return !this.failed.size;
  }
  unwatch() { for (const p of this.watching.splice(0)) fs.unwatchFile(p); }
  stop() { this.unwatch(); clearTimeout(this.retry); this.want = null; }
}

module.exports = { Private, privatePlaces, setHidden };
