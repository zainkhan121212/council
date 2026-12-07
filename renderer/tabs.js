// Tabs: the Council tab plus any number of terminal tabs (Claude, GPT, local model,
// PowerShell, Git Bash). Also the command palette, "send to many" broadcast bar,
// selection hand-off between agents, and keyboard shortcuts.
window.Tabs = (() => {
  const api = window.council;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const KINDS = {
    claude: { label: 'Claude', cls: 'claude', desc: 'Claude Code, interactive' },
    codex: { label: 'GPT', cls: 'gpt', desc: 'OpenAI Codex, interactive' },
    local: { label: 'Local', cls: 'local', desc: 'Open-source model (LM Studio / Ollama — e.g. Qwen)' },
    pwsh: { label: 'PowerShell', cls: 'shell', desc: 'Plain PowerShell' },
    bash: { label: 'Bash', cls: 'shell', desc: 'Git Bash' },
  };
  const THEME = {
    background: '#00000000', foreground: '#e6e6ea', cursor: '#f0f0f2', cursorAccent: '#0a0b0e',
    selectionBackground: '#ffffff33', black: '#1b1d23', red: '#ff6b6b', green: '#3ddc97', yellow: '#f5c26b',
    blue: '#7aa2f7', magenta: '#c49cff', cyan: '#5fd7e6', white: '#d7d7dc', brightBlack: '#5c6170',
    brightRed: '#ff8787', brightGreen: '#69f0b0', brightYellow: '#ffd88a', brightBlue: '#9ab8ff',
    brightMagenta: '#d7b8ff', brightCyan: '#8be9f5', brightWhite: '#ffffff',
  };

  const tabs = [];          // { id, kind, title, term, fit, el, alive, unread }
  const counters = {};
  let active = 'council';
  let seq = 0;

  // ---------- tab bar ----------
  function renderBar() {
    const bar = $('tabbar');
    const busy = (window.councilBusyCount && window.councilBusyCount()) || 0;
    bar.innerHTML = `<button class="tab council ${active === 'council' ? 'on' : ''}" data-id="council" role="tab">
        <span class="tdot council ${busy ? 'pulse' : ''}"></span>Council${busy ? `<span class="badge">${busy}</span>` : ''}</button>` +
      tabs.map(t => `<button class="tab ${KINDS[t.kind].cls} ${active === t.id ? 'on' : ''} ${t.alive ? '' : 'dead'}" data-id="${t.id}" role="tab" title="${esc(KINDS[t.kind].desc)}">
        <span class="tdot ${KINDS[t.kind].cls} ${t.unread ? 'pulse' : ''}"></span>${esc(t.title)}
        <span class="x" data-close="${t.id}" title="Close (Ctrl+Shift+W)">×</span></button>`).join('');
    for (const b of bar.querySelectorAll('.tab')) b.onclick = e => {
      if (e.target.dataset.close) { close(e.target.dataset.close); e.stopPropagation(); return; }
      activate(b.dataset.id);
    };
    for (const b of bar.querySelectorAll('.tab')) b.onauxclick = e => { if (e.button === 1 && b.dataset.id !== 'council') close(b.dataset.id); };
    renderSideList();
    renderTargets();
  }

  function renderSideList() {
    const el = $('termList');
    if (!tabs.length) { el.innerHTML = '<div class="note">None yet — press + or Ctrl+Shift+T.</div>'; return; }
    el.innerHTML = tabs.map(t => `<div class="titem ${active === t.id ? 'sel' : ''}" data-id="${t.id}">
      <span class="tdot ${KINDS[t.kind].cls} ${t.unread ? 'pulse' : ''}"></span><span>${esc(t.title)}</span>
      <span class="tstate">${t.alive ? 'running' : 'exited'}</span></div>`).join('');
    for (const r of el.querySelectorAll('.titem')) r.onclick = () => activate(r.dataset.id);
  }

  function activate(id) {
    if (id !== 'council' && !tabs.find(t => t.id === id)) id = 'council';
    active = id;
    $('councilPane').classList.toggle('hidden', id !== 'council');
    $('termPane').classList.toggle('hidden', id === 'council');
    for (const t of tabs) t.el.classList.toggle('hidden', t.id !== id);
    const t = tabs.find(x => x.id === id);
    if (t) { t.unread = false; requestAnimationFrame(() => { fitTab(t); t.term.focus(); }); }
    renderBar();
  }

  function fitTab(t) {
    try { t.fit.fit(); api.pty.resize(t.id, t.term.cols, t.term.rows); } catch {}
  }

  // ---------- terminals ----------
  async function open(kind) {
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
    const t = { id, kind, title: `${KINDS[kind].label} ${counters[kind]}`, term, fit, el, alive: false, unread: false };
    tabs.push(t);
    term.onData(d => {
      if (t.alive) api.pty.write(id, d);
      else if (d === '\r') restart(t); // Enter restarts an exited tab
    });
    term.attachCustomKeyEventHandler(e => {
      if (isShortcut(e)) return false; // our app shortcuts go to the app, not the shell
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
      t.term.writeln(`\x1b[38;2;255;120;120m${r.error}\x1b[0m`);
      t.term.writeln('\x1b[2mFix that, then press Enter here to try again.\x1b[0m');
      t.alive = false;
    } else {
      t.alive = true;
    }
    renderBar();
  }

  function restart(t) {
    t.term.writeln('\x1b[2m— restarting —\x1b[0m');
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

  api.on('pty:data', ({ id, data }) => {
    const t = tabs.find(x => x.id === id);
    if (!t) return;
    t.term.write(data);
    if (active !== id && !t.unread) { t.unread = true; renderBar(); }
  });
  api.on('pty:exit', ({ id, code }) => {
    const t = tabs.find(x => x.id === id);
    if (!t) return;
    t.alive = false;
    t.term.writeln(`\r\n\x1b[2m— exited (code ${code}). Press Enter to start it again, or close the tab. —\x1b[0m`);
    if (t.kind === 'local' && code) {
      t.term.writeln('\r\n\x1b[38;2;167;139;250mNo local model is running yet. To fix it, either:\x1b[0m');
      t.term.writeln('  • open LM Studio → download a model (e.g. Qwen) → load it, or');
      t.term.writeln('  • install Ollama, then run:  ollama pull qwen3');
      t.term.writeln('  You can pick the model name in Settings → "Local model".');
    }
    renderBar();
  });

  new ResizeObserver(() => { const t = tabs.find(x => x.id === active); if (t) fitTab(t); }).observe($('termHosts'));

  // ---------- new-tab menu ----------
  function renderNewMenu() {
    $('newMenu').innerHTML = Object.entries(KINDS).map(([k, v], i) =>
      `<button data-kind="${k}"><span class="tdot ${v.cls}"></span><b>${v.label}</b><span class="note">${esc(v.desc)}</span><kbd>${i + 1}</kbd></button>`).join('');
    for (const b of $('newMenu').querySelectorAll('button')) b.onclick = () => { hideMenus(); open(b.dataset.kind); };
  }
  function toggleNewMenu() { renderNewMenu(); $('newMenu').classList.toggle('hidden'); }
  function hideMenus() { $('newMenu').classList.add('hidden'); $('handoffMenu').classList.add('hidden'); }
  $('newTabBtn').onclick = e => { e.stopPropagation(); toggleNewMenu(); };
  document.addEventListener('click', e => { if (!e.target.closest('.menu')) hideMenus(); });

  // ---------- broadcast ("send to many") ----------
  const unticked = new Set();
  function renderTargets() {
    const live = tabs.filter(t => t.alive);
    $('bcTargets').innerHTML = live.length ? live.map(t => `<label class="chip ${KINDS[t.kind].cls}">
      <input type="checkbox" data-id="${t.id}" ${unticked.has(t.id) ? '' : 'checked'}>${esc(t.title)}</label>`).join('')
      : '<span class="note">no running terminals</span>';
    for (const c of $('bcTargets').querySelectorAll('input')) c.onchange = () => { c.checked ? unticked.delete(c.dataset.id) : unticked.add(c.dataset.id); };
  }
  function broadcast() {
    const text = $('bcInput').value;
    if (!text.trim()) return;
    const targets = tabs.filter(t => t.alive && !unticked.has(t.id));
    for (const t of targets) api.pty.write(t.id, text.replace(/\n/g, '\r') + '\r');
    $('bcInput').value = '';
    flash(`Sent to ${targets.length} agent${targets.length === 1 ? '' : 's'}`);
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
    if (!others.length) return flash('Open another agent tab to hand off to');
    $('handoffMenu').innerHTML = others.map(t => `<button data-id="${t.id}"><span class="tdot ${KINDS[t.kind].cls}"></span>${esc(t.title)}</button>`).join('');
    for (const b of $('handoffMenu').querySelectorAll('button')) b.onclick = () => {
      hideMenus();
      api.pty.write(b.dataset.id, sel.replace(/\r?\n/g, ' ').trim());
      activate(b.dataset.id);
      flash('Pasted — press Enter in that tab to send it');
    };
    $('handoffMenu').classList.remove('hidden');
  };

  function flash(msg) {
    let f = document.querySelector('.flash');
    if (!f) { f = document.createElement('div'); f.className = 'flash'; document.body.appendChild(f); }
    f.textContent = msg; f.classList.add('show');
    clearTimeout(flash.t); flash.t = setTimeout(() => f.classList.remove('show'), 2200);
  }

  // ---------- command palette ----------
  let pItems = [], pIndex = 0;
  function commands() {
    const list = [
      ...Object.entries(KINDS).map(([k, v]) => ({ group: 'New tab', label: `New ${v.label} terminal`, hint: v.desc, run: () => open(k), dot: v.cls })),
      { group: 'Council', label: 'New council task', hint: 'Opus + GPT debate, vote, build', run: () => { activate('council'); $('newBtn').click(); }, dot: 'council' },
      { group: 'Council', label: 'Choose project folder…', run: () => $('pickBtn').click() },
      { group: 'Council', label: 'Settings', run: () => { activate('council'); $('settingsBtn').click(); } },
      { group: 'Go to', label: 'Council', run: () => activate('council'), dot: 'council' },
      ...tabs.map(t => ({ group: 'Go to', label: t.title, hint: t.alive ? 'running' : 'exited', run: () => activate(t.id), dot: KINDS[t.kind].cls })),
      ...(window.councilTasks ? window.councilTasks() : []).map(t => ({ group: 'Tasks', label: t.title, hint: t.status, run: () => { activate('council'); window.councilSelect(t.id); }, dot: 'council' })),
    ];
    if (active !== 'council') list.push({ group: 'This tab', label: 'Close this tab', run: () => close(active) });
    return list;
  }
  function score(q, s) { // simple fuzzy match: all letters in order
    if (!q) return 1;
    s = s.toLowerCase(); let i = 0, sc = 0;
    for (const ch of q.toLowerCase()) { const j = s.indexOf(ch, i); if (j < 0) return 0; sc += j === i ? 2 : 1; i = j + 1; }
    return sc;
  }
  function renderPalette() {
    const q = $('paletteInput').value.trim();
    pItems = commands().map(c => ({ ...c, s: score(q, `${c.group} ${c.label}`) })).filter(c => c.s > 0)
      .sort((a, b) => q ? b.s - a.s : 0);
    pIndex = Math.min(pIndex, Math.max(0, pItems.length - 1));
    let lastGroup = '';
    $('paletteList').innerHTML = pItems.map((c, i) => {
      const head = c.group !== lastGroup && !q ? `<div class="pgroup">${esc(c.group)}</div>` : '';
      lastGroup = c.group;
      return `${head}<div class="pitem ${i === pIndex ? 'on' : ''}" data-i="${i}">
        ${c.dot ? `<span class="tdot ${c.dot}"></span>` : '<span class="tdot none"></span>'}
        <span>${esc(c.label)}</span><span class="note">${esc(c.hint || '')}</span></div>`;
    }).join('') || '<div class="note pad">No matches</div>';
    for (const r of $('paletteList').querySelectorAll('.pitem')) r.onclick = () => runItem(+r.dataset.i);
    const on = $('paletteList').querySelector('.pitem.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function openPalette() { $('palette').classList.remove('hidden'); $('paletteInput').value = ''; pIndex = 0; renderPalette(); $('paletteInput').focus(); }
  function closePalette() { $('palette').classList.add('hidden'); const t = tabs.find(x => x.id === active); if (t) t.term.focus(); }
  function runItem(i) { const c = pItems[i]; closePalette(); if (c) c.run(); }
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
    if (e.shiftKey) return k === 't' || k === 'w' || k === 'p' || k === 'k';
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

  // Buttons on the welcome screen
  for (const b of document.querySelectorAll('[data-cmd]')) b.onclick = () => {
    const c = b.dataset.cmd;
    if (c === 'task') $('newBtn').click(); else open(c.split(':')[1]);
  };

  renderBar();
  // text(id): the terminal's scrollback as plain text (used by self-tests)
  const text = id => { const b = tabs.find(t => t.id === id)?.term.buffer.active; if (!b) return '';
    let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return s; };
  return { open, activate, close, text, refresh: renderBar, get active() { return active; } };
})();
