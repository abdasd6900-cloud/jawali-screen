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
// راوتر الرسائل (التيندا): نافذة مخفية خاصة فيه، عناوين الشبكة الداخلية بس.
contextBridge.exposeInMainWorld('sahabRouter', {
  load: (url, timeoutMs) => ipcRenderer.invoke('router:load', url, timeoutMs),
  eval: (script, timeoutMs) => ipcRenderer.invoke('router:eval', script, timeoutMs),
  show: (show) => ipcRenderer.invoke('router:show', !!show),
  url: () => ipcRenderer.invoke('router:url'),
  owner: () => ipcRenderer.invoke('router:owner'),
});
// محاكي سحاب (المحاكي الرسمي من جوجل، يديره البرنامج).
contextBridge.exposeInMainWorld('sahabEmulator', {
  status: () => ipcRenderer.invoke('emu:status'),
  accept: () => ipcRenderer.invoke('emu:accept'),
  install: () => ipcRenderer.invoke('emu:install'),
  accel: () => ipcRenderer.invoke('emu:accel'),
  start: () => ipcRenderer.invoke('emu:start'),
  reset: () => ipcRenderer.invoke('emu:reset'),
  stop: () => ipcRenderer.invoke('emu:stop'),
  code: (provider, since, timeoutMs) => ipcRenderer.invoke('emu:code', provider, since, timeoutMs),
  ondemand: (on) => ipcRenderer.invoke('emu:ondemand', !!on),
  mode: (m) => ipcRenderer.invoke('emu:mode', m),
  autostart: (on) => ipcRenderer.invoke('emu:autostart', !!on),
  apk: (urls, sha256, size) => ipcRenderer.invoke('emu:apk', urls, sha256, size),
});
contextBridge.exposeInMainWorld('sahabVault', {
  vaultGet: (k) => ipcRenderer.invoke('vault:get', k),
  vaultSet: (k, v) => ipcRenderer.invoke('vault:set', k, v),
});
// (19/12) واتساب ويب على الحاسوب: الحالة والإرسال (الاستقبال بيوصل لحاله على window.__waWebIn).
contextBridge.exposeInMainWorld('sahabWa', {
  state: () => ipcRenderer.invoke('wa:state'),
  send: (to, text) => ipcRenderer.invoke('wa:send', to, text),
  open: (to) => ipcRenderer.invoke('wa:open', to),
  reload: () => ipcRenderer.invoke('wa:reload'),
});
