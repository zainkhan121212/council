const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const { Store } = require('./src/store');
const { Council } = require('./src/council');
const { probe, containment } = require('./src/agents');
const g = require('./src/git');
const { Terminals } = require('./src/terminals');

// Tests can use their own data folder (and so their own single-instance lock),
// so they never touch the user's real tasks or their open Council window.
if (process.env.COUNCIL_USER_DATA) app.setPath('userData', process.env.COUNCIL_USER_DATA);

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

let win, tray, store, council, terminals;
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
    // Animations only run in a shown window, so show it, but far off-screen and without focus,
    // so a self-test never covers (or catches clicks meant for) whatever the user is doing.
    win.setPosition(-30000, -30000);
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
  council = new Council(store);
  council.on('task', t => { send('task', t); refreshTray(); });
  council.on('log', l => send('log', l));
  council.on('removed', id => { send('removed', id); refreshTray(); });

  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => fn(...a));
  h('state', () => ({ settings: store.data.settings, project: store.data.project, tasks: store.data.tasks }));
  h('probe', () => ({ ...probe(store.data.settings), containment: containment(store.data.settings) }));
  h('projectStatus', () => store.data.project ? g.status(store.data.project) : null);
  h('pickProject', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.data.project = r.filePaths[0]; store.save();
    return store.data.project;
  });
  h('initGit', () => { g.init(store.data.project); return g.status(store.data.project); });
  h('saveSettings', s => { Object.assign(store.data.settings, s); store.save(); applyLoginItem(); return store.data.settings; });
  h('newTask', text => council.createTask(text));
  for (const a of ['approveBuild', 'acceptLeadPlan', 'extraRound', 'merge', 'reject', 'cancel', 'retry', 'resume', 'fixClash', 'remove']) {
    h(a, id => council[a](id));
  }
  h('setExecutor', (id, who) => council.setExecutor(id, who));
  h('rework', (id, note) => council.rework(id, note));
  h('openPath', p => shell.openPath(p));

  // Terminal tabs
  terminals = new Terminals(send);
  h('pty:create', opts => terminals.create({ ...opts, cwd: opts.cwd || store.data.project }, store.data.settings));
  ipcMain.on('pty:write', (_e, id, data) => terminals.write(id, data));
  ipcMain.on('pty:resize', (_e, id, cols, rows) => terminals.resize(id, cols, rows));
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
  if (council) council.shutdown();
  else if (store) store.flush();
});
app.on('window-all-closed', () => { if (!store || !store.data.settings.keepInTray || quitting) app.quit(); });
