const { contextBridge, ipcRenderer } = require('electron');

const call = ch => (...a) => ipcRenderer.invoke(ch, ...a);
const api = {};
for (const ch of ['state', 'probe', 'projectStatus', 'pickProject', 'initGit', 'saveSettings', 'newTask',
  'approveBuild', 'acceptLeadPlan', 'extraRound', 'merge', 'reject', 'cancel', 'retry', 'resume', 'fixClash',
  'remove', 'setExecutor', 'rework', 'openPath',
  'wsList', 'wsCreate', 'wsFolder', 'wsSetFolder', 'wsSelect', 'wsRename', 'wsRemove', 'wsTabs',
  'bossSend', 'planApprove', 'planDiscard', 'planPart', 'updateCheck', 'updateInstall',
  'bossStop', 'teamRedo', 'teamStop', 'teamResume', 'teamMerge', 'notify', 'usage']) api[ch] = call(ch);
api.on = (ch, fn) => ipcRenderer.on(ch, (_e, p) => fn(p));
api.pty = {
  create: opts => ipcRenderer.invoke('pty:create', opts),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  screen: (id, version, needs) => ipcRenderer.send('pty:screen', id, version, needs),
  kill: id => ipcRenderer.invoke('pty:kill', id),
  snapshot: id => ipcRenderer.invoke('pty:snapshot', id),
  alive: () => ipcRenderer.invoke('pty:alive'),
};

contextBridge.exposeInMainWorld('council', api);
