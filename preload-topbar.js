const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', {
  open: (key) => ipcRenderer.invoke('bar:open', key),
  togglePin: () => ipcRenderer.invoke('bar:togglePin'),
  search: (text) => ipcRenderer.invoke('bar:search', text),
  preview: (text) => ipcRenderer.invoke('bar:preview', text),
  hideResults: () => ipcRenderer.invoke('bar:hideResults'),
  devices: () => ipcRenderer.invoke('bar:devices'),
  setPrimary: (id, pc) => ipcRenderer.invoke('bar:setPrimary', id, pc),
  devMenu: (items, anchorLeft) => ipcRenderer.invoke('bar:devMenu', items, anchorLeft),
  onDevChosen: (fn) => ipcRenderer.on('bar:devChosen', (_e, i) => fn(Number(i))),
  onPinState: (fn) => ipcRenderer.on('bar:pinState', (_e, on) => fn(!!on)),
  onCounts: (fn) => ipcRenderer.on('bar:counts', (_e, c) => fn(c)),
});
