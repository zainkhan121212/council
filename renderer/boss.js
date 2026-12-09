// Projects on the left, the Boss chat in the middle, the live team map on the right,
// and the in-app update button. Runs after renderer.js and tabs.js.
(() => {
  const api = window.council;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const AG = {
    boss: { name: 'Boss', model: 'Sonnet chats, Opus plans', cls: 'claude', kind: 'claude' },
    opus: { name: 'Opus', model: 'Claude Opus', cls: 'claude', kind: 'claude' },
    sonnet: { name: 'Sonnet', model: 'Claude Sonnet', cls: 'sonnet', kind: 'claude' },
    claude: { name: 'Claude', model: 'Claude (its default model)', cls: 'claude', kind: 'claude', mapOnly: true },
    gpt: { name: 'GPT', model: 'GPT via Codex', cls: 'gpt', kind: 'codex' },
    local: { name: 'Qwen', model: 'Qwen 3.5 9B on this PC', cls: 'local', kind: 'local' },
  };
  const ACCOUNT = { claude: 'your Claude plan', sonnet: 'your Claude plan', gpt: 'your ChatGPT / Codex login', local: 'free, runs on your graphics card' };
  let list = [], cur = null, wanted = null; // wanted: the project a click is switching to

  // ---------- projects ----------
  async function load() {
    const r = await api.wsList();
    list = r.list || [];
    cur = list.find(w => w.id === r.active) || list[0] || null;
    if (cur && cur.id !== r.active) await api.wsSelect(cur.id);
    renderList();
    if (cur) await enter(cur, true);
    else { state.project = ''; state.wsName = ''; refreshProject(); renderChat(); renderMap(); $('newBtn').disabled = false; showNew(true); }
  }
  function renderList() {
    $('wsList').innerHTML = list.length ? list.map(w => {
      const run = w.plan && w.plan.run;
      const st = w.thinking ? 'working' : run ? (RUNST[run.status] || run.status).replace(/:.*/, '').toLowerCase() : w.plan ? (w.plan.status === 'approved' ? 'plan approved' : 'plan ready') : '';
      return `<div class="wsitem ${cur && cur.id === w.id ? 'sel' : ''}" data-id="${w.id}" title="${esc(w.folder || 'No folder yet')}">
        <span class="wsdot ${w.thinking ? 'live' : ''}"></span>
        <span class="wsname">${esc(w.name)}</span><span class="wsst">${esc(st)}</span>
        <span class="x" data-del="${w.id}" title="Remove from the list (files are kept)">×</span></div>`;
    }).join('') : '<div class="note">No projects yet. Press New project.</div>';
    for (const el of $('wsList').querySelectorAll('.wsitem')) {
      el.onclick = async e => {
        if (e.target.dataset.del) {
          const w = list.find(x => x.id === e.target.dataset.del);
          if (!confirm(`Remove "${w.name}" from the list? Its agents and tabs are closed; its folder and files are not touched.`)) return;
          Tabs.closeWs(w.id);
          await api.wsRemove(w.id); return load();
        }
        const w = list.find(x => x.id === el.dataset.id);
        // Compare with the project being switched TO (not the one still shown), so a quick
        // second click while the first switch is still loading is not ignored.
        if (!w || w.id === (wanted || (cur && cur.id))) return;
        wanted = w.id;
        try { await api.wsSelect(w.id); if (wanted === w.id) await enter(w); }
        finally { if (wanted === w.id) wanted = null; }
      };
    }
  }
  let entering = 0; // each switch gets a number; a slower, older switch stops once a newer one started
  async function enter(w, first) {
    const gen = ++entering;
    cur = w;
    state.project = w.folder || ''; state.wsName = w.name || ''; // the title shows the project's own name, not its folder's
    renderList(); renderChat(); renderMap(); renderPlan();
    await refreshProject();
    if (gen !== entering) return;
    if (!w.folder) $('homeSub').textContent = 'This project has no folder yet. Choose one on the left (or paste a path) before agents start work.';
    await Tabs.setWorkspace(w);
    if (gen !== entering) return;
    renderMap(); // drawn again now: before setWorkspace the tab list was still the previous project's
    if (!first) Tabs.flash && Tabs.flash(`Switched to ${w.name}`);
  }
  function showNew(on) { $('wsNew').classList.toggle('hidden', !on); if (on) { $('wsNewName').focus(); Motion.enter($('wsNew')); } }
  $('wsNewBtn').onclick = () => showNew($('wsNew').classList.contains('hidden'));
  async function create(pick) {
    const name = $('wsNewName').value.trim() || 'New project';
    const w = await api.wsCreate(name, pick);
    if (!w) return;
    $('wsNewName').value = ''; showNew(false);
    const r = await api.wsList(); list = r.list;
    await enter(list.find(x => x.id === w.id));
    $('bossInput').focus();
  }
  $('wsNewPick').onclick = () => create(true);
  $('wsNewNoFolder').onclick = () => create(false);
  $('wsNewName').onkeydown = e => { if (e.key === 'Enter') create(true); if (e.key === 'Escape') showNew(false); };

  // The folder box: the button opens the Windows picker; the text box takes a typed or pasted path.
  $('pickBtn').onclick = async () => {
    if (!cur) return showNew(true);
    const w = await api.wsFolder(cur.id);
    if (w) { Object.assign(cur, w); state.project = w.folder; refreshProject(); }
  };
  $('folderInput').onkeydown = async e => {
    if (e.key !== 'Enter' || !cur) return;
    const p = e.target.value.trim().replace(/^"|"$/g, '');
    const w = p && await api.wsSetFolder(cur.id, p);
    if (!w) { Tabs.flash && Tabs.flash('That is not a folder (or it does not exist). Paste the path of a folder.'); return; }
    e.target.value = ''; Object.assign(cur, w); state.project = w.folder; refreshProject();
  };

  // ---------- Boss chat ----------
  const WHO = { you: ['You', ''], boss: ['Boss', 'Claude Opus'], gpt: ['Reviewer', 'GPT'], system: ['Council', ''] };
  function md(s) {
    return esc(s).replace(/```[\w-]*\n([\s\S]*?)```/g, (_, c) => `<pre>${c}</pre>`)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/^(\s*)[-*] (.*)$/gm, '$1• $2').replace(/\n/g, '<br>');
  }
  let shown = 0;
  const live = {}; // ws id -> text the Boss (or GPT) has written so far
  api.on('bossLive', l => { live[l.ws] = l.text; if (cur && cur.id === l.ws) renderChat(); });
  function renderChat() {
    const th = $('bossThread');
    if (!cur) { th.innerHTML = '<div class="note">Create a project on the left to talk to the Boss.</div>'; shown = 0; return; }
    const msgs = cur.chat || [];
    const html = msgs.map((m, i) => {
      const [n, sub0] = WHO[m.who] || [m.who, ''];
      const sub = m.who !== 'boss' ? sub0 : m.by === 'sonnet' ? 'Claude Sonnet' : m.by === 'app' ? '' : sub0;
      return `<div class="bmsg ${m.who} ${i >= shown && shown ? 'rise' : ''}"><div class="bwho">${n}${sub ? `<span>${sub}</span>` : ''}</div><div class="btext">${md(m.text)}</div></div>`;
    }).join('') + (cur.thinking ? `<div class="bmsg thinking ${cur.thinking}"><div class="bwho">${cur.thinking === 'gpt' ? 'Reviewer<span>GPT</span>' : cur.thinking === 'plan' ? 'Boss<span>Claude Opus</span>' : 'Boss<span>Claude Sonnet</span>'}</div><div class="btext"><span class="dots"><i></i><i></i><i></i></span> ${cur.thinking === 'gpt' ? 'checking the plan' : cur.thinking === 'plan' ? 'reading the project and writing the plan' : 'thinking'}${live[cur.id] ? `<div class="livetext">${md(live[cur.id].slice(-1800))}</div>` : ''}</div></div>` : '');
    const atEnd = th.scrollHeight - th.scrollTop - th.clientHeight < 80;
    th.innerHTML = html;
    if (atEnd || msgs.length > shown) th.scrollTop = th.scrollHeight;
    shown = msgs.length;
    const b = $('bossSendBtn');
    b.disabled = false;
    b.textContent = cur.thinking ? 'Stop' : 'Send';
    b.classList.toggle('stop', !!cur.thinking);
    $('bossPlanBtn').disabled = !!cur.thinking;
    if (!cur.thinking) delete live[cur.id];
  }
  async function send(plan) {
    if (cur && cur.thinking) { $('bossSendBtn').disabled = true; await api.bossStop(cur.id); return; }
    const text = $('bossInput').value.trim();
    if ((!text && !plan) || !cur) return;
    $('bossInput').value = '';
    if (text) cur.chat.push({ who: 'you', text, at: Date.now() });
    cur.thinking = plan ? 'plan' : 'chat'; renderChat();
    await api.bossSend(cur.id, text, plan ? { plan: true } : {});
  }
  $('bossSendBtn').onclick = () => send(false);
  $('bossPlanBtn').onclick = () => send(true);
  $('bossInput').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!(cur && cur.thinking)) send(); } };

  // ---------- plan card ----------
  const PST = { waiting: 'waiting', starting: 'starting', working: 'working', merging: 'merging', merged: 'done', failed: 'failed', stopped: 'stopped', paused: 'paused' };
  const RUNST = { running: 'Team is working', blocked: 'Team is stuck', paused: 'Paused (Council was closed)', stopped: 'Stopped', reviewing: 'Final review…', checking: 'Testing before the merge…', ready: 'Ready: see Output', needswork: 'Needs work: see Output', merged: 'Merged', failed: 'Final review failed' };
  const agentOpts = sel => Object.keys(AG).filter(k => k !== 'boss' && !AG[k].mapOnly).map(k => `<option value="${k}" ${sel === k ? 'selected' : ''}>${AG[k].name}</option>`).join('');
  // "waits for truncate": which unfinished parts a waiting part needs first
  function waitText(p, x) {
    if (x.status !== 'waiting' || !p.run) return '';
    const left = (x.after || []).map(id => p.parts.find(q => q.id === id)).filter(q => q && q.status !== 'merged');
    return left.length ? `waits for ${left.map(q => q.title.split(/[ (]/)[0]).join(', ')}` : '';
  }
  function renderPlan() {
    const el = $('planCard'), p = cur && cur.plan;
    if (!p) { el.innerHTML = usageLine(); return; }
    const run = p.run, approved = !!run || p.status === 'done'; // an old plan approved before teams existed can still be started
    const head = run ? `<span class="pst run ${run.status}">${RUNST[run.status] || run.status}</span>`
      : `<span class="pst ${p.status}">${approved ? 'approved' : p.checked ? 'checked by Council' : p.agreed ? 'GPT agrees' : p.reviewedBy ? 'revised after GPT review' : 'draft'}</span>`;
    const rows = p.parts.map(x => {
      const st = x.status || '';
      // Redo also works on a part that is still working (an agent that got stuck): it stops it and starts over.
      const canRedo = run && ['failed', 'stopped', 'paused', 'merged', 'working', 'starting'].includes(st) && !['reviewing', 'checking', 'merged'].includes(run.status);
      const after = (x.after || []).length ? `<span class="after" title="Starts after: ${esc(x.after.join(', '))}">after ${x.after.length}</span>` : '';
      return `<div class="prow ${esc(st)}"><span class="diff ${esc(x.difficulty)}">${esc(x.difficulty)}</span>
        <span class="pname" title="${esc(x.goal)}${x.error ? `\n\nProblem: ${esc(x.error)}` : ''}${x.summary ? `\n\nDone: ${esc(x.summary)}` : ''}">${esc(x.title)}</span>${after}
        ${st ? `<span class="pstat ${esc(st)}">${esc(waitText(p, x) || PST[st] || st)}</span>` : ''}
        <select data-part="${esc(x.id)}" ${approved && !canRedo ? 'disabled' : ''}>${agentOpts(x.agent)}</select>
        ${canRedo ? `<button class="ghost small" data-redo="${esc(x.id)}" title="Run this part again with the agent picked on the left">Redo</button>` : ''}</div>`;
    }).join('');
    let ctl = '';
    if (!run && !approved) ctl = '<button id="planDiscard" class="ghost">Discard</button><button id="planApprove" class="primary">Approve and start</button>';
    else if (run && run.status === 'running') ctl = '<button id="teamStop" class="ghost">Stop team</button>';
    else if (run && run.status === 'checking') ctl = '<button id="checkStop" class="ghost">Stop the test</button>';
    else if (run && ['paused', 'stopped'].includes(run.status)) ctl = '<button id="planDiscard" class="ghost">Discard</button><button id="teamResume" class="primary">Resume team</button>';
    else if (run && run.status === 'ready') ctl = `<button id="openOutput" class="ghost">See Output</button><button id="teamMerge" class="primary">Merge into ${esc(run.baseBranch || 'main')}</button>`;
    else if (run && run.status === 'needswork') ctl = `<button id="planDiscard" class="ghost">Clear plan</button><button id="openOutput" class="ghost">See Output</button><button id="teamMerge" class="ghost warn">Merge anyway</button>`;
    else if (run && ['merged', 'failed', 'blocked'].includes(run.status)) ctl = `<button id="planDiscard" class="ghost">Clear plan</button>${run.status === 'blocked' ? '<button id="teamStop" class="ghost">Stop team</button>' : ''}`;
    el.innerHTML = `<div class="ptitle">${esc(p.summary || 'Team plan')} ${head}</div>
      <div class="parts">${rows}</div>
      ${ctl ? `<div class="row">${ctl}</div>` : ''}
      ${usageLine()}`;
    for (const sel of el.querySelectorAll('select')) sel.onchange = () => {
      if (!run) api.planPart(cur.id, sel.dataset.part, { agent: sel.value });
      if (sel.value === 'local') { const x = p.parts.find(q => q.id === sel.dataset.part); if (x && x.difficulty === 'hard') Tabs.flash && Tabs.flash('Qwen is a small model: a hard part may fail. Opus or GPT is safer.'); }
    };
    for (const btn of el.querySelectorAll('[data-redo]')) btn.onclick = async () => {
      const sel = el.querySelector(`select[data-part="${btn.dataset.redo}"]`);
      const part = p.parts.find(q => q.id === btn.dataset.redo) || {};
      if (['working', 'starting'].includes(part.status) && !confirm(`"${part.title}" is still being worked on. Redo stops that agent and starts the part again (its unfinished work is dropped). Continue?`)) return;
      const note = await askText(`Redo "${(p.parts.find(q => q.id === btn.dataset.redo) || {}).title || 'this part'}". Anything the agent should know this time? (optional)`, '', 'Redo');
      if (note === null) return;
      const r = await api.teamRedo(cur.id, btn.dataset.redo, sel.value, note);
      if (r && r.error) alert(r.error);
    };
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on('planApprove', approve);
    on('planDiscard', () => { if (!run || confirm('Clear this plan? Work already merged into the team branch stays in git.')) api.planDiscard(cur.id); });
    on('teamStop', () => { if (confirm('Stop all agents of this team? You can resume later.')) api.teamStop(cur.id); });
    on('checkStop', () => api.teamStop(cur.id)); // nothing is lost: the result stays as it was reviewed
    on('teamResume', () => api.teamResume(cur.id));
    on('openOutput', () => Tabs.activate('output'));
    on('teamMerge', mergeTeam);
  }
  async function approve() {
    const b = $('planApprove'); if (b) { b.disabled = true; b.textContent = 'Starting…'; }
    const r = await api.planApprove(cur.id);
    if (r && r.error) {
      if (r.needGit && confirm(`${r.error}\n\nInit git in ${cur.folder} now (commits the current files)?`)) {
        let ok = true; try { await api.initGit(); } catch (e) { ok = false; alert(e.message); }
        await refreshProject();
        if (ok) { const r2 = await api.planApprove(cur.id); if (r2 && r2.error) alert(r2.error); }
      } else if (!r.needGit) alert(r.error);
      renderPlan();
    }
  }
  async function mergeTeam() {
    const id = cur.id, run = cur.plan.run, o = cur.plan.output || {}; // testing can take minutes: you may look at another project meanwhile
    const anyway = run.status === 'needswork';
    if (anyway ? !confirm(`This result is NOT ready: ${(o.problems || ['it was not approved']).join(' and ')}.\n\nMerge it into "${run.baseBranch}" anyway?`)
      : !confirm(`Merge the team's work into "${run.baseBranch}"?`)) return;
    let r = await api.teamMerge(id, anyway);
    if (r && r.needForce) { // e.g. your project changed and has no tests
      if (!confirm(`${r.error}\n\nMerge anyway?`)) return;
      r = await api.teamMerge(id, true);
    }
    if (r && r.error) alert(`Could not merge: ${r.error}`); else { Tabs.flash && Tabs.flash('Merged.'); refreshProject(); }
  }
  function usageLine() {
    const u = (cur && cur.usage) || {};
    const parts = Object.entries(u).map(([k, v]) => `${(AG[k] || { name: k }).name} ${(v.tokens / 1000).toFixed(1)}k`);
    return parts.length ? `<div class="note uline">Boss chat so far: ${parts.join(' · ')} tokens</div>` : '';
  }

  // ---------- live team map ----------
  const NS = 'http://www.w3.org/2000/svg';
  const view = { x: -340, y: -20, w: 680, h: 460 };
  let nodes = [];
  function layout() {
    const p = cur && cur.plan;
    const items = p ? p.parts.map(x => ({ id: x.id, agent: x.agent, title: x.title, part: x, status: x.status || (p.run ? 'waiting' : p.status) }))
      // only this project's tabs: while switching, the tab bar can still hold the previous project's
      : Tabs.list().filter(t => cur && t.ws === cur.id).map(t => ({ id: t.id, agent: t.kind === 'codex' ? 'gpt' : t.kind === 'local' ? 'local' : t.kind === 'claude' ? (t.model === 'sonnet' ? 'sonnet' : t.model === 'opus' ? 'opus' : 'claude') : 'shell', title: t.title, tab: t }));
    const n = items.length, cols = Math.min(n, 3), gapX = 240, gapY = 170;
    nodes = [{ id: 'boss', agent: 'boss', title: cur ? cur.name : 'Boss', x: 0, y: 40, boss: true }];
    items.forEach((it, i) => {
      const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols), col = i % cols;
      nodes.push({ ...it, x: (col - (inRow - 1) / 2) * gapX, y: 230 + row * gapY });
    });
  }
  function svg(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
  function icon(g, agent) {
    if (agent === 'boss' || agent === 'opus' || agent === 'sonnet' || agent === 'claude') { // Claude: a small asterisk burst
      for (let i = 0; i < 6; i++) svg('line', { x1: 0, y1: -9, x2: 0, y2: 9, transform: `rotate(${i * 30})`, class: 'glyph' }, g);
    } else if (agent === 'gpt') { // GPT: a hexagon knot
      svg('polygon', { points: [0, 1, 2, 3, 4, 5].map(i => `${9 * Math.cos(Math.PI / 3 * i + Math.PI / 6)},${9 * Math.sin(Math.PI / 3 * i + Math.PI / 6)}`).join(' '), class: 'glyph fill0' }, g);
      svg('circle', { r: 3.2, class: 'glyph fill0' }, g);
    } else if (agent === 'local') { // local model: a chip
      svg('rect', { x: -7, y: -7, width: 14, height: 14, rx: 2, class: 'glyph fill0' }, g);
      for (const d of [-4, 0, 4]) { svg('line', { x1: d, y1: -10, x2: d, y2: -7, class: 'glyph' }, g); svg('line', { x1: d, y1: 7, x2: d, y2: 10, class: 'glyph' }, g); }
    } else { svg('text', { y: 4, 'text-anchor': 'middle', class: 'glyphtext' }, g).textContent = '>_'; }
  }
  function renderMap() {
    const s = $('teamMap');
    s.innerHTML = '';
    layout();
    const defs = svg('defs', {}, s);
    const f = svg('filter', { id: 'glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    svg('feGaussianBlur', { stdDeviation: 6, result: 'b' }, f);
    const m = svg('feMerge', {}, f); svg('feMergeNode', { in: 'b' }, m); svg('feMergeNode', { in: 'SourceGraphic' }, m);
    const boss = nodes[0];
    const working = !!(cur && cur.thinking);
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    for (const nd of nodes.slice(1)) for (const aid of ((nd.part && nd.part.after) || [])) { // "starts after" links between parts
      const o = byId[aid]; if (!o) continue;
      svg('path', { d: `M${o.x},${o.y + 30} C${o.x},${o.y + 90} ${nd.x},${nd.y - 90} ${nd.x},${nd.y - 30}`, class: 'after' }, s);
    }
    for (const nd of nodes.slice(1)) { // arrows: a soft arc from the Boss to each agent, with work flowing down it
      const mx = (boss.x + nd.x) / 2, d = `M${boss.x},${boss.y + 34} C${boss.x},${boss.y + 110} ${nd.x},${nd.y - 110} ${nd.x},${nd.y - 34}`;
      svg('path', { d, class: `edge ${AG[nd.agent] ? AG[nd.agent].cls : 'shell'}` }, s);
      svg('path', { d, class: `flow ${AG[nd.agent] ? AG[nd.agent].cls : 'shell'} ${['working', 'starting', 'merging'].includes(nd.status) || nd.tab ? 'on' : ''}`, style: `animation-delay:${(mx % 7) * -0.13}s` }, s);
    }
    nodes.forEach((nd, i) => {
      const a = AG[nd.agent] || { name: 'Shell', model: 'terminal', cls: 'shell' };
      const needs = nd.tab ? nd.tab.needs : nd.part && Tabs.list().some(t => t.ws === (cur && cur.id) && t.part === nd.part.id && t.needs);
      const g = svg('g', { class: `node ${a.cls} ${nd.boss ? 'boss' : ''} ${nd.boss && working ? 'busy' : ''} st-${nd.status || 'idle'} ${needs ? 'needs' : ''}`, transform: `translate(${nd.x},${nd.y})`, tabindex: 0, 'data-id': nd.id }, s);
      g.style.animationDelay = `${i * 0.06}s`;
      svg('circle', { r: nd.boss ? 46 : 36, class: 'halo' }, g).style.animationDelay = `${i * -0.7}s`;
      svg('circle', { r: nd.boss ? 34 : 26, class: 'core' }, g);
      const ig = svg('g', { class: 'ico', transform: nd.boss ? 'scale(1.4)' : '' }, g); icon(ig, nd.agent);
      const t1 = svg('text', { y: (nd.boss ? 34 : 26) + 20, 'text-anchor': 'middle', class: 'lbl' }, g);
      t1.textContent = nd.boss ? `Boss · ${a.model}` : nd.title.length > 26 ? nd.title.slice(0, 25) + '…' : nd.title;
      const t2 = svg('text', { y: (nd.boss ? 34 : 26) + 36, 'text-anchor': 'middle', class: 'sub' }, g);
      t2.textContent = nd.boss ? (working ? (cur.thinking === 'gpt' ? 'GPT is reviewing the plan' : cur.thinking === 'plan' ? 'writing the plan…' : 'thinking…') : cur && cur.plan && cur.plan.run ? (RUNST[cur.plan.run.status] || cur.name) : cur ? cur.name : '')
        : needs ? `${a.name} · needs your OK` : `${a.name}${nd.part ? ` · ${nd.part.status ? waitText(cur.plan, nd.part) || PST[nd.part.status] || nd.part.status : nd.part.difficulty}` : ''}`;
      g.onmouseenter = e => tip(nd, a, e); g.onmousemove = e => tip(nd, a, e); g.onmouseleave = () => $('mapTip').classList.add('hidden');
      g.onclick = () => openNode(nd, a);
      g.onkeydown = e => { if (e.key === 'Enter') openNode(nd, a); };
    });
    applyView();
  }
  function tip(nd, a, e) {
    const el = $('mapTip'), r = $('mapWrap').getBoundingClientRect();
    const p = nd.part;
    el.innerHTML = nd.boss ? `<b>Boss</b> · ${a.model}<br>Plans the team, checks the work, merges at the end.<br><span>Uses ${ACCOUNT.claude}</span>`
      : `<b>${esc(nd.title)}</b> · ${a.name} (${a.model})${p ? `<br>${esc(p.goal)}<br><span>Files: ${esc(p.files.join(', ') || 'not set')}</span><br><span>Why ${a.name}: ${esc(p.why)}</span>` : ''}<br><span>Uses ${ACCOUNT[nd.agent] || 'nothing (a plain terminal)'}</span><br><i>Click to open its tab</i>`;
    el.style.left = `${Math.min(r.width - 260, e.clientX - r.left + 14)}px`; el.style.top = `${e.clientY - r.top + 14}px`;
    el.classList.remove('hidden');
  }
  function openNode(nd, a) {
    if (nd.boss) { $('bossInput').focus(); return; }
    if (nd.tab) return Tabs.activate(nd.tab.id);
    const run = cur && cur.plan && cur.plan.run;
    if (run) { // the team runs it: jump to its tab if it has one
      const t = [...Tabs.list()].reverse().find(x => x.ws === cur.id && x.part === nd.id); // newest try of this project's part
      if (t) return Tabs.activate(t.id);
      Tabs.flash && Tabs.flash(nd.part && nd.part.status === 'waiting' ? 'This part has not started yet: it waits for the parts before it.' : 'This part has no open tab right now.');
      return;
    }
    Tabs.openFor(nd.id, a.kind || 'pwsh', `${a.name} · ${nd.title}`.slice(0, 40), nd.agent === 'sonnet' ? 'sonnet' : nd.agent === 'opus' ? 'opus' : undefined);
  }
  // zoom with the wheel (towards the pointer), drag to move; both ease, never jump
  function applyView() { $('teamMap').setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`); }
  const wrap = $('mapWrap');
  wrap.addEventListener('wheel', e => {
    e.preventDefault();
    const r = wrap.getBoundingClientRect(), k = Math.exp(e.deltaY * 0.0012);
    const nw = Math.min(2400, Math.max(300, view.w * k)), nh = nw * view.h / view.w;
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    view.x += (view.w - nw) * px; view.y += (view.h - nh) * py; view.w = nw; view.h = nh; applyView();
  }, { passive: false });
  let drag = null;
  wrap.addEventListener('pointerdown', e => { if (e.target.closest('.node')) return; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; wrap.setPointerCapture(e.pointerId); wrap.classList.add('drag'); });
  wrap.addEventListener('pointermove', e => {
    if (!drag) return; const r = wrap.getBoundingClientRect();
    view.x = drag.vx - (e.clientX - drag.x) * view.w / r.width; view.y = drag.vy - (e.clientY - drag.y) * view.h / r.height; applyView();
  });
  wrap.addEventListener('pointerup', () => { drag = null; wrap.classList.remove('drag'); });
  wrap.addEventListener('dblclick', () => { Object.assign(view, { x: -340, y: -20, w: 680, h: 460 }); applyView(); });
  new ResizeObserver(() => { const r = wrap.getBoundingClientRect(); if (r.width) { view.h = view.w * r.height / r.width; applyView(); } }).observe(wrap);

  // ---------- live updates ----------
  api.on('ws', w => {
    const i = list.findIndex(x => x.id === w.id);
    if (i >= 0) list[i] = w; else list.unshift(w);
    if (cur && cur.id === w.id) { cur = w; if (w.name && state.wsName !== w.name) { state.wsName = w.name; $('homeTitle').textContent = $('homeTitle').title = w.name; } renderChat(); renderPlan(); renderMap(); if (Tabs.active === 'output' && window.renderOutput) window.renderOutput(); Tabs.refresh && Tabs.refresh(); }
    renderList();
  });
  setInterval(() => { if (cur && !cur.plan && Tabs.active === 'council') renderMap(); }, 4000); // open tabs appear on the map
  window.addEventListener('council:needs', () => renderMap());
  api.on('team:output', p => { if (cur && p.ws === cur.id) { Tabs.refresh && Tabs.refresh(); Tabs.flash && Tabs.flash('The team is done: open the Output tab.'); } });

  // ---------- Output tab: what the team built, who built which part, the reviews ----------
  window.councilOutput = () => !!(cur && cur.plan && cur.plan.output);
  window.renderOutput = () => {
    const el = $('outputPane'), p = cur && cur.plan, o = p && p.output;
    if (!o) { el.innerHTML = '<div class="note">Nothing finished yet.</div>'; return; }
    const run = p.run || {};
    el.innerHTML = `<div class="outwrap">
      <h2>${esc(p.summary || 'Team result')} <span class="verdict ${o.ready ? 'ok' : 'bad'}">${o.ready ? 'Ready' : 'Needs work'}</span></h2>
      <div class="note">Branch <code>${esc(run.branch || '')}</code> · made from <code>${esc(run.baseBranch || '')}</code>${run.finishedAt ? ` · finished ${new Date(run.finishedAt).toLocaleTimeString()}` : ''}</div>
      ${run.status === 'ready' ? `<div class="row"><button id="outMerge" class="primary">Merge into ${esc(run.baseBranch || 'main')}</button></div>`
        : run.status === 'needswork' ? `<div class="note bad">Not ready: ${esc((o.problems || []).join(' and ') || 'it was not approved')}. Use "Redo" on a part in the plan card, or merge anyway.</div><div class="row"><button id="outMerge" class="ghost warn">Merge anyway</button></div>`
        : run.status === 'checking' ? '<div class="note">Your project changed since the team started. Council is testing both together before merging…</div>'
        : run.status === 'merged' ? `<div class="note">Merged${o.mergedAnyway ? ` (${esc(o.mergedAnyway === true ? 'although it needed work' : o.mergedAnyway)})` : ''}.</div>` : ''}
      ${o.reviews.map(r => `<section class="review"><h3>${esc(r.by)}</h3><div>${md(r.text)}</div></section>`).join('')}
      ${o.diffCut && o.diffCut.length ? `<div class="note">The change was too big to send whole. The reviewer saw these files only by name (it could open them): ${esc(o.diffCut.join(', '))}</div>` : ''}
      ${o.tests ? `<section><h3>Tests: <span class="${o.tests.ok ? 'ok' : 'bad'}">${o.tests.notRun ? 'not run' : o.tests.ok ? 'pass' : 'fail'}</span></h3><pre>${esc(o.tests.tail)}</pre></section>` : '<section><h3>Tests</h3><div class="note">This project has no "npm test".</div></section>'}
      <section><h3>Who built what</h3>${o.parts.map(x => `<div class="who"><span class="wdot ${(AG[x.agent] || {}).cls || ''}"></span><b>${esc(x.title)}</b> — ${esc(x.model)}${x.summary ? `<div class="note">${esc(x.summary)}</div>` : ''}</div>`).join('')}</section>
      <section><h3>Files changed</h3><pre>${esc(o.files || '')}</pre></section></div>`;
    const m = $('outMerge'); if (m) m.onclick = mergeTeam;
  };

  // ---------- token gauge: one ring per model, today's use ----------
  const GCOL = { opus: '#d9774f', sonnet: '#8197e8', gpt: '#2fb27b', local: '#9a8ad8' };
  const GNAME = { opus: 'Opus', sonnet: 'Sonnet', gpt: 'GPT', local: 'Qwen' };
  const GSCALE = { opus: 3e6, sonnet: 3e6, gpt: 2e6, local: 2e6 }; // a full ring; only a rough guide
  const fmt = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0);
  let usage = null;
  async function refreshGauge() {
    try { usage = await api.usage(); } catch { return; }
    if (!usage) return;
    const sv = $('gaugeSvg'); sv.innerHTML = '';
    const keys = ['opus', 'sonnet', 'gpt', 'local'];
    keys.forEach((k, i) => {
      const cx = 20 + i * 40, r = 12.5, c = 2 * Math.PI * r;
      const m = usage.models[k] || {};
      let frac = Math.min(1, (m.tokens || 0) / GSCALE[k]);
      if (k === 'gpt' && usage.gptLimits && usage.gptLimits.fiveHour) frac = Math.min(1, (usage.gptLimits.fiveHour.usedPercent || 0) / 100);
      const col = frac > 0.85 ? '#e5646a' : frac > 0.6 ? '#d9a548' : GCOL[k];
      svg('circle', { cx, cy: 16, r, class: 'gtrack' }, sv);
      const arc = svg('circle', { cx, cy: 16, r, class: 'garc', stroke: col, 'stroke-dasharray': `${c * frac} ${c}`, transform: `rotate(-90 ${cx} 16)` }, sv);
      arc.style.transition = 'stroke-dasharray .8s ease';
      svg('text', { x: cx, y: 19, 'text-anchor': 'middle', class: 'gval' }, sv).textContent = k === 'gpt' && usage.gptLimits && usage.gptLimits.fiveHour ? `${Math.round(usage.gptLimits.fiveHour.usedPercent)}%` : fmt(m.tokens);
      svg('text', { x: cx, y: 39, 'text-anchor': 'middle', class: 'glbl' }, sv).textContent = GNAME[k];
    });
  }
  function gaugeTip() {
    if (!usage) return '';
    const row = k => { const m = usage.models[k] || {}; return `<div><span class="wdot" style="background:${GCOL[k]}"></span><b>${GNAME[k]}</b> ${fmt(m.tokens)} tokens today${m.cached ? ` <span class="note">(+${fmt(m.cached)} re-read from cache, cheap)</span>` : ''}</div>`; };
    const L = usage.gptLimits, when = t => t ? new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '?';
    return `<div class="gt-h">Token use today</div>${['opus', 'sonnet', 'gpt', 'local'].map(row).join('')}
      ${L ? `<div class="gt-h">GPT plan limits</div>
        ${L.fiveHour ? `<div>5-hour window: <b>${Math.round(L.fiveHour.usedPercent)}%</b> used${L.fiveHour.reset ? ' (it has reset)' : `, resets ${when(L.fiveHour.resetsAt)}`}</div>` : ''}
        ${L.weekly ? `<div>Weekly: <b>${Math.round(L.weekly.usedPercent)}%</b> used${L.weekly.reset ? ' (it has reset)' : `, resets ${when(L.weekly.resetsAt)}`}</div>` : ''}` : ''}
      <div class="note">Claude limits are not in its logs: see claude.ai → Settings → Usage. Qwen is free.</div>`;
  }
  const gEl = $('gauge');
  gEl.onmouseenter = gEl.onfocus = () => { $('gaugeTip').innerHTML = gaugeTip(); $('gaugeTip').classList.remove('hidden'); };
  gEl.onmouseleave = gEl.onblur = () => $('gaugeTip').classList.add('hidden');
  refreshGauge(); setInterval(refreshGauge, 60000);

  // ---------- after a reload: show team agents that are still running ----------
  async function reattach() {
    for (const t of await api.pty.alive()) if (t.part && t.ws) Tabs.attach({ id: t.id, ws: t.ws, part: t.part, kind: t.kind, model: t.model, title: t.title || `Agent · ${t.part}` }, false);
  }

  // ---------- updates: a newer Council is offered here, one click installs and restarts ----------
  async function checkUpdate() {
    const u = await api.updateCheck();
    const b = $('updateBtn');
    if (!u) { b.classList.add('hidden'); return; }
    b.textContent = `Update to ${u.version}`;
    b.classList.remove('hidden');
    b.onclick = async () => {
      const busy = (window.councilBusyCount && window.councilBusyCount()) || 0;
      if (!confirm(`Install Council ${u.version} now? (You have ${u.current}.)\n\nCouncil closes, updates, and opens again by itself.${busy ? `\n${busy} task(s) are working; they pause and continue after the update.` : ''}`)) return;
      Tabs.persist(); b.textContent = 'Updating…'; b.disabled = true;
      setTimeout(() => api.updateInstall(u.file), 1700); // let open tabs save first
    };
  }
  checkUpdate(); setInterval(checkUpdate, 5 * 60 * 1000);

  load().then(reattach);
})();
