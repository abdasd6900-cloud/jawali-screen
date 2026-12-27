const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('devs', {
  onItems: (fn) => ipcRenderer.on('devices:items', (_e, items) => fn(Array.isArray(items) ? items : [])),
  pick: (i) => ipcRenderer.invoke('devices:pick', i),
});
