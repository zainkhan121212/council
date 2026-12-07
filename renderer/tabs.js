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
    local: { label: 'Local model', cls: 'local', desc: 'Qwen or another model via LM Studio or Ollama' },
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

  const tabs = [];          // { id, kind, title, term, fit, el, alive, unread }
  const counters = {};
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
      tabs.map(t => `<button class="tab ${KINDS[t.kind].cls} ${active === t.id ? 'on' : ''} ${t.alive ? '' : 'dead'}" data-id="${t.id}" role="tab" title="${esc(KINDS[t.kind].desc)}">
        <span class="tdot ${KINDS[t.kind].cls} ${t.unread ? 'unread' : ''}" data-dot="${t.id}"></span>${esc(t.title)}
        <span class="x" data-close="${t.id}" title="Close (Ctrl+Shift+W)">×</span></button>`).join('');
    for (const b of $('tabs').querySelectorAll('.tab')) {
      b.onclick = e => {
        if (e.target.dataset.close) { close(e.target.dataset.close); e.stopPropagation(); return; }
        activate(b.dataset.id);
      };
      b.onauxclick = e => { if (e.button === 1 && b.dataset.id !== 'council') close(b.dataset.id); };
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
      <span class="tstate">${t.alive ? 'running' : 'exited'}</span></div>`).join('');
    for (const r of el.querySelectorAll('.titem')) r.onclick = () => activate(r.dataset.id);
  }

  function activate(id) {
    if (id !== 'council' && !tabs.find(t => t.id === id)) id = 'council';
    const changed = id !== active;
    active = id;
    $('councilPane').classList.toggle('hidden', id !== 'council');
    $('termPane').classList.toggle('hidden', id === 'council');
    for (const t of tabs) t.el.classList.toggle('hidden', t.id !== id);
    if (changed) Motion.enter(id === 'council' ? $('councilPane') : $('termPane'));
    const t = tabs.find(x => x.id === id);
    if (t) { t.unread = false; requestAnimationFrame(() => { fitTab(t); t.term.focus(); }); }
    renderBar();
  }

  function fitTab(t) {
    try { t.fit.fit(); api.pty.resize(t.id, t.term.cols, t.term.rows); } catch {}
  }

  // ---------- terminals ----------
  async function open(kind) {
    bump(`open:${kind}`);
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
    const t = { id, kind, title: n > 1 ? `${KINDS[kind].label} ${n}` : KINDS[kind].label, term, fit, el, alive: false, unread: false };
    tabs.push(t);
    term.onData(d => {
      if (t.alive) api.pty.write(id, d);
      else if (d === '\r') restart(t); // Enter restarts an exited tab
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
    activate(id);
    await start(t);
    return t;
  }

  async function start(t) {
    fitTab(t);
    const r = await api.pty.create({ id: t.id, kind: t.kind, cols: t.term.cols, rows: t.term.rows });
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
    api.pty.kill(id);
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
      text: 'Claude is asking whether to trust this folder. Its highlighted answer is “No, exit”, so pressing Enter would close it.',
      buttons: [['Trust this folder', s => [/❯\s*No, exit/.test(s) ? DOWN : '', '\r'], 'primary'], ['Exit', s => [/❯\s*Yes, I trust/.test(s) ? UP : '', '\r']]] },
    { match: s => /Trust this folder\?/.test(s) && /Trust and continue/.test(s),
      text: 'GPT (Codex) is asking whether to trust this folder.',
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
  function checkSetup(t) {
    const s = t.alive ? screenTail(t) : '';
    const hit = SETUP.find(x => x.match(s));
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

  api.on('pty:data', ({ id, data }) => {
    const t = tabs.find(x => x.id === id);
    if (!t) return;
    t.term.write(data);
    clearTimeout(t.setupT); t.setupT = setTimeout(() => checkSetup(t), 250);
    if (active !== id && !t.unread) { // secondary action: the tab's dot gets a ring and pings once
      t.unread = true; renderBar();
      Motion.enter($('tabs').querySelector(`[data-dot="${id}"]`), 'ping');
    }
  });
  api.on('pty:exit', ({ id, code }) => {
    const t = tabs.find(x => x.id === id);
    if (!t) return;
    t.alive = false;
    checkSetup(t);
    t.term.writeln(`\r\n\x1b[2mExited with code ${code}. Press Enter to start it again, or close the tab.\x1b[0m`);
    if (t.kind === 'local' && code) {
      t.term.writeln('\r\nNo local model is running yet. Either:');
      t.term.writeln('  - open LM Studio, download a model such as Qwen, and load it, or');
      t.term.writeln('  - install Ollama and run:  ollama pull qwen3');
      t.term.writeln('  The model name can be set in Settings, under "Local model".');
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
    else if (k === 'w') { if (active !== 'council') close(active); }
    else if (k === 'tab') {
      const ids = ['council', ...tabs.map(t => t.id)];
      const i = ids.indexOf(active);
      activate(ids[(i + (e.shiftKey ? ids.length - 1 : 1)) % ids.length]);
    } else if (/^[1-9]$/.test(k)) {
      const ids = ['council', ...tabs.map(t => t.id)];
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
  return { open, activate, close, text, term, flash, refresh: renderBar, get active() { return active; } };
})();
