const api = window.council;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Ask for one line of text inside the app. (Electron does not support window.prompt(): it
// always returns null.) Resolves to the text, '' when left empty, or null when cancelled.
function askText(question, value = '', okLabel = 'OK') {
  return new Promise(done => {
    const ov = document.createElement('div');
    ov.className = 'overlay ask';
    ov.innerHTML = `<div class="palette askbox"><div class="askq">${esc(question)}</div>
      <input class="askin" value="${esc(value)}"><div class="row"><button class="ghost askno">Cancel</button><button class="primary askok">${esc(okLabel)}</button></div></div>`;
    const inp = ov.querySelector('.askin');
    const end = v => { ov.remove(); done(v); };
    ov.querySelector('.askok').onclick = () => end(inp.value.trim());
    ov.querySelector('.askno').onclick = () => end(null);
    ov.onmousedown = e => { if (e.target === ov) end(null); };
    inp.onkeydown = e => { if (e.key === 'Enter') end(inp.value.trim()); if (e.key === 'Escape') end(null); e.stopPropagation(); };
    document.body.appendChild(ov);
    inp.focus();
  });
}
window.askText = askText;

const WHO = {
  opus: { name: 'Claude Opus', tag: 'lead', cls: 'opus' },
  sonnet: { name: 'Claude Sonnet', tag: 'builder', cls: 'sonnet' },
  gpt: { name: 'GPT (Codex)', tag: 'peer', cls: 'gpt' },
  system: { name: 'Council', tag: '', cls: 'system' },
  user: { name: 'You', tag: '', cls: 'user' },
};
const KIND = {
  proposal: 'Proposal', critique: 'Critique', agree: 'Agrees', vote: 'Vote', build: 'Build summary',
  approve: 'Review: approved', changes: 'Review: changes requested', note: '', error: 'Error',
};
const STATUS = {
  new: 'New', debating: 'Debating', deadlock: 'Needs your decision', routing: 'Voting',
  'awaiting-build': 'Ready to build', building: 'Building', reviewing: 'Reviewing',
  'awaiting-merge': 'Ready to merge', merged: 'Merged', rejected: 'Rejected', failed: 'Failed', cancelled: 'Stopped',
  interrupted: 'Paused (app was closed)', clash: 'Merge clash', resolving: 'Fixing clash',
};
const BUSY = ['debating', 'routing', 'building', 'reviewing', 'resolving'];

let state = { settings: {}, project: '', tasks: [] };
let selected = null;
let view = 'empty';
const seenTasks = new Set();      // rows already on screen (only new rows animate in)
const lastStatus = new Map();     // to notice the moments that matter (ready, merged)

function show(v) {
  const changed = v !== view;
  view = v;
  for (const id of ['empty', 'composer', 'detail', 'settings']) $(id).classList.toggle('hidden', id !== v);
  if (changed) Motion.enter($(v));
  if (v === 'empty') renderRecent(true);
  if (window.Tabs && Tabs.active !== 'council') Tabs.activate('council');
}

// Used by the tab bar and the command palette (tabs.js)
window.councilBusyCount = () => state.tasks.filter(t => BUSY.includes(t.status)).length;
window.councilTasks = () => state.tasks.map(t => ({ id: t.id, title: t.title, status: STATUS[t.status] || t.status }));
window.councilSelect = id => select(id);

const ago = ts => {
  const s = Math.max(0, (Date.now() - new Date(ts)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
};

// ---------- sidebar ----------
let projectGen = 0;
async function refreshProject() {
  const gen = ++projectGen;
  $('projectPath').textContent = state.project || 'No folder chosen';
  const st = await api.projectStatus();
  if (gen !== projectGen) return; // a newer refresh (another project) already started: this answer is stale
  const note = $('projectNote');
  $('initBtn').classList.add('hidden');
  let sub;
  if (!st) { note.textContent = ''; sub = 'No folder yet. Use Open folder on the left.'; }
  else if (!st.repo) { note.textContent = 'Not a git repository. Council tasks need git.'; $('initBtn').classList.remove('hidden'); sub = `${state.project} · not in git yet (Council offers to set it up when the team starts)`; }
  else if (!st.hasCommit) { note.textContent = 'Git repository with no commits yet.'; $('initBtn').classList.remove('hidden'); sub = `${state.project} · git has no commits yet (Council offers to commit the files when the team starts)`; }
  else { note.textContent = `On branch ${st.branch}`; sub = `${state.project} · branch ${st.branch}`; }
  $('homeTitle').textContent = state.wsName || (state.project ? state.project.split(/[\\/]/).filter(Boolean).pop() : 'No project open');
  $('homeTitle').title = $('homeTitle').textContent; // the full name when a long one is cut short
  $('homeSub').textContent = sub;
  window.dispatchEvent(new Event('council:view')); // the look (look.js) redraws the line under the message box
}

let agentsMissing = false;
async function refreshAgents(quiet) {
  if (!quiet) $('agents').innerHTML = '<div class="note">Checking…</div>';
  const p = await api.probe();
  agentsMissing = !p.claude.ok || !p.codex.ok;
  const row = (label, r, fix) => `<div class="agent"><span class="dot ${r.ok ? 'ok' : 'bad'}"></span><b>${label}</b>
    <span class="note">${esc(r.ok ? r.detail : r.detail === 'not installed' ? fix : r.detail)}</span></div>`;
  $('agents').innerHTML =
    row('Claude (Opus, Sonnet)', p.claude, 'Not found. Set its path in Settings.') +
    row('GPT (Codex CLI)', p.codex, 'Not installed. Run: npm i -g @openai/codex') +
    (p.codex.ok ? '' : '<div class="note">Until Codex is installed, Sonnet stands in as the peer.</div>') +
    lockRow(p.containment);
}
// A missing agent is often being updated (npm swaps its files): look again every minute and when Council gets focus.
setInterval(() => { if (agentsMissing) refreshAgents(true); }, 60000);
window.addEventListener('focus', () => { if (agentsMissing) refreshAgents(true); });

function lockRow(c) {
  if (!c) return '';
  const claude = {
    sandbox: ['ok', 'Claude builders and team agents are locked to their task folder'],
    guard: ['warn', 'Claude builders run commands behind the guard only (sandbox is off in Settings)'],
    'no-sandbox': ['warn', 'Claude builders may edit files but not run commands: the Windows sandbox (comes with Codex) was not found'],
    'no-commands': ['ok', 'Claude builders can edit files but not run commands'],
  }[c.claude] || ['warn', 'Claude builders: lock status unknown'];
  const net = c.claude === 'guard' ? ['warn', 'With the sandbox off, Claude builders can reach the whole internet'] : { packages: ['ok', 'Their commands can only reach package sites'], off: ['ok', 'Their commands have no internet'], open: ['warn', 'Their commands can reach the whole internet (Settings)'] }[c.net];
  const own = c.claude === 'guard' ? ['warn', 'With the sandbox off, Claude builders can open your AI sign-ins'] : c.hidden === false ? ['warn', 'Your AI sign-ins are not hidden from their commands'] : c.hidden ? ['ok', 'Your AI sign-ins are hidden from them'] : null;
  return [claude, ['ok', 'GPT builders are locked to their task folder'], net, own].filter(Boolean)
    .map(([dot, text]) => `<div class="agent lock"><span class="dot ${dot}"></span><span class="note">${text}</span></div>`).join('');
}

function renderList() {
  renderTotals();
  if (window.Tabs) Tabs.refresh();
  if (view === 'empty') renderRecent();
  const list = $('taskList');
  const mine = projectTasks();
  if (!mine.length) { list.innerHTML = `<div class="note">${state.tasks.length ? 'No tasks in this project yet.' : 'No tasks yet.'}</div>`; return; }
  list.innerHTML = mine.map(t => `
    <div class="task ${t.id === selected ? 'sel' : ''}" data-id="${t.id}">
      <div class="ttitle">${esc(t.title)}</div>
      <div class="tstatus s-${t.status}">${BUSY.includes(t.status) ? '<span class="spin"></span>' : ''}${STATUS[t.status] || t.status}</div>
    </div>`).join('');
  const fresh = [];
  for (const el of list.querySelectorAll('.task')) {
    el.onclick = () => select(el.dataset.id);
    if (!seenTasks.has(el.dataset.id)) { seenTasks.add(el.dataset.id); fresh.push(el); }
  }
  Motion.stagger(fresh, { step: 20 });
}

// Tasks of the open project only (each task remembers the folder it ran in).
const normDir = p => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
function projectTasks() { const d = normDir(state.project); return d ? state.tasks.filter(t => !t.project || normDir(t.project) === d) : state.tasks; }

function renderRecent(animate) {
  const el = $('recentList');
  const recent = projectTasks().slice(0, 5);
  el.innerHTML = recent.length ? recent.map(t => `<button class="rtask" data-id="${t.id}">
      <span class="ttl">${esc(t.title)}</span><span class="st s-${t.status}">${STATUS[t.status] || t.status} · ${ago(t.updatedAt || t.createdAt || Date.now())}</span></button>`).join('')
    : '<div class="more">No tasks yet. A task is one request, for example “add a login page”.</div>';
  for (const b of el.querySelectorAll('.rtask')) b.onclick = () => select(b.dataset.id);
  if (animate) Motion.stagger(el.children, { step: 18 });
}

// ---------- usage ----------
function usageText(u) {
  if (!u || !u.calls) return 'no AI calls yet';
  const k = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
  const mins = u.seconds >= 60 ? `${Math.floor(u.seconds / 60)}m ${u.seconds % 60}s` : `${u.seconds}s`;
  return `${u.calls} AI calls, ${k(u.tokens)} tokens, ${mins}` +
    (u.cost ? `, Claude about $${u.cost.toFixed(2)} at API prices` : '');
}
function renderTotals() {
  const tot = { calls: 0, tokens: 0, cost: 0, seconds: 0 };
  for (const t of state.tasks) if (t.usage) for (const k in tot) tot[k] += t.usage[k] || 0;
  $('totals').textContent = 'All tasks: ' + usageText(tot);
}

// ---------- detail ----------
function select(id) {
  selected = id;
  renderList();
  renderDetail(true);
  show('detail');
}

// Buttons answer at once (pressed state), and if the action takes longer than ~120 ms
// they show that it is working, so nothing ever feels ignored (Doherty threshold).
function btn(label, fn, cls = '') {
  const b = document.createElement('button');
  b.textContent = label; if (cls) b.className = cls;
  b.onclick = async () => {
    b.disabled = true;
    const slow = setTimeout(() => b.classList.add('busy'), 120);
    try { await fn(); } finally { clearTimeout(slow); b.classList.remove('busy'); b.disabled = false; }
  };
  return b;
}

function renderDetail(resetLog) {
  const t = state.tasks.find(x => x.id === selected);
  if (!t) { show('empty'); return; }
  $('dTitle').textContent = t.title;
  const peer = t.peer ? WHO[t.peer].name : 'none';
  $('dMeta').innerHTML = `<span class="stat s-${t.status}">${STATUS[t.status]}</span>
    Round ${t.round || 0} · Peer: ${esc(peer)} · Builder: ${t.executor ? esc(WHO[t.executor].name) : 'not chosen'}
    ${t.wt ? ` · Branch <code>${esc(t.wt.branch)}</code>` : ''}
    <br>Usage: ${usageText(t.usage)}`;

  const a = $('dActions'); a.innerHTML = '';
  if (BUSY.includes(t.status)) a.append(btn('Stop', () => api.cancel(t.id), 'danger'));
  if (t.status === 'deadlock') {
    a.append(btn('One more round', () => api.extraRound(t.id)));
    a.append(btn('Use the lead’s plan', () => api.acceptLeadPlan(t.id), 'primary'));
  }
  if (t.status === 'awaiting-build') {
    const sel = document.createElement('select');
    sel.innerHTML = ['sonnet', 'opus', 'gpt'].map(w => `<option value="${w}" ${t.executor === w ? 'selected' : ''}>Build with ${WHO[w].name}</option>`).join('');
    sel.onchange = () => api.setExecutor(t.id, sel.value);
    a.append(sel, btn('Build', () => api.approveBuild(t.id), 'primary'));
  }
  if (t.status === 'interrupted') a.append(btn('Resume', () => api.resume(t.id), 'primary'));
  if (t.status === 'clash') {
    if (t.wt) a.append(btn('Open task folder', () => api.openPath(t.wt.dir)));
    a.append(btn('Reject', () => confirm('Throw away this task’s work?') && api.reject(t.id), 'danger'));
    a.append(btn('Let AI fix the clash', () => api.fixClash(t.id), 'primary'));
  }
  if (t.status === 'awaiting-merge') {
    if (t.wt) a.append(btn('Open task folder', () => api.openPath(t.wt.dir)));
    a.append(btn('Reject', () => confirm('Throw away this task’s work?') && api.reject(t.id), 'danger'));
    a.append(btn('Rework', async () => { const n = await askText('Optional note for the builder:', '', 'Rework'); if (n !== null) api.rework(t.id, n); }));
    a.append(btn('Merge', () => api.merge(t.id), 'primary'));
  }
  if (['failed', 'cancelled'].includes(t.status)) a.append(btn('Retry', () => api.retry(t.id), 'primary'));
  if (!BUSY.includes(t.status)) a.prepend(btn('Delete', () => confirm('Delete this task (and its unmerged branch)?') && api.remove(t.id), 'ghost'));

  const thread = $('thread');
  const before = thread.children.length;
  const req = `<div class="msg user"><div class="mh"><b>You</b><span class="kind">Request</span></div><div class="mb">${esc(t.request)}</div></div>`;
  thread.innerHTML = req + t.messages.map(m => {
    const w = WHO[m.who] || WHO.system;
    const tag = m.who === t.peer && m.who !== 'gpt' ? 'peer' : w.tag;
    return `<div class="msg ${w.cls} k-${m.kind}">
      <div class="mh"><b>${w.name}</b>${tag ? `<span class="tag">${tag}</span>` : ''}
        <span class="kind">${KIND[m.kind] ?? ''}</span><span class="time">${new Date(m.at).toLocaleTimeString()}</span></div>
      <div class="mb">${esc(m.text)}</div></div>`;
  }).join('') + (t.review && t.review.stat ? `<div class="msg system"><div class="mh"><b>Changes</b></div><div class="mb mono">${esc(t.review.stat)}</div></div>` : '');
  // new messages rise in one after another; a full redraw (opening the task) staggers everything
  Motion.stagger([...thread.children].slice(resetLog ? 0 : before), { step: 24, max: 8 });
  thread.scrollTop = thread.scrollHeight;

  if (resetLog) { $('log').textContent = t.log || ''; $('log').scrollTop = $('log').scrollHeight; }
}

// ---------- settings ----------
const FIELDS = [
  ['claudePath', 'Claude CLI path', 'blank = find it automatically'],
  ['codexPath', 'Codex CLI path', 'blank = find it automatically'],
  ['opusModel', 'Lead and large-task model (Claude)', 'e.g. opus'],
  ['sonnetModel', 'Small-task model (Claude)', 'e.g. sonnet'],
  ['codexModel', 'GPT model for normal work (Codex)', 'gpt-6.2-sol (blank = your Codex default)'],
  ['codexStrongModel', 'GPT model for hard parts and final review', 'gpt-6.2-astra'],
  ['peer', 'Peer critic', 'gpt or sonnet'],
  ['maxRounds', 'Most debate rounds before you decide', '3'],
  ['approveBeforeBuild', 'Ask me before building', 'true / false'],
  ['builderCommands', 'Builders can run commands (npm, tests)', 'true / false'],
  ['builderNetwork', 'Builders can download packages (npm, pip)', 'true / false'],
  ['builderSites', 'Other sites builders may reach', 'blank = package sites only; e.g. github.com (* = the whole internet, for agents started while it is set)'],
  ['hidePrivate', 'Hide my AI sign-ins and chats from builders', 'true / false'],
  ['claudeSandbox', 'Lock Claude builders in the Windows sandbox', 'true / false'],
  ['leanTabs', 'AI tabs start without your own MCP servers and Codex plugins (saves tokens)', 'true / false'],
  ['keepInTray', 'Keep running in the tray when the window closes', 'true / false'],
  ['autoResume', 'Continue paused tasks when Council opens', 'true / false'],
  ['startWithWindows', 'Start Council (hidden) with Windows', 'true / false'],
  ['maxCallsPerTask', 'Most AI calls per task', '25'],
  ['gptEffortThink', 'GPT thinking level for plans, votes and reviews', 'low, medium, high or xhigh (blank = Codex default)'],
  ['gptEffortBuild', 'GPT thinking level when it builds', 'medium (low, medium, high or xhigh)'],
  ['gptEffortHard', 'GPT thinking level for hard parts and final review', 'high (low, medium, high or xhigh)'],
  ['smallTaskBuilder', 'Who builds small tasks', 'balance, sonnet or gpt'],
  ['localModel', 'Local model', 'a .gguf file such as D:\\models\\qwen.gguf, or a name like qwen3'],
  ['llamaDir', 'llama.cpp folder', 'folder with llama-cli.exe (blank = G:\\council-tools\\llama)'],
  ['localContext', 'Local model memory window (tokens)', '16384 is light; bigger uses more graphics memory'],
  ['localCmd', 'Custom command for the Local model tab', 'blank = lms chat or ollama run'],
  ['teamMax', 'Team agents working at the same time', '3 (1 to 6; more is faster but uses more tokens)'],
  ['updateDir', 'Update folder', 'where new Council-Setup files appear (blank = G:\council\dist)'],
];
const BOOLS = ['approveBeforeBuild', 'builderCommands', 'builderNetwork', 'hidePrivate', 'claudeSandbox', 'leanTabs', 'keepInTray', 'autoResume', 'startWithWindows'];
function openSettings() {
  $('settingsForm').innerHTML = FIELDS.map(([k, label, ph]) => `
    <label>${label}<input data-k="${k}" value="${esc(state.settings[k])}" placeholder="${esc(ph)}"></label>`).join('');
  show('settings');
}
async function saveSettings() {
  const s = {};
  for (const el of document.querySelectorAll('#settingsForm input')) {
    let v = el.value.trim();
    if (el.dataset.k === 'maxRounds') v = Math.max(1, parseInt(v, 10) || 3);
    if (BOOLS.includes(el.dataset.k)) v = !/^(false|no|0|off)$/i.test(v);
    if (el.dataset.k === 'maxCallsPerTask') v = Math.max(3, parseInt(v, 10) || 25);
    if (el.dataset.k === 'peer') v = /sonnet/i.test(v) ? 'sonnet' : 'gpt';
    if (el.dataset.k === 'smallTaskBuilder') v = /^s/i.test(v) ? 'sonnet' : /^g/i.test(v) ? 'gpt' : 'balance';
    if (/^gptEffort/.test(el.dataset.k)) v = (v.toLowerCase().match(/minimal|low|medium|xhigh|high/) || [''])[0];
    if (el.dataset.k === 'localContext') v = Math.min(131072, Math.max(2048, parseInt(v, 10) || 16384));
    if (el.dataset.k === 'teamMax') v = Math.min(6, Math.max(1, parseInt(v, 10) || 3));
    if (['localModel', 'llamaDir', 'updateDir'].includes(el.dataset.k)) v = v.replace(/^"|"$/g, '');
    s[el.dataset.k] = v;
  }
  state.settings = await api.saveSettings(s);
  refreshAgents();
  Tabs.flash('Settings saved');
  show(selected ? 'detail' : 'empty');
}

// ---------- wiring ----------
$('pickBtn').onclick = async () => { const p = await api.pickProject(); if (p) { state.project = p; refreshProject(); } };
$('initBtn').onclick = async () => {
  if (!confirm(`Initialize git in ${state.project} and commit all current files?`)) return;
  try { await api.initGit(); } catch (e) { alert(e.message); }
  refreshProject();
};
$('newBtn').onclick = () => { show('composer'); $('taskText').focus(); };
$('cancelNew').onclick = () => show(selected ? 'detail' : 'empty');
$('startBtn').onclick = async () => {
  const text = $('taskText').value.trim();
  if (!text) { $('taskText').focus(); return; }
  const b = $('startBtn'); b.disabled = true;
  const slow = setTimeout(() => b.classList.add('busy'), 120);
  try {
    const t = await api.newTask(text);
    $('taskText').value = '';
    if (!state.tasks.find(x => x.id === t.id)) state.tasks.unshift(t);
    select(t.id);
  } catch (e) { alert(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  finally { clearTimeout(slow); b.classList.remove('busy'); b.disabled = false; }
};
$('taskText').onkeydown = e => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); $('startBtn').click(); } };
$('settingsBtn').onclick = openSettings;
$('saveSettings').onclick = saveSettings;
$('closeSettings').onclick = () => show(selected ? 'detail' : 'empty');

// Peak-end: the two moments people remember are "it's ready for me" and "it's done".
// Each gets one calm, clear signal; everything in between stays quiet.
function notice(t) {
  const prev = lastStatus.get(t.id);
  lastStatus.set(t.id, t.status);
  if (!prev || prev === t.status) return;
  if (t.status === 'merged') {
    Tabs.flash(`Merged: ${t.title}`, true);
    const row = $('taskList').querySelector(`[data-id="${t.id}"]`);
    if (row) Motion.enter(row, 'just-merged');
  } else if (t.status === 'awaiting-merge') Tabs.flash(`Ready for your review: ${t.title}`);
  else if (t.status === 'deadlock') Tabs.flash(`Needs your decision: ${t.title}`);
}

api.on('task', t => {
  const i = state.tasks.findIndex(x => x.id === t.id);
  if (i >= 0) state.tasks[i] = t; else state.tasks.unshift(t);
  renderList();
  notice(t);
  if (t.id === selected && view === 'detail') renderDetail(false);
});
api.on('log', ({ id, chunk }) => {
  if (id !== selected) return;
  const el = $('log');
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
  el.textContent += chunk;
  if (atBottom) el.scrollTop = el.scrollHeight;
});
api.on('removed', id => {
  state.tasks = state.tasks.filter(t => t.id !== id);
  if (selected === id) { selected = null; show('empty'); }
  renderList();
});

(async () => {
  state = await api.state();
  for (const t of state.tasks) { seenTasks.add(t.id); lastStatus.set(t.id, t.status); }
  renderList();
  renderRecent(true);
  refreshProject();
  refreshAgents();
})();
