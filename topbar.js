// الشريط العلوي: نافذة أفقية بعرض شاشة الحاسوب كاملة، مثبتة عند الحافة العلوية (تحجز مكانها) أو عائمة تُسحب إلى الحافة الأخرى.
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const appbar = require('./appbar');
const BAR_H = 52; // بكسل منطقي (DIP)
let bar = null, pinned = true, edge = 'top';
let handlersLog = null;

function edgeOf(b) {
  const d = screen.getDisplayMatching(b);
  const wa = d.workArea;
  const cy = b.y + b.height / 2;
  return cy < wa.y + wa.height / 2 ? 'top' : 'bottom';
}
function place() {
  if (!bar || bar.isDestroyed()) return;
  // نافذة غير قابلة للتغيير الحجم (resizable:false) تتغيّر أبعادها عند setBounds على ويندوز (3 نقاط زيادة في الارتفاع):
  // نفتح قابلية التغيير أثناء الوضع فقط، ثم نُغلقها بعد أن يستقر الموضع
  bar.setResizable(true);
  setTimeout(() => { if (bar && !bar.isDestroyed()) bar.setResizable(false); }, 500);
  const d = screen.getDisplayMatching(bar.getBounds());
  const target = { x: d.bounds.x, y: edge === 'top' ? d.workArea.y : d.workArea.y + d.workArea.height - BAR_H, width: d.bounds.width, height: BAR_H };
  if (pinned) {
    const phys = screen.dipToScreenRect(bar, d.bounds);
    const rc = appbar.dock(bar, edge, phys, Math.round(BAR_H * d.scaleFactor));
    if (rc) {
      const dip = screen.screenToDipRect(bar, { x: rc.left, y: rc.top, width: rc.right - rc.left, height: rc.bottom - rc.top });
      if (handlersLog) handlersLog(`diag(before-setBounds): target=${JSON.stringify(dip)} getBounds=${JSON.stringify(bar.getBounds())} getPosition=${JSON.stringify(bar.getPosition())} content=${JSON.stringify(bar.getContentBounds())}`);
      if (handlersLog) handlersLog(`diag(win32 before-dock): GetWindowRect=${JSON.stringify(appbar.getWindowRect(bar))}`);
      const nat = appbar.setWindowRect(bar, rc);
      if (handlersLog) handlersLog(`diag(win32 after-native): GetWindowRect=${JSON.stringify(appbar.getWindowRect(bar))}`);
      startPositionWatch();
      hookAppBarNotify();
      setTimeout(() => { if (bar && !bar.isDestroyed() && handlersLog) { const r = appbar.setWindowRect(bar, rc); handlersLog(`diag(win32 reapply+300ms): ok=${r.ok} GetWindowRect=${JSON.stringify(appbar.getWindowRect(bar))}`); } }, 300);
      if (handlersLog) handlersLog(`diag(native SetWindowPos): ok=${nat.ok} err=${nat.err} rc=${JSON.stringify(rc)} after=${JSON.stringify(bar.getBounds())}`);
      if (!nat.ok) { if (handlersLog) handlersLog(`خطأ في وضع الشريط عبر النظام، رجعنا لـ setBounds: ${nat.err}`); bar.setBounds(dip); }
      if (handlersLog) handlersLog(`diag(sync-after-setBounds): getBounds=${JSON.stringify(bar.getBounds())} getPosition=${JSON.stringify(bar.getPosition())} content=${JSON.stringify(bar.getContentBounds())}`);
      setTimeout(() => { if (bar && !bar.isDestroyed() && handlersLog) handlersLog(`diag(tick): getBounds=${JSON.stringify(bar.getBounds())} content=${JSON.stringify(bar.getContentBounds())}`); }, 0);
      logActual('after-setBounds');
      if (!nat.ok) { bar.setPosition(dip.x, dip.y); bar.setSize(dip.width, dip.height); }
      logActual('after-setPosition');
      if (handlersLog) handlersLog(`placement: scale=${d.scaleFactor} display=${JSON.stringify(d.bounds)} work=${JSON.stringify(d.workArea)} phys=${JSON.stringify(phys)} appbarRc=${JSON.stringify(rc)} dip=${JSON.stringify(dip)}`);
      followResults();
      return;
    }
  }
  if (handlersLog) handlersLog(`placement (unpinned or docking failed): display=${JSON.stringify(d.bounds)} work=${JSON.stringify(d.workArea)} target=${JSON.stringify(target)}`);
  bar.setBounds(target);
  logActual('after-fallback');
  followResults();
}
// التقاط إشعار الشريط (ABN_POSCHANGED = WM_USER+77) من ويندوز، وإعادة وضعه عند وصوله
// مع تحديد معدل (مرة كل ثانية) لتفادي حلقة مع ABM_SETPOS، ويُسجَّل كل إشعار يصل
let appbarHooked = false, lastNotifyPlaceAt = 0;
function hookAppBarNotify() {
  if (appbarHooked || !bar || bar.isDestroyed() || typeof bar.hookWindowMessage !== 'function') return;
  appbarHooked = true;
  try {
    bar.hookWindowMessage(0x0400 + 77, (wParam, lParam) => {
      if (handlersLog) handlersLog(`diag(appbar notify): wParam=${String(wParam)} lParam=${String(lParam)}`);
      const now = Date.now();
      if (now - lastNotifyPlaceAt < 1000) return;
      lastNotifyPlaceAt = now;
      if (pinned) setTimeout(place, 0);
    });
    if (handlersLog) handlersLog('diag(appbar notify): hook installed');
  } catch (e) { if (handlersLog) handlersLog(`خطأ في تفعيل التقاط إشعار الشريط: ${e && e.message || e}`); }
}
// مراقب تشخيصي: يسجّل فقط لحظة تغيّر الموضع الفعلي للشريط من ويندوز (بدون تغيير سلوك)
let watchTimer = null, lastWatchRect = null;
function startPositionWatch() {
  if (watchTimer) return;
  watchTimer = setInterval(() => {
    if (!bar || bar.isDestroyed()) { clearInterval(watchTimer); watchTimer = null; return; }
    const r = appbar.getWindowRect(bar);
    const key = JSON.stringify(r);
    if (r && key !== lastWatchRect) {
      if (lastWatchRect !== null && handlersLog) handlersLog(`diag(watch changed): ${lastWatchRect} -> ${key}`);
      lastWatchRect = key;
    }
  }, 200);
}
// تسجيل الموضع الفعلي للنافذة بعد التثبيت، لمعرفة إن كانت ويندوز تنقلها
function logActual(tag) {
  if (!handlersLog || !bar || bar.isDestroyed()) return;
  const b = bar.getBounds();
  const p = screen.dipToScreenRect(bar, b);
  handlersLog(`actual(${tag}): dip=${JSON.stringify(b)} phys=${JSON.stringify(p)}`);
  setTimeout(() => { if (bar && !bar.isDestroyed() && handlersLog) { const b2 = bar.getBounds(); handlersLog(`actual(${tag}+1s): dip=${JSON.stringify(b2)}`); } }, 1000);
}
function open(opts) {
  const d = screen.getPrimaryDisplay();
  bar = new BrowserWindow({
    width: d.bounds.width, height: BAR_H, x: d.bounds.x, y: d.workArea.y,
    frame: false, thickFrame: false, resizable: false, maximizable: false, minimizable: false, skipTaskbar: true, alwaysOnTop: true,
    title: 'سحاب — الشريط', backgroundColor: '#FAF6EC', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-topbar.js'), contextIsolation: true, nodeIntegration: false },
  });
  bar.setMovable(!pinned);
  bar.loadFile(path.join(__dirname, 'topbar.html'));
  bar.once('ready-to-show', () => { place(); bar.show(); });
  // عائم: عند السحب يُختار الحافة الأقرب عند التثبيت
  bar.on('moved', () => { logActual('moved'); if (!pinned) edge = edgeOf(bar.getBounds()); followResults(); });
  bar.on('blur', () => setTimeout(() => { if (!results || results.isDestroyed() || !results.isFocused()) hideResults(); }, 150));
  bar.on('close', () => { try { appbar.undock(bar); } catch (e) {} });
  return bar;
}
function togglePin() {
  pinned = !pinned;
  if (pinned) { edge = edgeOf(bar.getBounds()); bar.setMovable(false); place(); }
  else { appbar.undock(bar); bar.setMovable(true); }
  followResults();
  if (bar && !bar.isDestroyed()) bar.webContents.send('bar:pinState', pinned);
  return pinned;
}
// نتائج البحث: نافذة صغيرة تحت حقل البحث، تُفتح عند الكتابة وتُغلق عند الاختيار أو Esc.
let results = null;
function resultsBox(count) {
  const b = bar.getBounds();
  const w = 420, h = Math.min(420, 16 + count * 52 + 8);
  return { x: Math.round(b.x + b.width / 2 - w / 2), y: b.y + b.height + 2, width: w, height: h };
}
// يتبع الشريط: عند نقله أو تثبيته إلى الحافة الأخرى تتحرك النتائج معه
function followResults() {
  if (!results || results.isDestroyed() || !results.isVisible() || !bar || bar.isDestroyed()) return;
  const b = bar.getBounds();
  const w = 420, h = results.getBounds().height;
  const y = edgeOf(b) === 'top' ? b.y + b.height + 2 : b.y - h - 2;
  results.setBounds({ x: Math.round(b.x + b.width / 2 - w / 2), y, width: w, height: h });
}
function showResults(items) {
  if (!bar || bar.isDestroyed()) return;
  const box = resultsBox(items.length);
  const { x, y, width: w, height: h } = box;
  if (!results || results.isDestroyed()) {
    results = new BrowserWindow({
      width: w, height: h, x, y, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
      backgroundColor: '#FFFFFF',
      webPreferences: { preload: path.join(__dirname, 'preload-results.js'), contextIsolation: true, nodeIntegration: false },
    });
    results.loadFile(path.join(__dirname, 'results.html'));
  }
  results.setBounds({ x, y: edgeOf(bar.getBounds()) === 'top' ? y : bar.getBounds().y - h - 2, width: w, height: h });
  const send = () => results.webContents.send('results:items', items);
  if (results.webContents.isLoading()) results.webContents.once('did-finish-load', send); else send();
  results.showInactive();
}
function hideResults() {
  if (results && !results.isDestroyed()) results.hide();
}
// قائمة الأجهزة: نافذة مستقلة تحت الشريط حتى لا تُقصّ بارتفاع الشريط
let devWin = null;
function devWindow() {
  if (devWin && !devWin.isDestroyed()) return devWin;
  devWin = new BrowserWindow({
    width: 260, height: 60, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
    backgroundColor: '#FFFFFF',
    webPreferences: { preload: path.join(__dirname, 'preload-devices.js'), contextIsolation: true, nodeIntegration: false },
  });
  devWin.loadFile(path.join(__dirname, 'devices.html'));
  devWin.on('blur', () => setTimeout(() => { if (devWin && !devWin.isDestroyed()) devWin.hide(); }, 150));
  return devWin;
}
function toggleDevices(items, anchorLeft) {
  if (!bar || bar.isDestroyed()) return false;
  if (devWin && !devWin.isDestroyed() && devWin.isVisible()) { devWin.hide(); return false; }
  const w = devWindow();
  const b = bar.getBounds();
  const list = Array.isArray(items) ? items : [];
  const W = 260, H = Math.min(360, Math.max(1, list.length) * 44 + 16);
  const x = Math.min(b.x + Math.round(Number(anchorLeft) || 0), b.x + b.width - W - 4);
  const y = edgeOf(b) === 'top' ? b.y + b.height + 2 : b.y - H - 2;
  w.setBounds({ x, y, width: W, height: H });
  const send = () => w.webContents.send('devices:items', list);
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
  w.show();
  w.focus();
  return true;
}
function init(handlers) {
  handlersLog = handlers.log || null;
  // عدادات الشريط: كل 15 ثانية، من سحاب فقط (قراءة)، وتُرسل للشريط. فشل القراءة يُسجَّل ولا يُعرض رقم خاطئ.
  setInterval(async () => {
    if (!bar || bar.isDestroyed() || !handlers.counts) return;
    try {
      const c = await handlers.counts();
      if (c && !c.error && !bar.isDestroyed()) bar.webContents.send('bar:counts', c);
      else if (c && c.error && handlersLog) handlersLog(`تعذّر قراءة عدادات الشريط: ${c.error}`);
    } catch (e) { if (handlersLog) handlersLog(`تعذّر قراءة عدادات الشريط: ${e && e.message || e}`); }
  }, 15000);
  ipcMain.handle('bar:open', (e, key) => { handlers.open(String(key)); return true; });
  ipcMain.handle('bar:preview', async (e, text) => {
    const items = await handlers.preview(String(text || '').slice(0, 80));
    if (items == null) { showResults([{ kind: 'info', title: 'سحاب ما جهز بعد', sub: 'افتح سحاب وأعد المحاولة', q: '' }]); return true; }
    if (!items.length) { hideResults(); return true; }
    showResults(items);
    return true;
  });
  ipcMain.handle('bar:hideResults', () => { hideResults(); return true; });
  ipcMain.handle('bar:devMenu', (e, items, anchorLeft) => toggleDevices(items, anchorLeft));
  ipcMain.handle('devices:pick', (e, i) => {
    if (devWin && !devWin.isDestroyed()) devWin.hide();
    if (bar && !bar.isDestroyed()) bar.webContents.send('bar:devChosen', Number(i));
    return true;
  });
  ipcMain.handle('bar:devices', () => handlers.devices());
  ipcMain.handle('bar:setPrimary', (e, id, pc) => handlers.setPrimary(String(id || ''), !!pc));
  ipcMain.handle('bar:pick', (e, q) => { hideResults(); if (q) handlers.search(String(q).slice(0, 80)); return true; });
  ipcMain.handle('bar:togglePin', () => togglePin());
  ipcMain.handle('bar:search', (e, text) => { handlers.search(String(text || '').slice(0, 80)); return true; });
  return open();
}
module.exports = { init, togglePin, place, hideResults, get bar() { return bar; } };
