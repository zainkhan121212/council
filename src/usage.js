// Token use for the gauge, read from the agents' own logs (nothing is sent anywhere):
//  - Claude Code: ~/.claude/projects/**/*.jsonl, each reply carries message.model + message.usage
//  - Codex:       ~/.codex/sessions/YYYY/MM/DD/*.jsonl, "token_count" events carry the session
//                 total and the plan's rate limits (used_percent of the 5-hour and weekly windows)
// Files are read incrementally (only new bytes), so refreshing every minute stays cheap.
const fs = require('fs');
const path = require('path');
const os = require('os');

const cache = new Map(); // file -> { size, data }
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

function walk(dir, depth, out, since) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out, since);
    else if (e.isFile() && e.name.endsWith('.jsonl')) { try { const st = fs.statSync(p); if (st.mtimeMs >= since) out.push({ p, st }); } catch {} }
  }
  return out;
}
function readNew(file, size, init, onLine) {
  const c = cache.get(file) || { size: 0, data: init(), rest: '' };
  if (size < c.size) { c.size = 0; c.data = init(); c.rest = ''; }
  if (size > c.size) {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(size - c.size);
      fs.readSync(fd, buf, 0, buf.length, c.size);
      const text = c.rest + buf.toString('utf8');
      const parts = text.split('\n'); c.rest = parts.pop();
      for (const l of parts) if (l) onLine(l, c.data);
    } finally { fs.closeSync(fd); }
    c.size = size;
  }
  cache.set(file, c);
  return c.data;
}
const family = m => /opus/i.test(m) ? 'opus' : /sonnet/i.test(m) ? 'sonnet' : /haiku/i.test(m) ? 'haiku' : /qwen/i.test(m) ? 'local' : /gpt|codex|o\d/i.test(m) ? 'gpt' : 'other';

function claudeToday() {
  const since = startOfDay(), tot = {};
  const seen = new Map();
  for (const { p, st } of walk(path.join(os.homedir(), '.claude', 'projects'), 3, [], since)) {
    const d = readNew(p, st.size, () => ({ rows: [] }), (l, data) => {
      if (!l.includes('"usage"')) return;
      try {
        const j = JSON.parse(l), m = j.message;
        if (!m || !m.usage || !m.model || !j.timestamp) return;
        data.rows.push({ id: m.id || j.uuid, t: Date.parse(j.timestamp), model: m.model,
          tok: (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0) + (m.usage.output_tokens || 0),
          cached: m.usage.cache_read_input_tokens || 0 });
      } catch {}
    });
    for (const r of d.rows) if (r.t >= since) seen.set(r.id, r); // one reply is logged once per content block: count it once (latest record wins)
  }
  for (const r of seen.values()) {
    const f = family(r.model), x = tot[f] || (tot[f] = { tokens: 0, cached: 0 });
    x.tokens += r.tok; x.cached += r.cached;
  }
  return tot;
}

// Codex sessions are stored in the folder of the day they STARTED; a resumed session keeps
// writing to that old file. So look at every session file changed in the last 8 days (the
// weekly window), take the quota from the newest event anywhere, and count only the tokens
// used today (the growth of each session's running total since midnight, per model).
function codexToday() {
  const since = startOfDay();
  const files = walk(path.join(os.homedir(), '.codex', 'sessions'), 3, [], Date.now() - 8 * 86400000);
  const tot = {}; let limits = null;
  for (const { p, st } of files) {
    const data = readNew(p, st.size, () => ({ model: '', events: [], limits: null }), (l, x) => {
      if (l.includes('"model":"') && !l.includes('"token_count"')) { const m = l.match(/"model":"([^"]+)"/); if (m) x.model = m[1]; }
      if (!l.includes('"token_count"')) return;
      try {
        const j = JSON.parse(l), pl = j.payload || j;
        const t = Date.parse(j.timestamp) || st.mtimeMs;
        const info = pl.info;
        if (info && info.total_token_usage) x.events.push({ t, total: info.total_token_usage.total_tokens || 0, model: x.model || 'gpt' });
        const rl = pl.rate_limits;
        if (rl && (rl.primary || rl.secondary) && (!x.limits || t >= x.limits.at)) x.limits = { at: t, primary: rl.primary, secondary: rl.secondary };
      } catch {}
    });
    let prev = 0;
    for (const e of data.events) {
      if (e.t >= since && e.total > prev) {
        const f = family(e.model), x = tot[f] || (tot[f] = { tokens: 0, model: e.model });
        x.tokens += e.total - prev; x.model = e.model;
      }
      prev = Math.max(prev, e.total);
    }
    if (data.limits && (!limits || data.limits.at > limits.at)) limits = data.limits;
  }
  return { tot, limits };
}

function usageToday() {
  const claude = claudeToday();
  const codex = codexToday();
  const models = { ...claude };
  for (const [k, v] of Object.entries(codex.tot)) models[k] = { ...(models[k] || {}), tokens: ((models[k] || {}).tokens || 0) + v.tokens, model: v.model };
  const win = l => { // a window that has already reset counts as 0% used
    if (!l) return null;
    const resetsAt = l.resets_at ? l.resets_at * 1000 : null, over = resetsAt && resetsAt < Date.now();
    return { usedPercent: over ? 0 : l.used_percent, windowMinutes: l.window_minutes, resetsAt: over ? null : resetsAt, reset: !!over };
  };
  return { models, gptLimits: codex.limits ? { fiveHour: win(codex.limits.primary), weekly: win(codex.limits.secondary), seenAt: codex.limits.at } : null, at: Date.now() };
}

module.exports = { usageToday };
