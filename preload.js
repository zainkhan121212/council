const { contextBridge, ipcRenderer } = require('electron');

const call = ch => (...a) => ipcRenderer.invoke(ch, ...a);
const api = {};
for (const ch of ['state', 'probe', 'projectStatus', 'pickProject', 'initGit', 'saveSettings', 'newTask',
  'approveBuild', 'acceptLeadPlan', 'extraRound', 'merge', 'reject', 'cancel', 'retry', 'resume', 'fixClash',
  'remove', 'setExecutor', 'rework', 'openPath']) api[ch] = call(ch);
api.on = (ch, fn) => ipcRenderer.on(ch, (_e, p) => fn(p));

contextBridge.exposeInMainWorld('council', api);
