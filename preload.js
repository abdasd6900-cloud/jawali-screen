// الجسر بين الصفحة وبرنامج ويندوز: التثبيت على طرف الشاشة، فوق البرامج، المقاس، التشغيل مع ويندوز
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('jawaliDesktop', {
  version: () => ipcRenderer.invoke('jd:version'),
  health: () => ipcRenderer.invoke('jd:health'),
  installUpdate: () => ipcRenderer.invoke('jd:installUpdate'),  // إعادة تشغيل البرنامج على النسخة الجديدة
  checkUpdate: () => ipcRenderer.invoke('jd:checkUpdate'),            // سحاب + الراوتر + المحاكي (شريط الحالة)
  fit: (ar, headerH) => ipcRenderer.invoke('jd:fit', ar, headerH),
  dock: side => ipcRenderer.invoke('jd:dock', side),           // 'right' | 'left' | 'none'
  onTop: on => ipcRenderer.invoke('jd:onTop', on),
  autostart: on => ipcRenderer.invoke('jd:autostart', on),     // undefined = اقرأ الحالة فقط
  state: () => ipcRenderer.invoke('jd:state'),
  openSahab: () => ipcRenderer.invoke('jd:openSahab'),       // نافذة سحاب + محرك مواقع الشركات
  // (20/12) حارس الجوال: ملفه (من إصداره الثابت، بفحص البصمة) + خزنة رمز قفل الجوال (مشفّرة بويندوز)
  guardApk: () => ipcRenderer.invoke('jd:guardApk'),
  vaultGet: (k) => ipcRenderer.invoke('jd:vaultGet', k),
  vaultSet: (k, v) => ipcRenderer.invoke('jd:vaultSet', k, v),
  // اتصال شبكي خام بالجوال (ADB على TCP) للواي فاي بدون كابل
  tcpConnect: (host, port) => ipcRenderer.invoke('tcp:connect', host, port),
  adbScan: (port) => ipcRenderer.invoke('adb:scan', port),
  tcpWrite: (id, bytes) => ipcRenderer.invoke('tcp:write', id, bytes),
  tcpClose: (id) => ipcRenderer.invoke('tcp:close', id),
  onTcpData: (cb) => ipcRenderer.on('tcp:data', (e, id, bytes) => cb(id, bytes)),
  onTcpClose: (cb) => ipcRenderer.on('tcp:close', (e, id) => cb(id)),
});
// (19/12) محاكي سحاب: أزراره صارت بتبويب «المحاكي» بشاشة جوالي.
contextBridge.exposeInMainWorld('jawaliEmulator', {
  status: () => ipcRenderer.invoke('emu:status'),
  ondemand: (on) => ipcRenderer.invoke('emu:ondemand', !!on),
  accept: () => ipcRenderer.invoke('emu:accept'),
  install: () => ipcRenderer.invoke('emu:install'),
  accel: () => ipcRenderer.invoke('emu:accel'),
  start: () => ipcRenderer.invoke('emu:start'),
  reset: () => ipcRenderer.invoke('emu:reset'),
  stop: () => ipcRenderer.invoke('emu:stop'),
  mode: (m) => ipcRenderer.invoke('emu:mode', m),
  autostart: (on) => ipcRenderer.invoke('emu:autostart', !!on),
  installSahab: () => ipcRenderer.invoke('jd:emuInstallSahab'),
  saver: (on) => ipcRenderer.invoke('emu:saver', !!on),
  primary: (want) => ipcRenderer.invoke('jd:primaryDevice', want),
  routerOpen: () => ipcRenderer.invoke('jd:routerOpen'),   // بدون قيمة = اقرأ بس
});
// (19/12) مواقع الشركات (الشحن من الحاسوب): عرض مباشر للمشاهدة بس.
contextBridge.exposeInMainWorld('jawaliPortals', {
  list: () => ipcRenderer.invoke('portal:list'),
  peek: (key, width, quality) => ipcRenderer.invoke('portal:peek', key, width, quality),
  open: (key) => ipcRenderer.invoke('portal:open', key),
  live: () => ipcRenderer.invoke('jd:portalLive'),
  embed: (key, rect) => ipcRenderer.invoke('portal:embed', key, rect),     // الصفحة الحية بمكان rect (أو null = رجّعها)
  glass: (on) => ipcRenderer.invoke('portal:glass', !!on),               // طبقة «أوقف العملية؟» وقت عملية شغّالة
  learn: (cmd, arg) => ipcRenderer.invoke('jd:portalLearn', cmd, arg),    // التعليم: state / takeOver / finish
});
// (19/12) واتساب ويب: حالته لشاشة جوالي (العرض الحي من jawaliPortals.embed('whatsapp', …)).
contextBridge.exposeInMainWorld('jawaliWa', {
  state: () => ipcRenderer.invoke('wa:state'),
  reload: () => ipcRenderer.invoke('wa:reload'),
});
