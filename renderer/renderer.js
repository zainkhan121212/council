const api = window.council;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const WHO = {
  opus: { name: 'Claude Opus', tag: 'LEAD', cls: 'opus' },
  sonnet: { name: 'Claude Sonnet', tag: 'BUILDER', cls: 'sonnet' },
  gpt: { name: 'GPT · Codex', tag: 'PEER', cls: 'gpt' },
  system: { name: 'Council', tag: '', cls: 'system' },
  user: { name: 'You', tag: '', cls: 'user' },
};
const KIND = {
  proposal: 'Proposal', critique: 'Critique', agree: 'Agrees ✓', vote: 'Vote', build: 'Build summary',
  approve: 'Review: approve ✓', changes: 'Review: changes requested', note: '', error: 'Error',
};
const STATUS = {
  new: 'New', debating: 'Debating…', deadlock: 'Needs your call', routing: 'Voting…',
  'awaiting-build': 'Ready to build', building: 'Building…', reviewing: 'Reviewing…',
  'awaiting-merge': 'Ready to merge', merged: 'Merged', rejected: 'Rejected', failed: 'Failed', cancelled: 'Stopped',
  interrupted: 'Paused (app was closed)', clash: 'Merge clash', resolving: 'Fixing clash…',
};
const BUSY = ['debating', 'routing', 'building', 'reviewing', 'resolving'];

let state = { settings: {}, project: '', tasks: [] };
let selected = null;
let view = 'empty';

function show(v) {
  view = v;
  for (const id of ['empty', 'composer', 'detail', 'settings']) $(id).classList.toggle('hidden', id !== v);
  if (window.Tabs && Tabs.active !== 'council') Tabs.activate('council');
}

// Used by the tab bar and the command palette (tabs.js)
window.councilBusyCount = () => state.tasks.filter(t => BUSY.includes(t.status)).length;
window.councilTasks = () => state.tasks.map(t => ({ id: t.id, title: t.title, status: STATUS[t.status] || t.status }));
window.councilSelect = id => select(id);

// ---------- sidebar ----------
async function refreshProject() {
  $('projectPath').textContent = state.project || 'No folder chosen';
  const st = await api.projectStatus();
  const note = $('projectNote');
  $('initBtn').classList.add('hidden');
  if (!st) note.textContent = '';
  else if (!st.repo) { note.textContent = 'Not a git repo. Builds need git.'; $('initBtn').classList.remove('hidden'); }
  else if (!st.hasCommit) { note.textContent = 'Git repo has no commits yet.'; $('initBtn').classList.remove('hidden'); }
  else note.textContent = `git · ${st.branch}`;
}

async function refreshAgents() {
  $('agents').innerHTML = '<div class="note">Checking…</div>';
  const p = await api.probe();
  const row = (label, r, fix) => `<div class="agent"><span class="dot ${r.ok ? 'ok' : 'bad'}"></span><b>${label}</b>
    <span class="note">${esc(r.ok ? r.detail : r.detail === 'not installed' ? fix : r.detail)}</span></div>`;
  $('agents').innerHTML =
    row('Claude (Opus / Sonnet)', p.claude, 'not found — set path in Settings') +
    row('GPT (Codex CLI)', p.codex, 'not installed — npm i -g @openai/codex') +
    (p.codex.ok ? '' : '<div class="note">Until Codex is installed, Sonnet stands in as the peer.</div>') +
    lockRow(p.containment);
}

function lockRow(c) {
  if (!c) return '';
  const claude = {
    sandbox: ['ok', 'Claude builders: locked to their task folder (Windows sandbox)'],
    guard: ['warn', 'Claude builders: guard only — install Codex for the full sandbox lock'],
    'no-commands': ['ok', 'Claude builders: can edit files only (commands turned off)'],
  }[c.claude] || ['warn', 'Claude builders: unknown'];
  return `<div class="agent lock"><span class="dot ${claude[0]}"></span><span class="note">${claude[1]}</span></div>
    <div class="agent lock"><span class="dot ok"></span><span class="note">GPT builders: locked to their task folder (Windows sandbox)</span></div>`;
}

function renderList() {
  renderTotals();
  if (window.Tabs) Tabs.refresh();
  const list = $('taskList');
  if (!state.tasks.length) { list.innerHTML = '<div class="note">No tasks yet.</div>'; return; }
  list.innerHTML = state.tasks.map(t => `
    <div class="task ${t.id === selected ? 'sel' : ''}" data-id="${t.id}">
      <div class="ttitle">${esc(t.title)}</div>
      <div class="tstatus s-${t.status}">${BUSY.includes(t.status) ? '<span class="spin"></span>' : ''}${STATUS[t.status] || t.status}</div>
    </div>`).join('');
  for (const el of list.querySelectorAll('.task')) el.onclick = () => select(el.dataset.id);
}

// ---------- usage ----------
function usageText(u) {
  if (!u || !u.calls) return 'no AI calls yet';
  const k = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
  const mins = u.seconds >= 60 ? `${Math.floor(u.seconds / 60)}m ${u.seconds % 60}s` : `${u.seconds}s`;
  return `${u.calls} AI calls · ${k(u.tokens)} tokens · ${mins}` +
    (u.cost ? ` · Claude ≈ $${u.cost.toFixed(2)} (API-price estimate)` : '');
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

function btn(label, fn, cls = '') {
  const b = document.createElement('button');
  b.textContent = label; if (cls) b.className = cls;
  b.onclick = async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } };
  return b;
}

function renderDetail(resetLog) {
  const t = state.tasks.find(x => x.id === selected);
  if (!t) { show('empty'); return; }
  $('dTitle').textContent = t.title;
  const peer = t.peer ? WHO[t.peer].name : '—';
  $('dMeta').innerHTML = `<span class="pill s-${t.status}">${STATUS[t.status]}</span>
    Round ${t.round || 0} · Peer: ${esc(peer)} · Builder: ${t.executor ? esc(WHO[t.executor].name) : '—'}
    ${t.wt ? ` · Branch <code>${esc(t.wt.branch)}</code>` : ''}
    <br>Usage: ${usageText(t.usage)}`;

  const a = $('dActions'); a.innerHTML = '';
  if (BUSY.includes(t.status)) a.append(btn('Stop', () => api.cancel(t.id), 'danger'));
  if (t.status === 'deadlock') {
    a.append(btn("Accept lead's plan", () => api.acceptLeadPlan(t.id), 'primary'));
    a.append(btn('One more round', () => api.extraRound(t.id)));
  }
  if (t.status === 'awaiting-build') {
    const sel = document.createElement('select');
    sel.innerHTML = ['sonnet', 'opus', 'gpt'].map(w => `<option value="${w}" ${t.executor === w ? 'selected' : ''}>Build with ${WHO[w].name}</option>`).join('');
    sel.onchange = () => api.setExecutor(t.id, sel.value);
    a.append(sel, btn('Approve & build', () => api.approveBuild(t.id), 'primary'));
  }
  if (t.status === 'interrupted') a.append(btn('Resume', () => api.resume(t.id), 'primary'));
  if (t.status === 'clash') {
    a.append(btn('Let AI fix the clash', () => api.fixClash(t.id), 'primary'));
    if (t.wt) a.append(btn('Open task folder', () => api.openPath(t.wt.dir)));
    a.append(btn('Reject', () => confirm('Throw away this task’s work?') && api.reject(t.id), 'danger'));
  }
  if (t.status === 'awaiting-merge') {
    if (t.wt) a.append(btn('Open task folder', () => api.openPath(t.wt.dir)));
    a.append(btn('Rework', () => api.rework(t.id, prompt('Optional note for the builder:') || '')));
    a.append(btn('Merge', () => api.merge(t.id), 'primary'));
    a.append(btn('Reject', () => confirm('Throw away this task’s work?') && api.reject(t.id), 'danger'));
  }
  if (['failed', 'cancelled'].includes(t.status)) a.append(btn('Retry', () => api.retry(t.id), 'primary'));
  if (!BUSY.includes(t.status)) a.append(btn('Delete', () => confirm('Delete this task (and its unmerged branch)?') && api.remove(t.id), 'ghost'));

  const req = `<div class="msg user"><div class="mh"><b>You</b><span class="kind">Request</span></div><div class="mb">${esc(t.request)}</div></div>`;
  $('thread').innerHTML = req + t.messages.map(m => {
    const w = WHO[m.who] || WHO.system;
    return `<div class="msg ${w.cls} k-${m.kind}">
      <div class="mh"><b>${w.name}</b>${w.tag && m.who === t.peer && m.who !== 'gpt' ? '<span class="tag">PEER</span>' : w.tag ? `<span class="tag">${w.tag}</span>` : ''}
        <span class="kind">${KIND[m.kind] ?? ''}</span><span class="time">${new Date(m.at).toLocaleTimeString()}</span></div>
      <div class="mb">${esc(m.text)}</div></div>`;
  }).join('') + (t.review && t.review.stat ? `<div class="msg system"><div class="mh"><b>Changes</b></div><div class="mb mono">${esc(t.review.stat)}</div></div>` : '');
  $('thread').scrollTop = $('thread').scrollHeight;

  if (resetLog) { $('log').textContent = t.log || ''; $('log').scrollTop = $('log').scrollHeight; }
}

// ---------- settings ----------
const FIELDS = [
  ['claudePath', 'Claude CLI path', 'blank = auto-detect'],
  ['codexPath', 'Codex CLI path', 'blank = auto-detect'],
  ['opusModel', 'Lead / heavy model (Claude)', 'e.g. opus'],
  ['sonnetModel', 'Small-task model (Claude)', 'e.g. sonnet'],
  ['codexModel', 'GPT model for Codex', 'blank = your Codex default'],
  ['peer', 'Peer critic', 'gpt or sonnet'],
  ['maxRounds', 'Max debate rounds', '3'],
  ['approveBeforeBuild', 'Ask me before building', 'true / false'],
  ['builderCommands', 'Builders can run commands (npm, tests)', 'true / false'],
  ['builderNetwork', 'Builders can use the internet (npm install)', 'true / false'],
  ['claudeSandbox', 'Lock Claude builders in the Windows sandbox', 'true / false'],
  ['keepInTray', 'Keep running in the tray when I close the window', 'true / false'],
  ['autoResume', 'Continue paused tasks when Council opens', 'true / false'],
  ['startWithWindows', 'Start Council (hidden) when Windows starts', 'true / false'],
  ['maxCallsPerTask', 'Max AI calls per task (usage safety)', '25'],
  ['localModel', 'Local model for the Local tab (Ollama / LM Studio)', 'e.g. qwen3 — blank = default'],
  ['localCmd', 'Custom command for the Local tab', 'blank = auto (lms chat / ollama run)'],
];
const BOOLS = ['approveBeforeBuild', 'builderCommands', 'builderNetwork', 'claudeSandbox', 'keepInTray', 'autoResume', 'startWithWindows'];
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
    s[el.dataset.k] = v;
  }
  state.settings = await api.saveSettings(s);
  refreshAgents();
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
  if (!text) return;
  try {
    const t = await api.newTask(text);
    $('taskText').value = '';
    if (!state.tasks.find(x => x.id === t.id)) state.tasks.unshift(t);
    select(t.id);
  } catch (e) { alert(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
};
$('settingsBtn').onclick = openSettings;
$('saveSettings').onclick = saveSettings;
$('closeSettings').onclick = () => show(selected ? 'detail' : 'empty');

api.on('task', t => {
  const i = state.tasks.findIndex(x => x.id === t.id);
  if (i >= 0) state.tasks[i] = t; else state.tasks.unshift(t);
  renderList();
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
  renderList();
  refreshProject();
  refreshAgents();
})();
