// الشريط العلوي: نافذة أفقية بعرض شاشة الحاسوب كاملة، مثبتة عند الحافة العلوية (تحجز مكانها) أو عائمة تُسحب إلى الحافة الأخرى.
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const appbar = require('./appbar');
const BAR_H = 52; // بكسل منطقي (DIP)
let bar = null, pinned = true, edge = 'top';

function edgeOf(b) {
  const d = screen.getDisplayMatching(b);
  const wa = d.workArea;
  const cy = b.y + b.height / 2;
  return cy < wa.y + wa.height / 2 ? 'top' : 'bottom';
}
function place() {
  if (!bar || bar.isDestroyed()) return;
  const d = screen.getDisplayMatching(bar.getBounds());
  const target = { x: d.bounds.x, y: edge === 'top' ? d.workArea.y : d.workArea.y + d.workArea.height - BAR_H, width: d.bounds.width, height: BAR_H };
  if (pinned) {
    const phys = screen.dipToScreenRect(bar, d.bounds);
    const rc = appbar.dock(bar, edge, phys, Math.round(BAR_H * d.scaleFactor));
    if (rc) { bar.setBounds(screen.screenToDipRect(bar, { x: rc.left, y: rc.top, width: rc.right - rc.left, height: rc.bottom - rc.top })); return; }
  }
  bar.setBounds(target);
}
function open(opts) {
  const d = screen.getPrimaryDisplay();
  bar = new BrowserWindow({
    width: d.bounds.width, height: BAR_H, x: d.bounds.x, y: d.workArea.y,
    frame: false, resizable: false, maximizable: false, minimizable: false, skipTaskbar: true, alwaysOnTop: true,
    title: 'سحاب — الشريط', backgroundColor: '#F4F7FB', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-topbar.js'), contextIsolation: true, nodeIntegration: false },
  });
  bar.setMovable(!pinned);
  bar.loadFile(path.join(__dirname, 'topbar.html'));
  bar.once('ready-to-show', () => { place(); bar.show(); });
  // عائم: عند السحب يُختار الحافة الأقرب عند التثبيت
  bar.on('moved', () => { if (!pinned) edge = edgeOf(bar.getBounds()); });
  bar.on('close', () => { try { appbar.undock(bar); } catch (e) {} });
  return bar;
}
function togglePin() {
  pinned = !pinned;
  if (pinned) { edge = edgeOf(bar.getBounds()); bar.setMovable(false); place(); }
  else { appbar.undock(bar); bar.setMovable(true); }
  if (bar && !bar.isDestroyed()) bar.webContents.send('bar:pinState', pinned);
  return pinned;
}
function init(handlers) {
  ipcMain.handle('bar:open', (e, key) => { handlers.open(String(key)); return true; });
  ipcMain.handle('bar:togglePin', () => togglePin());
  ipcMain.handle('bar:search', (e, text) => { handlers.search(String(text || '').slice(0, 80)); return true; });
  return open();
}
module.exports = { init, togglePin, place, get bar() { return bar; } };
