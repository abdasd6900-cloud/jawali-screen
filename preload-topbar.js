const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', {
  open: (key) => ipcRenderer.invoke('bar:open', key),
  togglePin: () => ipcRenderer.invoke('bar:togglePin'),
  search: (text) => ipcRenderer.invoke('bar:search', text),
  preview: (text) => ipcRenderer.invoke('bar:preview', text),
  hideResults: () => ipcRenderer.invoke('bar:hideResults'),
  devices: () => ipcRenderer.invoke('bar:devices'),
  setPrimary: (id, pc) => ipcRenderer.invoke('bar:setPrimary', id, pc),
  onPinState: (fn) => ipcRenderer.on('bar:pinState', (_e, on) => fn(!!on)),
});
