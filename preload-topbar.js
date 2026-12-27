const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', {
  open: (key) => ipcRenderer.invoke('bar:open', key),
  togglePin: () => ipcRenderer.invoke('bar:togglePin'),
  search: (text) => ipcRenderer.invoke('bar:search', text),
  onPinState: (fn) => ipcRenderer.on('bar:pinState', (_e, on) => fn(!!on)),
});
