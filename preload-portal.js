// صفحة موقع الشركة: سكربت الخطوة يرجّع نتيجته عبر SkyBridge.onStep (نفس اسم الجسر في الجوال).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('SkyBridge', {
  onStep: (token, json) => ipcRenderer.send('portal:step', String(token), String(json)),
});
