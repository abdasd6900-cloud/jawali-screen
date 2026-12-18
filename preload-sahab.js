// سحاب داخل برنامج ويندوز: «إيدين» محرك مواقع الشركات (نفس ما في الجوال) + خزنة كلمات السر.
// يُكشف فقط لصفحات sahabpos.net (main.js يتحقق من المصدر لكل طلب).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sahabPortal', {
  portalLoad: (url, timeoutMs) => ipcRenderer.invoke('portal:load', url, timeoutMs),
  portalRun: (token, script, timeoutMs) => ipcRenderer.invoke('portal:run', token, script, timeoutMs),
  portalShow: (show) => ipcRenderer.invoke('portal:show', !!show),
  portalTab: (key) => ipcRenderer.invoke('portal:tab', key),
  portalTabs: () => ipcRenderer.invoke('portal:tabs'),
  captureView: (w, q) => ipcRenderer.invoke('portal:capture', w, q),
});
contextBridge.exposeInMainWorld('sahabVault', {
  vaultGet: (k) => ipcRenderer.invoke('vault:get', k),
  vaultSet: (k, v) => ipcRenderer.invoke('vault:set', k, v),
});
