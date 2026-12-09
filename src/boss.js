// The Boss: one chat per project. To save tokens it works in two steps:
//  - Chat: Claude Sonnet, no file tools, a short system prompt and a short history. It talks
//    with you, asks what it needs, and answers "who built what" from the records.
//  - Plan: Claude Opus, with read-only file tools and a turn limit, writes the team plan. This
//    runs only when the job is clear (Sonnet says so) or when you press "Plan it".
// Council checks the plan itself (clashing files, circular waits) instead of a paid GPT review.
const { EventEmitter } = require('events');
const path = require('path');
const { runAgent } = require('./agents');

const AGENTS = {
  opus: 'Claude Opus (lead, hardest parts)',
  sonnet: 'Claude Sonnet (easy to medium parts)',
  gpt: 'GPT via Codex (medium to hard parts, strong reviewer)',
  local: 'Qwen on this PC (free, only small simple parts)',
};
const { killTree } = require('./agents');
const BOSS_TIMEOUT = 5 * 60 * 1000; // one Boss step may not take longer than this
const PLAN_TURNS = 14;               // the planner may read files, but only this many steps
const READY = /\bREADY_TO_PLAN\b/;
// The user asks for the plan in words ("plan it", "make the plan", "go ahead")
const WANTS_PLAN = /^\s*(ok(ay)?[,. ]+)?(plan it|make (a|the) (team )?plan|write the plan|go ahead( and plan)?|start planning|yes,? plan)\b/i;

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const cut = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n) + ' …' : t; };

const team = () => Object.entries(AGENTS).map(([k, v]) => `- ${k}: ${v}`).join('\n');

// Short, fixed rules for the cheap chat step (sent as the system prompt).
const CHAT_SYSTEM = `You are the Boss of an AI team inside a desktop app called Council. You lead; you never write code.
Talk with the user in short, plain, simple English. Ask the questions you need (at most 3 at a time) until the job is clear.
You cannot read files in this step and you never write the plan yourself: a planner (Claude Opus) reads the project and writes it.
When the job is clear enough to plan, or the user asks for a plan, say in one line what will be built, then put READY_TO_PLAN alone on the last line.
If the user asks who built a feature or why something broke, answer from the records (they include each agent's own report), name the agent and model, and say whether you would give that part to a different agent next time. To redo a part, the user presses "Redo" on that part in the plan card.`;

function chatPrompt(ws, history, records) {
  return `Project: "${ws.name}" in folder ${ws.folder || '(no folder yet)'}.
Team: opus, sonnet, gpt (Codex), local (Qwen, free, small parts only).
${ws.gptNote ? `Right now: ${ws.gptNote}\n` : ''}
Records of earlier work:
${records || '(none yet)'}

Conversation so far:
${history}

Write your next reply to the user.`;
}

function planPrompt(ws, history, records) {
  return `You are the Boss of an AI team inside a desktop app called Council. You lead the team; you never write the code yourself.
Project: "${ws.name}" in folder ${ws.folder || '(no folder yet)'}.

Your team (pick only from these):
${team()}
Strengths: opus = best at hard, open-ended work (costs the most); gpt = strong at backend logic and tricky bugs; sonnet = fast and good at clear, medium work; local = free but weak, only for tiny, well-defined parts.
${ws.gptNote ? `Right now: ${ws.gptNote}\n` : ''}
Your job now: write the team plan for what the user asked for in the conversation below.
- Look at the project only as much as you need (a few files; you have at most ${PLAN_TURNS} steps). Do not read everything.
- Default to ONE part built by ONE agent. Every extra part costs tokens and a merge. Split into 2-4 parts only when the job has clearly separate, sizeable pieces that touch DIFFERENT files.
- Rate each part easy, medium or hard. Hard: opus or gpt. Medium: gpt or sonnet. Easy: sonnet or local. Use local only for small, low-risk parts.
- If a part needs another part's code first, list those part ids in "after". Parts without "after" start at once.
- Keep it simple: the smallest change that does the job, reuse what the project already has.
Write one or two plain sentences for the user, then the plan at the END in exactly this form:
\`\`\`plan
{"summary":"one line","parts":[{"id":"p1","title":"short name","goal":"what done looks like","difficulty":"easy|medium|hard","agent":"opus|sonnet|gpt|local","files":["paths this part may change"],"after":[],"why":"why this agent"}]}
\`\`\`

Records of earlier work in this project:
${records || '(none yet)'}

Conversation so far:
${history}`;
}

// Council's own plan check (free): parts that change the same file must not run at the same
// time, and nobody may wait in a circle. Returns plain notes for the user.
function checkPlan(plan) {
  const notes = [...(plan.notes || [])];
  delete plan.notes;
  const byId = Object.fromEntries(plan.parts.map(p => [p.id, p]));
  const waitsFor = (a, b, seen = new Set()) => { // does a (directly or not) wait for b?
    if (seen.has(a)) return false; seen.add(a);
    return (byId[a] ? byId[a].after : []).some(x => x === b || waitsFor(x, b, seen));
  };
  for (const p of plan.parts) { // break any circle that is left
    for (const a of [...p.after]) if (waitsFor(a, p.id)) { p.after = p.after.filter(x => x !== a); notes.push(`"${p.title}" and "${byId[a].title}" waited for each other; "${p.title}" no longer waits.`); }
  }
  // Same file written in different ways (a.js, ./a.js, src/../a.js, A.JS, src\a.js) is one file.
  const norm = f => {
    const n = path.posix.normalize(String(f).trim().replace(/\\/g, '/').replace(/\/+/g, '/')).replace(/^(\.\/)+/, '').replace(/\/$/, '');
    return n.toLowerCase();
  };
  for (const p of plan.parts) {
    const bad = p.files.filter(f => { const n = norm(f); return n === '..' || n.startsWith('../') || /^([a-z]:|\/)/i.test(n); });
    if (bad.length) { p.files = p.files.filter(f => !bad.includes(f)); notes.push(`"${p.title}" listed files outside the project (${bad.join(', ')}); Council removed them.`); }
  }
  for (let i = 0; i < plan.parts.length; i++) for (let j = i + 1; j < plan.parts.length; j++) {
    const a = plan.parts[i], b = plan.parts[j];
    // .council/ (done.md, brief.md) is private to each part's own folder: sharing it is no reason to wait.
    const own = f => f !== '.council' && !f.startsWith('.council/');
    const bn = b.files.map(norm).filter(own);
    const same = [...new Set(a.files.map(norm).filter(own).filter(f => bn.includes(f)))];
    if (same.length && !waitsFor(a.id, b.id) && !waitsFor(b.id, a.id)) {
      b.after.push(a.id);
      notes.push(`"${b.title}" and "${a.title}" both change ${same.join(', ')}, so "${b.title}" now waits for "${a.title}".`);
    }
  }
  for (const p of plan.parts) if (p.agent === 'local' && p.difficulty === 'hard') notes.push(`"${p.title}" is hard but given to Qwen; consider Opus or GPT.`);
  return notes;
}

const MAX_PARTS = 20;
const DIFFS = ['easy', 'medium', 'hard'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function extractPlan(text) {
  const m = String(text).match(/```plan\s*([\s\S]*?)```/);
  if (!m) return null;
  let p;
  try { p = JSON.parse(m[1]); } catch { return null; }
  if (!p || typeof p !== 'object' || !Array.isArray(p.parts) || !p.parts.length) return null;
  const notes = [];
  const all = p.parts.filter(x => x && typeof x === 'object');
  if (!all.length) return null;
  const kept = all.slice(0, MAX_PARTS);
  if (all.length > MAX_PARTS) notes.push(`The plan had ${all.length} parts; Council runs at most ${MAX_PARTS}. Left out: ${all.slice(MAX_PARTS).map(x => `"${String(x.title || '?').slice(0, 60)}"`).join(', ')}. Ask the Boss for a smaller plan if you need them.`);
  // "after" may name parts by their id ("p2", "api") or by number (2, "2"); numbers count from 1.
  const ids = kept.map((x, i) => String(x.id ?? `p${i + 1}`));
  const ref = a => {
    const k = ids.indexOf(String(a));
    if (k >= 0) return k;
    const n = typeof a === 'number' ? a : /^\s*\d+\s*$/.test(String(a)) ? +a : NaN;
    return Number.isInteger(n) && n >= 1 && n <= kept.length ? n - 1 : -1;
  };
  const str = (v, n) => String(v ?? '').slice(0, n);
  const parts = kept.map((x, i) => {
    const diff = String(x.difficulty || '').trim().toLowerCase();
    const agent = String(x.agent || '').trim().toLowerCase();
    const after = [];
    for (const a of Array.isArray(x.after) ? x.after : []) {
      const k = ref(a);
      if (k < 0) { notes.push(`"${str(x.title, 60)}" waited for "${str(a, 40)}", which is not in the plan; Council dropped that wait.`); continue; }
      if (k !== i && !after.includes(`p${k + 1}`)) after.push(`p${k + 1}`);
    }
    return {
      id: `p${i + 1}`, title: str(x.title || `Part ${i + 1}`, 120), goal: str(x.goal, 2000),
      difficulty: DIFFS.includes(diff) ? diff : 'medium',
      agent: own(AGENTS, agent) ? agent : 'sonnet',
      files: Array.isArray(x.files) ? x.files.slice(0, 50).map(f => str(f, 260)).filter(Boolean) : [],
      why: str(x.why, 600), after, status: 'planned',
    };
  });
  return { summary: str(p.summary, 300), parts, notes };
}
// Never show the hidden READY_TO_PLAN marker, not even half of it at the end of streamed text.
const MARK = 'READY_TO_PLAN';
function hideMarker(t) {
  t = String(t).replace(/\bREADY_TO_PLAN\b/g, '');
  for (let n = MARK.length - 1; n >= 1; n--) {
    const pre = MARK.slice(0, n);
    if (t.endsWith(pre) && (t.length === n || /\s/.test(t[t.length - n - 1]))) return t.slice(0, -n);
  }
  return t;
}
const stripPlan = text => String(text).replace(/```plan[\s\S]*?```/g, '').trim();

class Boss extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.busy = new Set();
    this.children = {};
    const d = store.data;
    if (!Array.isArray(d.workspaces)) d.workspaces = [];
    // Older versions had one project and no workspaces: turn it into the first one.
    // (Only once: after that, an empty list means you removed every project.)
    if (!d.workspaces.length && d.project && !d.workspacesMade) {
      d.workspaces.push(this.blank(d.project.split(/[\\/]/).filter(Boolean).pop() || 'My project', d.project));
      d.activeWs = d.workspaces[0].id;
    }
    d.workspacesMade = true;
    for (const w of d.workspaces) if (w.thinking) w.thinking = false;
  }
  get settings() { return this.store.data.settings; }
  blank(name, folder) {
    return { id: newId(), name, folder: folder || '', createdAt: Date.now(), updatedAt: Date.now(),
      chat: [{ who: 'boss', text: `Hi. I'm the Boss for "${name}". What do you want to build or change? Tell me as much as you like; I'll ask what I need, then plan the team.`, at: Date.now(), by: 'app' }],
      tabs: [], plan: null, plans: [], usage: {} };
  }
  list() { return this.store.data.workspaces; }
  ws(id) { return this.list().find(w => w.id === id); }
  active() { return this.ws(this.store.data.activeWs) || null; }
  emitWs(w) { w.updatedAt = Date.now(); this.store.save(); this.emit('ws', w); }

  create(name, folder) {
    const w = this.blank(String(name || 'New project').slice(0, 60), folder);
    this.list().unshift(w);
    this.select(w.id);
    return w;
  }
  select(id) {
    const w = this.ws(id); if (!w) return null;
    this.store.data.activeWs = id;
    this.store.data.project = w.folder || ''; // a project without a folder must not borrow another's
    this.store.save();
    return w;
  }
  update(id, patch) {
    const w = this.ws(id); if (!w) return null;
    for (const k of ['name', 'folder']) if (patch[k] !== undefined) w[k] = String(patch[k]);
    if (patch.folder && this.store.data.activeWs === id) this.store.data.project = w.folder;
    this.emitWs(w); return w;
  }
  remove(id) {
    const d = this.store.data;
    d.workspaces = d.workspaces.filter(w => w.id !== id);
    if (d.activeWs === id) d.activeWs = d.workspaces[0] ? d.workspaces[0].id : '';
    const act = this.active();
    d.project = act ? act.folder || '' : '';
    d.workspacesMade = true;
    this.store.save();
  }
  saveTabs(id, tabs) {
    const w = this.ws(id); if (!w) return;
    w.tabs = (tabs || []).slice(0, 20).map(t => ({ kind: String(t.kind), title: String(t.title || ''),
      text: String(t.text || '').slice(-20000), part: t.part || '', model: String(t.model || '') }));
    this.store.save();
  }

  // Short records: the last few plans and tasks, each report cut short (they are re-sent every message).
  records(w, max = 5000) {
    const lines = [];
    for (const p of [...(w.plans || []), ...(w.plan ? [w.plan] : [])].slice(-4)) {
      lines.push(`Plan "${p.summary}" (${p.status}, ${new Date(p.at || Date.now()).toLocaleString()}):`);
      for (const x of p.parts) lines.push(`  - ${x.title}: ${x.difficulty}, built by ${x.agent}${x.model ? ` (${x.model})` : ''}, status ${x.status}${x.error ? `, error: ${cut(x.error, 150)}` : ''}${x.summary ? `\n    its report: ${cut(x.summary.replace(/\n/g, ' / '), 250)}` : ''}`);
      if (p.output) for (const r of p.output.reviews || []) lines.push(`  Final review by ${r.by}: ${cut(r.text.replace(/\n/g, ' / '), 300)}`);
    }
    const tasks = (this.store.data.tasks || []).filter(t => w.folder && t.project && t.project.toLowerCase() === w.folder.toLowerCase());
    for (const t of tasks.slice(-8)) {
      lines.push(`Council task "${cut(t.title, 80)}": ${t.status}, builder ${t.executor || '-'}, reviewed by ${(t.review && t.review.by) || '-'} (${(t.review && t.review.verdict) || '-'})`);
    }
    const text = lines.join('\n');
    return text.length > max ? '… (older records left out)\n' + text.slice(-max) : text;
  }
  // Short history: the last 14 messages, long ones cut, at most ~12k characters in all.
  history(w, max = 12000) {
    const out = [];
    let size = 0;
    for (const m of w.chat.slice(-14).reverse()) {
      const who = m.who === 'you' ? 'User' : m.who === 'gpt' ? 'Reviewer (GPT)' : m.who === 'system' ? 'App' : 'Boss';
      const line = `${who}: ${cut(m.text, m.who === 'you' ? 3000 : 1200)}`;
      if (size + line.length > max && out.length) break;
      out.push(line); size += line.length;
    }
    return out.reverse().join('\n\n');
  }
  say(w, who, text, extra = {}) { w.chat.push({ who, text, at: Date.now(), ...extra }); this.emitWs(w); }
  track(w, who, usage) {
    const u = w.usage[who] || (w.usage[who] = { calls: 0, tokens: 0, cost: 0 });
    u.calls++; u.tokens += usage.tokens || 0; u.cost += usage.cost || 0;
  }
  // opts: { cwd, tools, maxTurns, system, model, effort } (see buildInvocation)
  async call(w, who, prompt, live, opts = {}) {
    let child = null, text = '', last = 0;
    const timer = setTimeout(() => { this.timedOut = true; killTree(child); }, BOSS_TIMEOUT);
    try {
      const { cwd, ...inv } = opts;
      const r = await runAgent({ who, prompt, cwd: cwd || w.folder || process.cwd(), mode: 'think', settings: this.settings, opts: inv,
        onSpawn: c => { child = c; (this.children[w.id] || (this.children[w.id] = new Set())).add(c); },
        onData: s => {
          if (!live) return;
          text += s;
          if (Date.now() - last > 120) { last = Date.now(); this.emit('live', { ws: w.id, who, text: hideMarker(text).slice(-6000) }); }
        } });
      this.track(w, who, r.usage);
      return r.text;
    } finally {
      clearTimeout(timer);
      if (this.children[w.id]) this.children[w.id].delete(child);
      if (live) this.emit('live', { ws: w.id, who, text: '' });
    }
  }
  stopBoss(id) {
    const set = this.children[id]; if (!set) return false;
    this.stopped = this.stopped || new Set(); this.stopped.add(id);
    for (const c of set) killTree(c);
    return true;
  }
  // GPT's usage limit: remember "try again at 3:50 PM" and skip GPT until then.
  gptAvailable() { return !this.gptUntil || Date.now() > this.gptUntil; }
  gptFailed(e) {
    const m = String(e && e.message || e).match(/try again at (\d{1,2}):(\d{2})\s*([AP]M)?/i);
    if (!m && !/usage limit/i.test(String(e && e.message))) return '';
    const d = new Date(); let h = +(m ? m[1] : d.getHours() + 1); const min = m ? +m[2] : 0;
    if (m && m[3]) { if (/pm/i.test(m[3]) && h < 12) h += 12; if (/am/i.test(m[3]) && h === 12) h = 0; }
    d.setHours(h, min, 0, 0); if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
    this.gptUntil = d.getTime();
    const at = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    for (const w of this.list()) w.gptNote = `GPT is out of quota until ${at}; do not plan parts for gpt.`;
    return at;
  }

  // text: what the user typed (may be empty when "Plan it" is pressed). opts.plan: go straight to planning.
  async send(id, text, opts = {}) {
    const w = this.ws(id);
    if (!w || this.busy.has(id)) return;
    text = String(text || '').trim();
    if (text) this.say(w, 'you', text);
    this.busy.add(id); this.timedOut = false; if (this.stopped) this.stopped.delete(id);
    if (this.gptAvailable()) w.gptNote = '';
    try {
      let plan = !!opts.plan || WANTS_PLAN.test(text);
      if (!plan) {
        w.thinking = 'chat'; this.emitWs(w);
        const reply = await this.call(w, 'sonnet', chatPrompt(w, this.history(w), this.records(w, 4000)), true,
          { tools: [], system: CHAT_SYSTEM, maxTurns: 2 });
        if (!this.ws(id)) return; // the project was removed meanwhile
        plan = READY.test(reply);
        const said = stripPlan(reply.replace(READY, '')).trim();
        if (said) this.say(w, 'boss', said, { by: 'sonnet' });
      }
      if (plan && this.ws(id)) await this.makePlan(w);
    } catch (e) {
      if (!this.ws(id)) return;
      const stopped = this.stopped && this.stopped.has(id);
      const msg = String(e.message || e);
      this.say(w, 'system', stopped ? 'Stopped.' : this.timedOut ? 'The Boss took longer than 5 minutes, so Council stopped it. Try again, maybe with a shorter request.'
        : /error_max_turns/.test(msg) ? 'The planner looked at too many files and was stopped to save tokens. Tell the Boss which files or folder matter, then press "Plan it" again.'
        : `Something went wrong: ${msg.split('\n').slice(-3).join(' ').slice(0, 400)}`);
    } finally {
      this.busy.delete(id); w.thinking = false; this.emitWs(w);
    }
  }
  // Opus reads the project (a few files at most) and writes the plan; Council checks it.
  async makePlan(w) {
    const run = w.plan && w.plan.run;
    if (run && run.status !== 'merged') { // a new plan would pull the rug from under the working team
      this.say(w, 'system', 'A team is still working on (or waiting with) the current plan. Merge its result, or press "Clear plan", before asking for a new plan.');
      return;
    }
    w.thinking = 'plan'; this.emitWs(w);
    const reply = await this.call(w, 'opus', planPrompt(w, this.history(w), this.records(w, 6000)), true,
      { tools: ['Read', 'Glob', 'Grep'], maxTurns: PLAN_TURNS });
    if (!this.ws(w.id)) return;
    const plan = extractPlan(reply);
    this.say(w, 'boss', stripPlan(reply) || (plan ? 'Here is the team plan.' : 'I could not write a plan yet.'), { by: 'opus' });
    if (!plan) return;
    // Check again after the wait: a team may have started on the earlier plan meanwhile.
    const now = w.plan && w.plan.run;
    if (now && now.status !== 'merged') {
      this.say(w, 'system', 'A team started on the earlier plan while this new plan was being written, so Council kept the running team and did not replace its plan. Merge or clear that team first, then press "Plan it" again.');
      return;
    }
    const notes = checkPlan(plan);
    if (notes.length) this.say(w, 'system', `Council checked the plan:\n- ${notes.join('\n- ')}`);
    this.archive(w);
    w.plan = { ...plan, status: 'draft', at: Date.now(), checked: true };
    this.say(w, 'system', 'Team plan ready. Check it on the right, then press Approve.', { plan: true });
  }
  // Opus is writing a new plan for this project right now (approving the old draft then would be lost).
  planning(id) { const w = this.ws(id); return !!(w && w.thinking === 'plan' && this.busy.has(id)); }
  setPart(id, partId, patch) {
    const w = this.ws(id); const p = w && w.plan && w.plan.parts.find(x => x.id === partId);
    if (!p) return null;
    if (patch.agent && AGENTS[patch.agent]) p.agent = patch.agent;
    this.emitWs(w); return w;
  }
  approve(id) {
    const w = this.ws(id); if (!w || !w.plan) return null;
    w.plan.approvedAt = Date.now();
    return w;
  }
  // Keep every plan that ran (who built what, reviews) in the records; a draft that never ran is dropped.
  archive(w) {
    if (w.plan && (w.plan.run || w.plan.approvedAt || w.plan.status === 'done')) {
      (w.plans || (w.plans = [])).push(w.plan);
      if (w.plans.length > 30) w.plans = w.plans.slice(-30);
    }
    w.plan = null;
  }
  discard(id) {
    const w = this.ws(id); if (!w || !w.plan) return null;
    const ran = !!w.plan.run;
    this.archive(w);
    this.say(w, 'system', ran ? 'Plan cleared. What the team did stays in the records.' : 'Plan discarded. Tell the Boss what to change.');
    return w;
  }
}

module.exports = { Boss, AGENTS, extractPlan, checkPlan };
