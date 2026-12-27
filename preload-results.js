const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('results', {
  onItems: (fn) => ipcRenderer.on('results:items', (_e, items) => fn(Array.isArray(items) ? items : [])),
  pick: (q) => ipcRenderer.invoke('bar:pick', q),
  close: () => ipcRenderer.invoke('bar:hideResults'),
});
