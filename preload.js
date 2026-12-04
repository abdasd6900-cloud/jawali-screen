// الجسر بين الصفحة وبرنامج ويندوز: التثبيت على طرف الشاشة، فوق البرامج، المقاس، التشغيل مع ويندوز
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('jawaliDesktop', {
  version: () => ipcRenderer.invoke('jd:version'),
  fit: (ar, headerH) => ipcRenderer.invoke('jd:fit', ar, headerH),
  dock: side => ipcRenderer.invoke('jd:dock', side),           // 'right' | 'left' | 'none'
  onTop: on => ipcRenderer.invoke('jd:onTop', on),
  autostart: on => ipcRenderer.invoke('jd:autostart', on),     // undefined = اقرأ الحالة فقط
  state: () => ipcRenderer.invoke('jd:state'),
});
