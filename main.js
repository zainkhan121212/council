const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const { Store } = require('./src/store');
const { Council } = require('./src/council');
const { probe, containment, useGate } = require('./src/agents');
const { Gate } = require('./src/gate');
const { Private, privatePlaces } = require('./src/private');
const g = require('./src/git');
const { Terminals } = require('./src/terminals');

// Tests can use their own data folder (and so their own single-instance lock),
// so they never touch the user's real tasks or their open Council window.
if (process.env.COUNCIL_USER_DATA) app.setPath('userData', process.env.COUNCIL_USER_DATA);

// Always build the accessibility tree, so screen readers and agent tools (such as
// agent-desktop) can read and click Council's buttons as text, without screenshots.
app.commandLine.appendSwitch('force-renderer-accessibility');

// Only one Council at a time (a second copy would fight over the same task file).
// If a *different* Council (another version or another install) is opened while one runs,
// the running one hands over: it quits and starts the newly opened one, so an update is
// never hidden behind an old window that is still open.
const BUILD = { version: app.getVersion(), exe: process.execPath, args: process.argv.slice(1), cwd: process.cwd() };
let gotLock = app.requestSingleInstanceLock(BUILD);
if (!gotLock && process.env.COUNCIL_HANDOVER) { // the old copy is closing; wait for it (max ~15 s)
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 30 && !gotLock; i++) { Atomics.wait(pause, 0, 0, 500); gotLock = app.requestSingleInstanceLock(BUILD); }
}
if (!gotLock) { app.quit(); process.exit(0); }
delete process.env.COUNCIL_HANDOVER;

let win, tray, store, council, terminals, team, gate, hidden;
let quitting = false;
let trayHintShown = false;
const ICON = path.join(__dirname, 'assets', 'icon.png');
const startHidden = process.argv.includes('--hidden');

function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650,
    backgroundColor: '#07080a', title: 'Council', icon: ICON,
    autoHideMenuBar: true, show: !startHidden && !process.env.COUNCIL_SMOKE, paintWhenInitiallyHidden: true, // self-tests render hidden, never over your screen
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: !process.env.COUNCIL_SMOKE },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', () => { if (store && store.problem) dialog.showMessageBox(win, { type: 'warning', title: 'Council', message: 'Saved data problem', detail: store.problem }).catch(() => {}); });

  // Closing the window keeps Council running in the tray, so tasks keep going.
  win.on('close', e => {
    if (quitting || !store.data.settings.keepInTray) return;
    e.preventDefault();
    win.hide();
    if (!trayHintShown && tray) {
      trayHintShown = true;
      const n = council.runningCount();
      tray.displayBalloon({
        iconType: 'info', title: 'Council is still running',
        content: n ? `${n} task(s) keep working in the background. Right-click the tray icon to quit.`
          : 'Council stays in the tray. Right-click the tray icon to quit.',
      });
    }
  });

  // Self-test: COUNCIL_SMOKE=<png path> renders the window, saves a screenshot, quits.
  if (process.env.COUNCIL_SMOKE) {
    win.webContents.on('console-message', (e, level, message) => { const m = e.message ?? message, l = e.level ?? level; if (l === 'error' || l === 'warning' || l >= 2) console.log('RENDERER:', m); });
    // Animations only run in a shown window, so show it, but far off-screen and without focus,
    // so a self-test never covers (or catches clicks meant for) whatever the user is doing.
    win.setPosition(-30000, -30000);
    const sz = String(process.env.COUNCIL_SMOKE_SIZE || '').match(/^(\d+)x(\d+)$/); // test a window size, e.g. 1000x650
    if (sz) win.setSize(+sz[1], +sz[2]);
    win.showInactive();
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const fs = require('fs');
      if (process.env.COUNCIL_SMOKE_JS) { // optional: drive the UI first (open tabs etc.)
        try { const r = await win.webContents.executeJavaScript(process.env.COUNCIL_SMOKE_JS); if (r !== undefined) console.log("SMOKE_JS:", JSON.stringify(r)); } catch (e) { console.error(e); }
        await new Promise(r => setTimeout(r, +(process.env.COUNCIL_SMOKE_WAIT || 3000)));
      }
      fs.writeFileSync(process.env.COUNCIL_SMOKE, (await win.webContents.capturePage()).toPNG());
      if (process.env.COUNCIL_SMOKE_TRAY) { // closing the window must hide to the tray, not quit
        win.close();
        await new Promise(r => setTimeout(r, 1500));
        fs.writeFileSync(`${process.env.COUNCIL_SMOKE}.tray.json`, JSON.stringify({
          appStillRunning: true, windowDestroyed: win.isDestroyed(), windowVisible: !win.isDestroyed() && win.isVisible(), trayIcon: !!tray,
        }));
      }
      quitting = true;
      app.quit();
    }, 4000));
  }
}

async function confirmQuit() {
  const n = council.runningCount();
  if (n) {
    const r = await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
      type: 'question', buttons: ['Quit', 'Keep running'], defaultId: 1, cancelId: 1,
      title: 'Quit Council?',
      message: `${n} task(s) are still working.`,
      detail: store.data.settings.autoResume
        ? 'If you quit now they pause, and continue automatically the next time you open Council.'
        : 'If you quit now they pause. You can continue them later with the Resume button.',
    });
    if (r.response !== 0) return;
  }
  quitting = true;
  app.quit();
}

function refreshTray() {
  if (!tray) return;
  const n = council.runningCount();
  tray.setToolTip(n ? `Council — ${n} task(s) working` : 'Council');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Council', click: showWindow },
    { label: n ? `${n} task(s) working…` : 'No tasks running', enabled: false },
    { type: 'separator' },
    { label: 'Quit Council', click: confirmQuit },
  ]));
}

function applyLoginItem() {
  const open = !!store.data.settings.startWithWindows;
  // In development Electron needs the app folder as an argument; the installed app doesn't.
  const args = app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'];
  try { app.setLoginItemSettings({ openAtLogin: open, path: process.execPath, args }); } catch {}
}

app.on('second-instance', async (_e, _argv, _cwd, other) => {
  const different = other && other.exe && (other.exe.toLowerCase() !== BUILD.exe.toLowerCase() || other.version !== BUILD.version);
  if (!different || quitting) return showWindow();
  const n = council ? council.runningCount() : 0;
  if (n) {
    const r = await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
      type: 'question', buttons: ['Switch now', 'Keep this one'], defaultId: 0, cancelId: 1, title: 'Another Council was opened',
      message: `You opened Council ${other.version}, but Council ${BUILD.version} is still running.`,
      detail: `${n} task(s) are working. If you switch, they pause and continue in the new Council.`,
    });
    if (r.response !== 0) return showWindow();
  }
  const { spawn } = require('child_process');
  app.once('will-quit', () => {
    spawn(other.exe, other.args || [], { cwd: other.cwd, detached: true, stdio: 'ignore', env: { ...process.env, COUNCIL_HANDOVER: '1' } }).unref();
  });
  quitting = true;
  app.quit();
});

app.whenReady().then(() => {
  app.setAppUserModelId('com.council.desktop');
  store = new Store(app.getPath('userData'));
  hidden = new Private(privatePlaces(app.getPath('userData')));
  hidden.apply(store.data.settings.hidePrivate !== false).catch(() => {});
  council = new Council(store);
  council.on('task', t => { send('task', t); refreshTray(); });
  council.on('log', l => send('log', l));
  council.on('removed', id => { send('removed', id); refreshTray(); });

  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => fn(...a));
  h('state', () => ({ settings: store.data.settings, project: store.data.project, tasks: store.data.tasks }));
  h('probe', () => ({ ...probe(store.data.settings), containment: { ...containment(store.data.settings), hidden: hidden.hidden } }));
  h('projectStatus', () => store.data.project ? g.status(store.data.project) : null);
  h('pickProject', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.data.project = r.filePaths[0]; store.save();
    return store.data.project;
  });
  h('initGit', () => { g.init(store.data.project); return g.status(store.data.project); });
  h('saveSettings', async s => { Object.assign(store.data.settings, s); store.save(); applyLoginItem(); gate.recheck(); await hidden.apply(store.data.settings.hidePrivate !== false); return store.data.settings; });
  h('newTask', text => council.createTask(text));
  for (const a of ['approveBuild', 'acceptLeadPlan', 'extraRound', 'merge', 'reject', 'cancel', 'retry', 'resume', 'fixClash', 'remove']) {
    h(a, id => council[a](id));
  }
  h('setExecutor', (id, who) => council.setExecutor(id, who));
  h('rework', (id, note) => council.rework(id, note));
  h('openPath', p => shell.openPath(p));

  // Projects (workspaces) and the Boss chat
  const { Boss } = require('./src/boss');
  const boss = new Boss(store);
  boss.on('ws', w => send('ws', w));
  // Agents' commands reach the internet only through the gate, and only package sites (see gate.js).
  gate = new Gate({ on: () => store.data.settings.builderNetwork, extra: () => store.data.settings.builderSites, onBlocked: (id, host) => {
    const w = boss.ws(id);
    if (w) boss.say(w, 'system', `Blocked: a command of an agent tried to reach "${host}". Agents may only reach package sites (npm, pip). If you know and trust this site, add it in Settings under "Other sites builders may reach".`);
  } });
  useGate(gate);
  gate.start();
  boss.on('live', l => send('bossLive', l));
  team = null; // created after the terminals, below
  h('wsList', () => ({ list: boss.list(), active: store.data.activeWs || '' }));
  h('wsCreate', async (name, pick) => {
    let folder = '';
    if (pick) {
      const r = await dialog.showOpenDialog(win, { title: 'Choose the folder for this project', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      folder = r.filePaths[0];
    }
    return boss.create(name || (folder ? path.basename(folder) : 'New project'), folder);
  });
  h('wsFolder', async id => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose the folder for this project', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return boss.update(id, { folder: r.filePaths[0] });
  });
  h('wsSetFolder', (id, folder) => { // typed or pasted path: must be a folder, not a file
    try { if (require('fs').statSync(folder).isDirectory()) return boss.update(id, { folder: path.resolve(folder) }); } catch {}
    return null;
  });
  h('wsSelect', id => boss.select(id));
  h('wsRename', (id, name) => boss.update(id, { name }));
  h('wsRemove', id => { // stop that project's Boss, agents and tabs too
    try { boss.stopBoss(id); } catch {}
    for (const [tid, t] of terminals.list) if (t.meta && t.meta.ws === id) terminals.kill(tid);
    if (team) try { team.detach(id); } catch {} // stop only: unfinished team work stays on disk
    return boss.remove(id);
  });
  h('wsTabs', (id, tabs) => boss.saveTabs(id, tabs));
  h('bossSend', (id, text, opts) => { boss.send(id, text, opts || {}); return true; });
  h('planApprove', id => {
    // While Opus writes a replacement plan, the old draft is about to be replaced: do not start it.
    if (boss.planning(id)) return { error: 'The Boss is writing a new plan right now. Wait for it, then approve the new plan.' };
    boss.approve(id); return team.start(id);
  });
  h('bossStop', id => boss.stopBoss(id));
  h('teamRedo', (id, part, agent, note) => team.redo(id, part, agent, note));
  h('teamStop', id => team.stop(id));
  h('teamResume', id => team.resume(id));
  h('teamMerge', (id, force) => team.mergeToBase(id, !!force));
  h('notify', (title, body) => { // an agent needs you: Windows notification; clicking it shows Council
    try {
      const { Notification } = require('electron');
      const n = new Notification({ title: String(title).slice(0, 80), body: String(body).slice(0, 200), icon: ICON });
      n.on('click', showWindow); n.show();
      if (win && !win.isFocused()) win.flashFrame(true);
    } catch {}
    return true;
  });
  h('planDiscard', id => { if (team) try { team.clear(id); } catch {} return boss.discard(id); });
  h('planPart', (id, part, patch) => boss.setPart(id, part, patch));

  // Updates: a newer Council installer in the update folder (default: G:\council\dist) is offered in the app.
  const updateDir = () => store.data.settings.updateDir || 'G:\\council\\dist'; // Settings: "Update folder"
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  h('updateCheck', () => {
    try {
      const fs = require('fs');
      let best = null;
      for (const f of fs.readdirSync(updateDir())) {
        const m = f.match(/^Council-Setup-(\d+\.\d+\.\d+)\.exe$/);
        if (m && newer(m[1], best ? best.version : app.getVersion())) best = { version: m[1], file: path.join(updateDir(), f) };
      }
      return best ? { ...best, current: app.getVersion() } : null;
    } catch { return null; }
  });
  h('updateInstall', async file => {
    if (!/Council-Setup-\d+\.\d+\.\d+\.exe$/.test(String(file)) || !require('fs').existsSync(file)) return false;
    const busy = council.runningCount() + [...terminals.list.values()].filter(t => t.meta && t.meta.part).length;
    if (busy) {
      const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Update now', 'Later'], defaultId: 1, cancelId: 1, title: 'Update Council?',
        message: `${busy} task(s) or agent(s) are working.`, detail: 'If you update now they pause, and you can continue them after the update ("Resume team").' });
      if (r.response !== 0) return false;
    }
    const { spawn } = require('child_process');
    // The installer replaces this copy, then starts the new one (--force-run).
    spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    quitting = true;
    setTimeout(() => app.quit(), 300);
    return true;
  });

  // Terminal tabs
  terminals = new Terminals(send);
  h('pty:create', opts => terminals.create({ ...opts, cwd: opts.cwd || store.data.project || require('os').homedir() }, store.data.settings));
  h('pty:snapshot', id => terminals.snapshot(id));
  h('usage', () => { try { return require('./src/usage').usageToday(); } catch (e) { return { error: e.message }; } });
  h('pty:alive', () => [...terminals.list.entries()].map(([id, t]) => ({ id, kind: t.kind, ...t.meta })));
  const { Team } = require('./src/team');
  team = new Team({ store, boss, terminals, send });
  ipcMain.on('pty:write', (_e, id, data) => terminals.write(id, data));
  ipcMain.on('pty:resize', (_e, id, cols, rows) => terminals.resize(id, cols, rows));
  // What a team agent's screen shows now: the watchdog must not type into an approval question.
  ipcMain.on('pty:screen', (_e, id, version, needs) => terminals.screen(id, version, needs));
  h('pty:kill', id => terminals.kill(id));

  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16, quality: 'best' }));
  tray.on('click', showWindow);
  refreshTray();
  applyLoginItem();
  createWindow();

  // Tasks that were working when Council last closed (or the PC restarted) pick up where they left off.
  if (store.data.settings.autoResume && !process.env.COUNCIL_SMOKE) setTimeout(() => council.resumeAll(), 1500);
});

app.on('before-quit', () => {
  quitting = true;
  if (terminals) terminals.killAll();
  if (team) team.shutdown();
  if (gate) gate.stop();
  if (hidden) hidden.stop();
  if (council) council.shutdown();
  else if (store) store.flush();
});
app.on('will-quit', () => { try { if (store) store.flush(); } catch {} }); // tab lists saved while the window closed
app.on('window-all-closed', () => { if (!store || !store.data.settings.keepInTray || quitting) app.quit(); });
