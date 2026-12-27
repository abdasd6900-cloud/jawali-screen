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
// نتائج البحث: نافذة صغيرة تحت حقل البحث، تُفتح عند الكتابة وتُغلق عند الاختيار أو Esc.
let results = null;
function showResults(items) {
  if (!bar || bar.isDestroyed()) return;
  const b = bar.getBounds();
  const w = 420, h = Math.min(420, 16 + items.length * 52 + 8);
  const x = Math.round(b.x + b.width / 2 - w / 2);
  const y = b.y + b.height + 2;
  if (!results || results.isDestroyed()) {
    results = new BrowserWindow({
      width: w, height: h, x, y, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
      backgroundColor: '#FFFFFF',
      webPreferences: { preload: path.join(__dirname, 'preload-results.js'), contextIsolation: true, nodeIntegration: false },
    });
    results.loadFile(path.join(__dirname, 'results.html'));
    results.on('blur', () => hideResults());
  }
  results.setBounds({ x, y, width: w, height: h });
  const send = () => results.webContents.send('results:items', items);
  if (results.webContents.isLoading()) results.webContents.once('did-finish-load', send); else send();
  results.showInactive();
}
function hideResults() {
  if (results && !results.isDestroyed()) results.hide();
}
function init(handlers) {
  ipcMain.handle('bar:open', (e, key) => { handlers.open(String(key)); return true; });
  ipcMain.handle('bar:preview', async (e, text) => {
    const items = await handlers.preview(String(text || '').slice(0, 80));
    if (items == null) { showResults([{ kind: 'info', title: 'سحاب ما جهز بعد', sub: 'افتح سحاب وأعد المحاولة', q: '' }]); return true; }
    if (!items.length) { hideResults(); return true; }
    showResults(items);
    return true;
  });
  ipcMain.handle('bar:hideResults', () => { hideResults(); return true; });
  ipcMain.handle('bar:pick', (e, q) => { hideResults(); if (q) handlers.search(String(q).slice(0, 80)); return true; });
  ipcMain.handle('bar:togglePin', () => togglePin());
  ipcMain.handle('bar:search', (e, text) => { handlers.search(String(text || '').slice(0, 80)); return true; });
  return open();
}
module.exports = { init, togglePin, place, hideResults, get bar() { return bar; } };
