// Tabs: the Council tab plus any number of terminal tabs (Claude, GPT, local model,
// PowerShell, Git Bash). Also the command palette, "send to many" bar, selection hand-off,
// keyboard shortcuts, and the Start list on the home screen.
window.Tabs = (() => {
  const api = window.council;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const KINDS = {
    claude: { label: 'Claude', cls: 'claude', desc: 'Claude Code in a terminal' },
    codex: { label: 'GPT', cls: 'gpt', desc: 'OpenAI Codex in a terminal' },
    local: { label: 'Local model', cls: 'local', desc: 'Qwen or another model on your graphics card' },
    pwsh: { label: 'PowerShell', cls: 'shell', desc: 'Plain PowerShell' },
    bash: { label: 'Bash', cls: 'shell', desc: 'Git Bash' },
  };
  const THEME = {
    background: '#00000000', foreground: '#e4e4e7', cursor: '#e4e4e7', cursorAccent: '#0a0b0e',
    selectionBackground: '#ffffff30', black: '#1b1d23', red: '#e5646a', green: '#3fbf88', yellow: '#d9a548',
    blue: '#7f9bd6', magenta: '#b39ddb', cyan: '#5fb8c9', white: '#d4d4d8', brightBlack: '#5c6170',
    brightRed: '#f08080', brightGreen: '#6fd6a5', brightYellow: '#e8c071', brightBlue: '#9fb5e6',
    brightMagenta: '#cbb8ea', brightCyan: '#8fd0dc', brightWhite: '#ffffff',
  };

  const allTabs = [];       // every open tab in every project: { id, kind, title, ws, term, fit, el, alive, unread }
  let tabs = [];            // the tabs of the project you are looking at
  let ws = { id: '', folder: '' };
  const restored = new Set(); // projects whose saved tabs were reopened this session
  const counters = {};
  function syncView() { tabs = allTabs.filter(t => t.ws === ws.id); for (const t of allTabs) if (t.ws !== ws.id) t.el.classList.add('hidden'); }
  let active = 'council';
  let seq = 0;

  // ---------- frequency of use: what you use most comes first ----------
  const uses = JSON.parse(localStorage.getItem('council.uses') || '{}');
  function bump(key) { uses[key] = (uses[key] || 0) + 1; localStorage.setItem('council.uses', JSON.stringify(uses)); }
  const byUse = list => list.map((c, i) => ({ c, i })).sort((a, b) => (uses[b.c.key] || 0) - (uses[a.c.key] || 0) || a.i - b.i).map(x => x.c);

  // ---------- tab bar, with one ink line that slides between tabs ----------
  const ink = $('tabInk');
  const edge = { l: 0, r: 0 };
  const drawInk = () => { ink.style.transform = `translateX(${edge.l}px)`; ink.style.width = `${Math.max(2, edge.r - edge.l)}px`; };
  const inkL = Motion.spring(x => { edge.l = x; drawInk(); });
  const inkR = Motion.spring(x => { edge.r = x; drawInk(); });
  function moveInk() {
    const el = $('tabs').querySelector('.tab.on');
    if (!el) return;
    const l = el.offsetLeft + 10, r = el.offsetLeft + el.offsetWidth - 10;
    const goingRight = inkL.x !== null && l > inkL.target;
    // The leading edge is stiff and the trailing edge lags: the line stretches toward the
    // new tab, then the tail catches up with a small overshoot (squash/stretch + follow-through).
    // Springs retarget mid-flight, so fast tab switching never queues up animations.
    Object.assign(inkL, goingRight ? { k: 240, d: 25 } : { k: 720, d: 46 });
    Object.assign(inkR, goingRight ? { k: 720, d: 46 } : { k: 240, d: 25 });
    inkL.set(l); inkR.set(r);
    const t = tabs.find(x => x.id === active);
    ink.className = `ink ${t ? KINDS[t.kind].cls : ''}`;
  }

  function renderBar() {
    const busy = (window.councilBusyCount && window.councilBusyCount()) || 0;
    $('tabs').innerHTML = `<button class="tab council ${active === 'council' ? 'on' : ''}" data-id="council" role="tab">
        <span class="tdot council"></span>Home${busy ? `<span class="badge" title="${busy} task(s) working">${busy}</span>` : ''}</button>` +
      (window.councilOutput && window.councilOutput() ? `<button class="tab output ${active === 'output' ? 'on' : ''}" data-id="output" role="tab"><span class="tdot output"></span>Output</button>` : '') +
      tabs.map(t => `<button class="tab ${KINDS[t.kind].cls} ${active === t.id ? 'on' : ''} ${t.alive ? '' : 'dead'}" data-id="${t.id}" role="tab" title="${esc(KINDS[t.kind].desc)}">
        <span class="tdot ${KINDS[t.kind].cls} ${t.unread ? 'unread' : ''} ${t.needs ? 'needs' : ''}" data-dot="${t.id}"></span>${esc(t.title)}
        <span class="x" data-close="${t.id}" title="Close (Ctrl+Shift+W)">×</span></button>`).join('');
    for (const b of $('tabs').querySelectorAll('.tab')) {
      b.onclick = e => {
        if (e.target.dataset.close) { close(e.target.dataset.close); e.stopPropagation(); return; }
        activate(b.dataset.id);
      };
      b.onauxclick = e => { if (e.button === 1 && !['council', 'output'].includes(b.dataset.id)) close(b.dataset.id); };
    }
    moveInk();
    renderSideList();
    renderTargets();
  }

  function renderSideList() {
    const el = $('termList');
    if (!tabs.length) { el.innerHTML = '<div class="note">None open. Press + or Ctrl+Shift+T.</div>'; return; }
    el.innerHTML = tabs.map(t => `<div class="titem ${active === t.id ? 'sel' : ''}" data-id="${t.id}">
      <span class="tdot ${KINDS[t.kind].cls} ${t.unread ? 'unread' : ''}"></span><span>${esc(t.title)}</span>
      <span class="tstate">${t.alive ? 'running' : t.record ? 'record' : t.sleeping ? 'saved' : 'exited'}</span></div>`).join('');
    for (const r of el.querySelectorAll('.titem')) r.onclick = () => activate(r.dataset.id);
  }

  function activate(id) {
    if (id === 'output' && !(window.councilOutput && window.councilOutput())) id = 'council';
    if (!['council', 'output'].includes(id) && !tabs.find(t => t.id === id)) id = 'council';
    const changed = id !== active;
    active = id;
    $('councilPane').classList.toggle('hidden', id !== 'council');
    $('outputPane').classList.toggle('hidden', id !== 'output');
    $('termPane').classList.toggle('hidden', id === 'council' || id === 'output');
    if (id === 'output' && window.renderOutput) window.renderOutput();
    for (const t of tabs) t.el.classList.toggle('hidden', t.id !== id);
    if (changed) Motion.enter(id === 'council' ? $('councilPane') : id === 'output' ? $('outputPane') : $('termPane'));
    const t = tabs.find(x => x.id === id);
    if (t) { t.unread = false; requestAnimationFrame(() => { fitTab(t); t.term.focus(); if (t.sleeping) start(t); }); }
    renderBar();
  }

  function fitTab(t) {
    try { t.fit.fit(); api.pty.resize(t.id, t.term.cols, t.term.rows); } catch {}
  }

  // ---------- terminals ----------
  async function open(kind, o = {}) {
    if (!o.restore) bump(`open:${kind}`);
    counters[kind] = (counters[kind] || 0) + 1;
    const id = `t${++seq}`;
    const el = document.createElement('div');
    el.className = 'termhost';
    $('termHosts').appendChild(el);
    const term = new Terminal({
      theme: THEME, allowTransparency: true, cursorBlink: true, fontSize: 13, lineHeight: 1.15,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace', scrollback: 8000,
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(el);
    const n = counters[kind];
    const sameKind = allTabs.filter(x => x.ws === ws.id && x.kind === kind).length;
    const t = { id, kind, ws: ws.id, cwd: ws.folder, part: o.part || '', resume: !!o.resume, model: o.model || '', record: !!o.record,
      title: o.title || (sameKind ? `${KINDS[kind].label} ${sameKind + 1}` : KINDS[kind].label), term, fit, el, alive: false, unread: false };
    allTabs.push(t); syncView();
    if (o.text) { // what this tab showed last time, so you can read back
      term.write(o.text.replace(/\n/g, '\r\n'));
      term.writeln(`\r\n\x1b[2m── reopened ${new Date().toLocaleString()}${o.resume ? ', continuing the last conversation' : ''} ──\x1b[0m`);
    }
    term.onData(d => {
      if (t.alive) api.pty.write(id, d);
      else if (d === '\r' && !t.record) restart(t); // Enter restarts an exited tab (not a team agent's record)
    });
    term.attachCustomKeyEventHandler(e => {
      if (isShortcut(e)) return false; // app shortcuts go to the app, not the shell
      if (e.type === 'keydown' && e.ctrlKey && !e.altKey) {
        const k = e.key.toLowerCase();
        // Ctrl+C copies when text is selected (otherwise it still stops the running program)
        if (k === 'c' && (e.shiftKey || term.hasSelection())) {
          if (term.hasSelection()) navigator.clipboard.writeText(term.getSelection());
          term.clearSelection(); e.preventDefault(); return false;
        }
        if (k === 'v') return false; // let the browser paste into the terminal
      }
      return true;
    });
    if (o.background) { el.classList.add('hidden'); renderBar(); } else activate(id);
    if (o.record) { // a team agent's tab from before: only its text. Council itself restarts team agents
      term.writeln('\x1b[2mA team agent worked here before Council restarted. This tab only shows what it printed; it does not run anything. Council resumes team agents itself (see the plan card), so you can close this tab.\x1b[0m');
      renderBar();
    } else if (o.lazy) { // a saved tab: it starts only when you open it, so reopening Council starts nothing by itself
      t.sleeping = true;
      term.writeln('[2mSaved tab. It starts again when you open it (or press Enter).[0m');
      renderBar();
    } else await start(t);
    persist();
    return t;
  }

  // ---------- projects: each keeps its own tabs ----------
  let persistT = null, dirty = false;
  setInterval(() => { if (dirty) { dirty = false; persist(); } }, 30000);
  window.addEventListener('beforeunload', () => persist(true)); // quitting: save which tabs are open right now
  const savedWs = new Set(); // projects whose tab list was saved before (so an emptied list is saved too)
  // now: save at once (a tab was opened or closed, or Council is closing); otherwise a moment later.
  function persist(now) {
    clearTimeout(persistT);
    const run = () => {
      const byWs = {};
      for (const t of allTabs) (byWs[t.ws] || (byWs[t.ws] = [])).push({ kind: t.kind, model: t.model || '', title: t.title, part: t.part, team: !!(t.team || t.record), text: screenTail(t, 300).replace(/\s+$/, '') + '\n' });
      for (const id of new Set([...Object.keys(byWs), ...savedWs, ws.id])) if (id) { savedWs.add(id); api.wsTabs(id, byWs[id] || []); }
    };
    if (now === true) run(); else persistT = setTimeout(run, 1500);
  }
  async function setWorkspace(w) {
    if (dirty) { dirty = false; persist(); }
    ws = { id: w.id, folder: w.folder || '' };
    syncView();
    if (!restored.has(w.id)) {
      restored.add(w.id);
      if (!tabs.length) for (const s of (w.tabs || [])) {
        if (!KINDS[s.kind]) continue;
        // A team agent's tab (it has a part) never restarts as a plain Claude/Codex in the project folder.
        const team = !!(s.team || s.part);
        await open(s.kind, { title: s.title, model: s.model || '', text: s.text, part: s.part, resume: !team && (s.kind === 'claude' || s.kind === 'codex'), background: true, restore: true, lazy: !team, record: team });
      }
    }
    activate(active !== 'council' && tabs.find(t => t.id === active) ? active : 'council');
  }
  function openFor(part, kind, title, model) { // used by the team map: jump to (or open) the tab working on a part
    const t = [...tabs].reverse().find(x => x.part === part);
    if (t) { activate(t.id); return t; }
    return open(kind, { part, title, model });
  }
  // A team agent Council started in the main process: show it in a tab (its earlier output included).
  async function attach({ id, ws: wsId, part, kind, title, model }, show) {
    if (allTabs.find(t => t.id === id)) return;
    for (const old of allTabs.filter(t => t.part === part && t.ws === wsId && !t.alive)) close(old.id); // an earlier try of the same part
    const el = document.createElement('div');
    el.className = 'termhost hidden';
    $('termHosts').appendChild(el);
    const term = new Terminal({ theme: THEME, allowTransparency: true, cursorBlink: true, fontSize: 13, lineHeight: 1.15,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace', scrollback: 8000 });
    const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(el);
    const t = { id, kind, ws: wsId, part, title, model: model || '', term, fit, el, alive: true, unread: true, auto: true, team: true };
    allTabs.push(t); syncView();
    term.onData(d => { if (t.alive) api.pty.write(id, d); });
    term.attachCustomKeyEventHandler(e => !isShortcut(e));
    t.waiting = []; // output that arrives while the earlier output is being fetched
    const back = await api.pty.snapshot(id).catch(() => null);
    if (back) draw(t, back.data, back.version);
    for (const c of t.waiting) if (!back || c.version > back.version) draw(t, c.data, c.version);
    t.waiting = null;
    if (show && wsId === ws.id) activate(id); else renderBar();
    setTimeout(() => { checkSetup(t); checkNeeds(t); }, 400);
  }
  api.on('team:tab', p => attach(p, false));

  async function start(t) {
    if (t.record) return; // a team agent's old tab: nothing to run
    t.sleeping = false;
    fitTab(t);
    t.startedAt = Date.now();
    const r = await api.pty.create({ id: t.id, kind: t.kind, cols: t.term.cols, rows: t.term.rows, cwd: t.cwd || undefined, resume: t.resume, model: t.model || undefined,
      meta: { ws: t.ws, title: t.title } }); // so removing the project also closes this tab's program
    if (!r.ok) {
      t.term.writeln(`\x1b[38;2;229;100;106m${r.error}\x1b[0m`);
      t.term.writeln('\x1b[2mFix that, then press Enter here to try again.\x1b[0m');
      t.alive = false;
    } else {
      t.alive = true;
    }
    renderBar();
  }

  function restart(t) {
    t.term.writeln('\x1b[2mRestarting…\x1b[0m');
    start(t);
  }

  function close(id) {
    const i = tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    allTabs.splice(allTabs.indexOf(t), 1);
    api.pty.kill(id);
    persist(true);
    t.term.dispose();
    t.el.remove();
    if (active === id) activate(tabs[Math.min(i, tabs.length - 1)]?.id || 'council');
    else renderBar();
  }

  // ---------- first-run questions: a plain helper bar with the right buttons ----------
  // Claude and Codex ask a few one-time questions the first time they run in a folder.
  // Claude's "trust this folder" screen has "No, exit" highlighted, so a quick Enter closes it;
  // these buttons press the right keys instead.
  const UP = '\x1b[A', DOWN = '\x1b[B', ESC = '\x1b';
  const SETUP = [
    { match: s => /Yes, I trust this folder/.test(s) && /No, exit/.test(s),
      auto: true, text: 'Claude is asking whether to trust this folder. Its highlighted answer is “No, exit”, so pressing Enter would close it.',
      buttons: [['Trust this folder', s => [/❯\s*No, exit/.test(s) ? DOWN : '', '\r'], 'primary'], ['Exit', s => [/❯\s*Yes, I trust/.test(s) ? UP : '', '\r']]] },
    { match: s => /Trust this folder\?/.test(s) && /Trust and continue/.test(s),
      auto: true, text: 'GPT (Codex) is asking whether to trust this folder.',
      buttons: [['Trust and continue', s => [/›\s*1\./.test(s) ? '' : UP, '\r'], 'primary'], ['Go back', () => [ESC]]] },
    { match: s => /Choose the text style/.test(s),
      text: 'Claude’s one-time setup: choose a colour theme with the arrow keys.',
      buttons: [['Use the highlighted theme', () => ['\r'], 'primary']] },
    { match: s => /Security notes/i.test(s) && /Press Enter/i.test(s),
      text: 'Claude’s one-time setup: safety notes. Read them, then continue.',
      buttons: [['Continue', () => ['\r'], 'primary']] },
  ];
  function screenTail(t, n = 40) {
    const b = t.term.buffer.active; let s = '';
    for (let i = Math.max(0, b.length - n); i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n';
    return s;
  }
  // What is on screen right now, top to bottom, whatever the window height.
  function screenNow(t) {
    const b = t.term.buffer.active; let s = '';
    for (let i = b.viewportY; i < Math.min(b.length, b.viewportY + t.term.rows); i++) s += b.getLine(i).translateToString(true) + '\n';
    return s;
  }
  // An agent waiting for your OK (a command, an edit outside its rules, network...).
  const NEEDS = /Do you want to (proceed|make this edit|create|run|allow|fetch)|Would you like to (run|make|allow)|Allow (command|this|once|for this)|approve this|needs your approval|\[y\/N\]|\(y\/n\)/i;
  function checkNeeds(t) {
    // the last 30 lines that have text (empty rows below a prompt at the top do not hide it)
    const now = t.alive && NEEDS.test(screenNow(t).replace(/\s+$/, '').split('\n').slice(-30).join('\n'));
    if (now === !!t.needs) return;
    t.needs = now;
    renderBar();
    window.dispatchEvent(new CustomEvent('council:needs', { detail: { id: t.id, part: t.part, ws: t.ws, needs: now } }));
    if (now) api.notify(`${t.title} needs your OK`, 'An agent is waiting for your approval. Click to open Council.');
  }
  // Write output to the tab. For a team agent, tell the watchdog what the screen shows once it is
  // drawn: the live bottom screen, even if you scrolled up to read.
  function draw(t, data, version) {
    if (!t.team) return t.term.write(data);
    t.term.write(data, () => {
      const b = t.term.buffer.active; let s = '';
      for (let i = b.baseY; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n';
      api.pty.screen(t.id, version, NEEDS.test(s));
    });
  }
  function checkSetup(t) {
    const s = t.alive ? screenNow(t) + screenTail(t) : '';
    const hit = SETUP.find(x => x.match(s));
    // Council made this folder itself (a team agent's worktree): answer the trust question for you.
    if (hit && t.auto && hit.auto && !t.autoDone) {
      t.autoDone = true;
      (async () => { for (const k of hit.buttons[0][1](s)) if (k) { api.pty.write(t.id, k); await new Promise(r => setTimeout(r, 150)); } })();
      return;
    }
    if (!hit) { if (t.bar) { t.bar.remove(); t.bar = null; t.barFor = null; } return; }
    if (t.barFor === hit) return;
    if (t.bar) t.bar.remove();
    t.barFor = hit;
    t.bar = document.createElement('div');
    t.bar.className = 'setupbar';
    t.bar.innerHTML = `<span>${esc(hit.text)}</span>`;
    for (const [label, keys, cls] of hit.buttons) {
      const b = document.createElement('button');
      b.textContent = label; if (cls) b.className = cls;
      b.onclick = async () => {
        for (const k of keys(screenTail(t))) if (k) { api.pty.write(t.id, k); await new Promise(r => setTimeout(r, 150)); }
        t.term.focus();
      };
      t.bar.appendChild(b);
    }
    t.el.appendChild(t.bar);
    Motion.enter(t.bar);
  }

  api.on('pty:data', ({ id, data, version }) => {
    const t = allTabs.find(x => x.id === id);
    if (!t) return;
    if (t.waiting) t.waiting.push({ data, version }); else draw(t, data, version);
    dirty = true;
    clearTimeout(t.setupT);
    if (t.ws !== ws.id) { t.setupT = setTimeout(() => checkNeeds(t), 250); return; } // other projects' agents can need you too
    t.setupT = setTimeout(() => { checkSetup(t); checkNeeds(t); }, 250);
    if (active !== id && !t.unread) { // secondary action: the tab's dot gets a ring and pings once
      t.unread = true; renderBar();
      Motion.enter($('tabs').querySelector(`[data-dot="${id}"]`), 'ping');
    }
  });
  api.on('pty:exit', ({ id, code }) => {
    const t = allTabs.find(x => x.id === id);
    if (!t) return;
    t.alive = false;
    checkSetup(t);
    if (t.resume && Date.now() - t.startedAt < 8000) { // nothing to continue yet: start a fresh conversation
      t.resume = false; t.term.writeln('\x1b[2mNo earlier conversation here; starting a new one.\x1b[0m'); start(t); return;
    }
    if (t.team) { // Council closes a team agent when its part is done (or stopped): the Boss chat says which
      t.term.writeln('\r\n\x1b[2mThis agent has finished. Council closed it; see the head agent chat on Home for the result. You can close this tab.\x1b[0m');
      renderBar(); return;
    }
    t.term.writeln(`\r\n\x1b[2mExited with code ${code}. Press Enter to start it again, or close the tab.\x1b[0m`);
    if (t.kind === 'local' && code) {
      t.term.writeln('\r\nThe local model stopped. To fix it:');
      t.term.writeln('  - in Settings, set "Local model" to your .gguf file (it runs with llama.cpp), or');
      t.term.writeln('  - use LM Studio or Ollama and put the model name there instead.');
    }
    renderBar();
  });

  new ResizeObserver(() => { const t = tabs.find(x => x.id === active); if (t) fitTab(t); moveInk(); }).observe($('termHosts'));

  // ---------- menus: they grow out of the button that opened them ----------
  function showMenu(el) { el.classList.remove('hidden'); Motion.enter(el); Motion.stagger(el.querySelectorAll('button'), { step: 14 }); }
  function renderNewMenu() {
    $('newMenu').innerHTML = Object.entries(KINDS).map(([k, v], i) =>
      `<button data-kind="${k}"><span class="tdot ${v.cls}"></span><span>${v.label}</span><span class="note">${esc(v.desc)}</span><kbd>${i + 1}</kbd></button>`).join('');
    for (const b of $('newMenu').querySelectorAll('button')) b.onclick = () => { hideMenus(); open(b.dataset.kind); };
  }
  function toggleNewMenu() {
    if (!$('newMenu').classList.contains('hidden')) return hideMenus();
    renderNewMenu(); showMenu($('newMenu'));
  }
  function hideMenus() { $('newMenu').classList.add('hidden'); $('handoffMenu').classList.add('hidden'); }
  $('newTabBtn').onclick = e => { e.stopPropagation(); toggleNewMenu(); };
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) hideMenus(); });

  // ---------- send to many ----------
  const unticked = new Set();
  function renderTargets() {
    const live = tabs.filter(t => t.alive);
    $('bcTargets').innerHTML = live.length ? live.map(t => `<label class="chip ${KINDS[t.kind].cls}">
      <input type="checkbox" data-id="${t.id}" ${unticked.has(t.id) ? '' : 'checked'}>${esc(t.title)}</label>`).join('')
      : '<span class="note">No running terminals</span>';
    for (const c of $('bcTargets').querySelectorAll('input')) c.onchange = () => { c.checked ? unticked.delete(c.dataset.id) : unticked.add(c.dataset.id); };
  }
  function broadcast() {
    const text = $('bcInput').value;
    if (!text.trim()) return;
    const targets = tabs.filter(t => t.alive && !unticked.has(t.id));
    for (const t of targets) api.pty.write(t.id, text.replace(/\n/g, '\r') + '\r');
    $('bcInput').value = '';
    bump('broadcast');
    flash(`Sent to ${targets.map(t => t.title).join(', ') || 'nobody'}`);
  }
  $('bcSend').onclick = broadcast;
  // The "send to many" bar is hidden unless you ask for it, so it never covers a terminal's last line.
  function toggleBar(on) {
    const bar = $('bcBar'), show = on ?? bar.classList.contains('hidden');
    bar.classList.toggle('hidden', !show);
    $('bcToggle').classList.toggle('on', show);
    try { localStorage.setItem('bcBar', show ? '1' : ''); } catch {}
    const t = tabs.find(x => x.id === active); if (t) requestAnimationFrame(() => fitTab(t));
    if (show) $('bcInput').focus();
  }
  $('bcToggle').onclick = () => toggleBar();
  try { if (localStorage.getItem('bcBar')) toggleBar(true); } catch {}
  $('bcInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); broadcast(); } };

  // ---------- hand-off: selected text from this tab into another ----------
  $('handoffBtn').onclick = e => {
    e.stopPropagation();
    const src = tabs.find(t => t.id === active);
    const sel = src && src.term.getSelection();
    if (!sel) return flash('Select some text in this terminal first');
    const others = tabs.filter(t => t.alive && t.id !== active);
    if (!others.length) return flash('Open another terminal to hand off to');
    $('handoffMenu').innerHTML = others.map(t => `<button data-id="${t.id}"><span class="tdot ${KINDS[t.kind].cls}"></span>${esc(t.title)}</button>`).join('');
    for (const b of $('handoffMenu').querySelectorAll('button')) b.onclick = () => {
      hideMenus();
      // Say where the text came from and when, so the receiving agent checks the files
      // itself instead of trusting a message that may already be out of date.
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      api.pty.write(b.dataset.id, `[From ${src.title} at ${time}; files may have changed since, so check the current code] ${sel.replace(/\r?\n/g, ' ').trim()}`);
      activate(b.dataset.id);
      flash('Pasted. Press Enter in this tab to send it.');
    };
    showMenu($('handoffMenu'));
  };

  function flash(msg, good) {
    let f = document.querySelector('.flash');
    if (!f) { f = document.createElement('div'); f.className = 'flash'; document.body.appendChild(f); }
    f.textContent = msg; f.classList.toggle('good', !!good); f.classList.add('show');
    clearTimeout(flash.t); flash.t = setTimeout(() => f.classList.remove('show'), good ? 3200 : 2200);
  }

  // The tabs in the order shown in the tab bar (Home, Output when there is one, then terminals):
  // the same list for clicking, Ctrl+Tab, Ctrl+1..9 and the palette.
  const hasOutput = () => !!(window.councilOutput && window.councilOutput());
  const tabOrder = () => ['council', ...(hasOutput() ? ['output'] : []), ...tabs.map(t => t.id)];
  // ---------- commands (palette + Start list) ----------
  const newTask = () => { activate('council'); $('newBtn').click(); };
  function baseCommands() {
    return [
      { key: 'task', group: 'Council', label: 'New council task', hint: 'Opus and GPT plan it, one builds it, the other reviews', run: newTask, dot: 'council', kbd: 'Ctrl Shift N' },
      ...Object.entries(KINDS).map(([k, v]) => ({ key: `open:${k}`, group: 'New terminal', label: `Open ${v.label}`, hint: v.desc, run: () => open(k), dot: v.cls })),
      { key: 'pick', group: 'Council', label: 'Choose project folder', run: () => $('pickBtn').click() },
      { key: 'settings', group: 'Council', label: 'Settings', run: () => { activate('council'); $('settingsBtn').click(); } },
    ];
  }
  function commands() {
    const list = [
      ...baseCommands(),
      { group: 'Go to', label: 'Home', run: () => activate('council'), dot: 'council' },
      ...(hasOutput() ? [{ group: 'Go to', label: 'Output', hint: 'team result', run: () => activate('output'), dot: 'output' }] : []),
      ...tabs.map(t => ({ group: 'Go to', label: t.title, hint: t.alive ? 'running' : 'exited', run: () => activate(t.id), dot: KINDS[t.kind].cls })),
      ...(window.councilTasks ? window.councilTasks() : []).map(t => ({ group: 'Tasks', label: t.title, hint: t.status, run: () => { activate('council'); window.councilSelect(t.id); }, dot: 'council' })),
    ];
    if (active !== 'council') list.push({ group: 'This tab', label: 'Close this tab', run: () => close(active) });
    return list;
  }

  // Home screen Start list. Hick's law: only the four you use most, the rest is one keystroke away.
  // The order is decided when the app opens, so rows don't jump around while you work.
  function renderStart() {
    const cmds = byUse(baseCommands().filter(c => c.key !== 'pick' && c.key !== 'settings'));
    const shown = cmds.slice(0, 4);
    $('startList').innerHTML = shown.map((c, i) => `<button class="act" data-i="${i}">
        <span class="tdot ${c.dot || 'none'}"></span><span>${esc(c.label)}<span class="note">${esc(c.hint || '')}</span></span>${c.kbd ? `<kbd>${c.kbd}</kbd>` : '<span></span>'}</button>`).join('') +
      `<div class="more">${cmds.length - shown.length} more in the command palette, <kbd>Ctrl Shift P</kbd></div>`;
    for (const b of $('startList').querySelectorAll('.act')) b.onclick = () => { const c = shown[+b.dataset.i]; bump(c.key); c.run(); };
  }

  // ---------- command palette ----------
  let pItems = [], pIndex = 0;
  function score(q, s) { // fuzzy match: all letters in order, bonus for runs
    if (!q) return 1;
    s = s.toLowerCase(); let i = 0, sc = 0;
    for (const ch of q.toLowerCase()) { const j = s.indexOf(ch, i); if (j < 0) return 0; sc += j === i ? 2 : 1; i = j + 1; }
    return sc;
  }
  function renderPalette(animate) {
    const q = $('paletteInput').value.trim();
    let list = commands();
    if (!q) { // frequent first
      const freq = byUse(list.filter(c => c.key && uses[c.key])).slice(0, 4).map(c => ({ ...c, group: 'Frequent' }));
      list = [...freq, ...list.filter(c => !freq.find(f => f.key === c.key))];
    }
    pItems = list.map(c => ({ ...c, s: score(q, `${c.group} ${c.label}`) })).filter(c => c.s > 0)
      .map(c => ({ ...c, s: c.s + (q ? Math.min(2, (uses[c.key] || 0) / 5) : 0) })) // frequent ones rank a bit higher
      .sort((a, b) => q ? b.s - a.s : 0);
    pIndex = Math.min(pIndex, Math.max(0, pItems.length - 1));
    let lastGroup = '';
    $('paletteList').innerHTML = pItems.map((c, i) => {
      const head = c.group !== lastGroup && !q ? `<div class="pgroup">${esc(c.group)}</div>` : '';
      lastGroup = c.group;
      return `${head}<div class="pitem ${i === pIndex ? 'on' : ''}" data-i="${i}">
        <span class="tdot ${c.dot || 'none'}"></span><span>${esc(c.label)}</span><span class="note">${esc(c.hint || '')}</span></div>`;
    }).join('') || '<div class="note pad">No matches</div>';
    for (const r of $('paletteList').querySelectorAll('.pitem')) {
      r.onclick = () => runItem(+r.dataset.i);
      r.onmousemove = () => { if (pIndex !== +r.dataset.i) { pIndex = +r.dataset.i; for (const x of $('paletteList').querySelectorAll('.pitem')) x.classList.toggle('on', x === r); } };
    }
    if (animate) Motion.stagger($('paletteList').children, { step: 12, max: 8 });
    const on = $('paletteList').querySelector('.pitem.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function openPalette() {
    hideMenus();
    $('palette').classList.remove('hidden');
    Motion.enter($('palette')); Motion.enter($('paletteBox'));
    $('paletteInput').value = ''; pIndex = 0; renderPalette(true); $('paletteInput').focus();
  }
  function closePalette() { $('palette').classList.add('hidden'); const t = tabs.find(x => x.id === active); if (t) t.term.focus(); }
  function runItem(i) { const c = pItems[i]; closePalette(); if (c) { if (c.key) bump(c.key); c.run(); } }
  $('paletteInput').oninput = () => { pIndex = 0; renderPalette(); };
  $('paletteInput').onkeydown = e => {
    if (e.key === 'ArrowDown') { pIndex = Math.min(pItems.length - 1, pIndex + 1); renderPalette(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { pIndex = Math.max(0, pIndex - 1); renderPalette(); e.preventDefault(); }
    else if (e.key === 'Enter') { runItem(pIndex); e.preventDefault(); }
    else if (e.key === 'Escape') closePalette();
  };
  $('palette').onclick = e => { if (e.target.id === 'palette') closePalette(); };
  $('paletteBtn').onclick = openPalette;

  // ---------- keyboard shortcuts ----------
  // Inside a terminal, Ctrl+T/W/K belong to the shell or agent (e.g. Ctrl+W deletes a word),
  // so there the app uses Ctrl+Shift+T/W/P, like Windows Terminal. On the Council tab both work.
  function isShortcut(e) {
    if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === 'tab' || /^[1-9]$/.test(k)) return true;
    if (e.shiftKey) return k === 't' || k === 'w' || k === 'p' || k === 'k' || k === 'n';
    return active === 'council' && (k === 't' || k === 'k' || k === 'p');
  }
  window.addEventListener('keydown', e => {
    if (!$('newMenu').classList.contains('hidden') && /^[1-9]$/.test(e.key) && !e.ctrlKey) { // menu: plain 1-5
      const kind = Object.keys(KINDS)[+e.key - 1]; if (kind) { hideMenus(); open(kind); }
      e.preventDefault(); return;
    }
    if (!isShortcut(e)) { if (e.key === 'Escape') hideMenus(); return; }
    const k = e.key.toLowerCase();
    if (k === 'k' || k === 'p') openPalette();
    else if (k === 't') toggleNewMenu();
    else if (k === 'n') { bump('task'); newTask(); }
    else if (k === 'w') { if (!['council', 'output'].includes(active)) close(active); }
    else if (k === 'tab') {
      const ids = tabOrder();
      const i = ids.indexOf(active);
      activate(ids[(i + (e.shiftKey ? ids.length - 1 : 1)) % ids.length]);
    } else if (/^[1-9]$/.test(k)) {
      const ids = tabOrder();
      if (ids[+k - 1]) activate(ids[+k - 1]);
    }
    e.preventDefault();
  }, true);

  // Lists stretch a little at their ends and spring back
  for (const el of [$('thread'), $('paletteList'), $('termList'), document.querySelector('.box.grow'), $('councilPane')]) Motion.rubberBand(el);

  renderBar();
  document.fonts.ready.then(() => { inkL.x = null; inkR.x = null; moveInk(); }); // place it once text has its real width
  renderStart();
  // text(id): the terminal's scrollback as plain text (used by self-tests)
  const text = id => { const b = tabs.find(t => t.id === id)?.term.buffer.active; if (!b) return '';
    let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return s; };
  const term = id => tabs.find(t => t.id === id)?.term; // for self-tests
  // A project was removed: close all its tabs, also when it is not the project on screen.
  function closeWs(wsId) {
    for (const t of allTabs.filter(x => x.ws === wsId)) {
      allTabs.splice(allTabs.indexOf(t), 1);
      const i = tabs.indexOf(t); if (i >= 0) tabs.splice(i, 1);
      api.pty.kill(t.id);
      try { t.term.dispose(); } catch {}
      t.el.remove();
      if (active === t.id) active = 'council';
    }
    savedWs.delete(wsId);
    syncView(); activate(active);
  }
  return { open, activate, close, closeWs, text, term, flash, refresh: renderBar, setWorkspace, openFor, persist,
    list: () => tabs.map(t => ({ id: t.id, ws: t.ws, kind: t.kind, model: t.model || '', title: t.title, part: t.part, alive: t.alive, needs: !!t.needs, team: !!t.team })),
    attach,
    get active() { return active; } };
})();
