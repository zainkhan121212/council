const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { Store } = require('./src/store');
const { Council } = require('./src/council');
const { probe } = require('./src/agents');
const g = require('./src/git');

let win, store, council;

function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650,
    backgroundColor: '#0f1115', title: 'Council',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Self-test: COUNCIL_SMOKE=<png path> renders the window, saves a screenshot, quits.
  if (process.env.COUNCIL_SMOKE) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      require('fs').writeFileSync(process.env.COUNCIL_SMOKE, (await win.webContents.capturePage()).toPNG());
      app.quit();
    }, 4000));
  }
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  council = new Council(store);
  council.on('task', t => send('task', t));
  council.on('log', l => send('log', l));
  council.on('removed', id => send('removed', id));

  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => fn(...a));
  h('state', () => ({ settings: store.data.settings, project: store.data.project, tasks: store.data.tasks }));
  h('probe', () => probe(store.data.settings));
  h('projectStatus', () => store.data.project ? g.status(store.data.project) : null);
  h('pickProject', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.data.project = r.filePaths[0]; store.save();
    return store.data.project;
  });
  h('initGit', () => { g.init(store.data.project); return g.status(store.data.project); });
  h('saveSettings', s => { Object.assign(store.data.settings, s); store.save(); return store.data.settings; });
  h('newTask', text => council.createTask(text));
  for (const a of ['approveBuild', 'acceptLeadPlan', 'extraRound', 'merge', 'reject', 'cancel', 'retry', 'remove']) {
    h(a, id => council[a](id));
  }
  h('setExecutor', (id, who) => council.setExecutor(id, who));
  h('rework', (id, note) => council.rework(id, note));
  h('openPath', p => shell.openPath(p));

  createWindow();
});

app.on('before-quit', () => {
  for (const set of council.children.values()) for (const c of set) { try { require('./src/agents').killTree(c); } catch {} }
  store.flush();
});
app.on('window-all-closed', () => app.quit());
