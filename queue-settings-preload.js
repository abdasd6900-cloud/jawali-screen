// جسر آمن لنافذة إعداد الطابور: يعرض دالتين فقط.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('qs', {
  load: () => ipcRenderer.invoke('qs:load'),
  save: (url, key) => ipcRenderer.invoke('qs:save', url, key),
});
