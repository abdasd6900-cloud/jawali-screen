// راوتر الرسائل (تيندا 4G06 وغيره): نافذة مخفية خاصة فيه، منفصلة عن مواقع الشركات — ما بتزاحم الشحن.
// سحاب بيعطي الأوامر (فتح الصفحة، تنفيذ خطوة)؛ هون بس الإيدين. مسموح بس عناوين الشبكة الداخلية.
const { BrowserWindow, ipcMain, app } = require('electron');
const path = require('path');

const ORIGIN = 'https://sahabpos.net';
let win = null;
let log = () => {};
// (19/12) الراوتر بيقبل دخول واحد بس: صاحب المحل بيفتح نفس هالنافذة (نفس الدخول)، وسحاب بيوقف عن الراوتر وهي مفتوحة.
let ownerOpen = false;
let blurT = null;
const OWNER_BUSY = 'صاحب المحل فاتح صفحة الراوتر'; 

function fromSahab(e) {
  try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(ORIGIN); } catch (x) { return false; }
}
/** Only the shop's own network: 192.168.x.x / 10.x.x.x / 172.16–31.x.x (never a site on the internet). */
function localUrl(u) {
  try {
    const x = new URL(String(u));
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return false;
    const h = x.hostname;
    return /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) || /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
      || /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h) || h === 'tendawifi.com';
  } catch (e) { return false; }
}
function routerWin() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    show: false, width: 1200, height: 860, title: 'سحاب — راوتر الرسائل', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build/icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, partition: 'persist:router', backgroundThrottling: false },
  });
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
  const ownerDone = (why) => { if (ownerOpen) { ownerOpen = false; clearTimeout(blurT); log('router', 'صفحة الراوتر ' + why + ' — سحاب رجع يستعمل الراوتر'); } };
  win.on('hide', () => ownerDone('تسكّرت'));
  win.on('minimize', () => ownerDone('تصغّرت'));
  // (19/12) تركها مفتوحة ورا الشاشات: بعد دقيقة بدون ما يرجعلها، سحاب بيرجع يقرأ الرسائل (ما بتضيع طلبات الزبائن).
  win.on('blur', () => { clearTimeout(blurT); if (ownerOpen) blurT = setTimeout(() => ownerDone('ضلت مفتوحة ورا الشاشات دقيقة'), 60000); });
  win.on('focus', () => clearTimeout(blurT));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!localUrl(url)) { e.preventDefault(); log('router', 'منع فتح صفحة خارج الشبكة: ' + url); } });
  win.webContents.on('render-process-gone', (e, d) => log('router', 'صفحة الراوتر توقفت: ' + d.reason));
  return win;
}

function setup(logFn) {
  log = logFn || log;
  ipcMain.handle('router:load', (e, url, timeoutMs) => {
    if (!fromSahab(e)) return { ok: false, error: 'ممنوع' };
    if (!localUrl(url)) return { ok: false, error: 'العنوان ليس من الشبكة الداخلية' };
    if (ownerOpen) return { ok: false, error: OWNER_BUSY, owner: true };
    const w = routerWin();
    return new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(t); w.webContents.removeListener('did-finish-load', okF); w.webContents.removeListener('did-fail-load', badF); resolve(r); };
      const okF = () => finish({ ok: true, url: w.webContents.getURL() });
      const badF = (ev, code, desc, u, isMain) => { if (isMain && code !== -3) finish({ ok: false, error: desc || ('خطأ ' + code), url: u }); };
      const t = setTimeout(() => finish({ ok: false, error: 'timeout', url: w.webContents.getURL() }), timeoutMs > 0 ? timeoutMs : 20000);
      w.webContents.on('did-finish-load', okF);
      w.webContents.on('did-fail-load', badF);
      w.loadURL(String(url)).catch(() => {});
    });
  });
  // A step on the router's page: the script's value (a promise is awaited), as JSON text.
  ipcMain.handle('router:eval', async (e, script, timeoutMs) => {
    if (!fromSahab(e)) return JSON.stringify({ ok: false, error: 'ممنوع' });
    if (ownerOpen) return JSON.stringify({ ok: false, error: OWNER_BUSY, owner: true });
    const w = routerWin();
    if (!localUrl(w.webContents.getURL())) return JSON.stringify({ ok: false, error: 'صفحة الراوتر غير مفتوحة' });
    try {
      const run = w.webContents.executeJavaScript(String(script), true);
      const out = await Promise.race([run, new Promise((r) => setTimeout(() => r('{"ok":false,"error":"timeout"}'), timeoutMs > 0 ? timeoutMs : 15000))]);
      return typeof out === 'string' ? out : JSON.stringify(out);
    } catch (x) { return JSON.stringify({ ok: false, error: 'eval_failed: ' + String(x && x.message || x).slice(0, 200) }); }
  });
  ipcMain.handle('router:show', (e, show) => {
    if (!fromSahab(e)) return false;
    const w = routerWin();
    if (show) { w.show(); w.focus(); } else w.hide();
    return true;
  });
  ipcMain.handle('router:url', (e) => (fromSahab(e) && win && !win.isDestroyed() ? win.webContents.getURL() : ''));
  ipcMain.handle('router:owner', (e) => (fromSahab(e) ? ownerOpen : false));
}

/** صاحب المحل بيفتح صفحة الراوتر: نفس نافذة سحاب (نفس الدخول — الراوتر بيطلّع حدا إذا انفتح من مكانين). */
async function openForOwner(address) {
  const w = routerWin();
  ownerOpen = true;
  log('router', 'صاحب المحل فتح صفحة الراوتر من شاشة جوالي — سحاب وقف عن الراوتر لحد ما تتسكر (الرسائل من شريحة الجوال)');
  if (!localUrl(w.webContents.getURL())) {
    const base = /^https?:\/\//.test(address || '') ? address : (address ? 'http://' + address : '');
    if (!base || !localUrl(base)) { ownerOpen = false; log('router', 'فتح صفحة الراوتر ما زبط: عنوانه مش معروف (افتح سحاب أول)'); return { ok: false, msg: 'عنوان الراوتر مش معروف — افتح سحاب أول' }; }
    w.loadURL(base).catch(() => {});
  }
  w.show(); w.focus();
  return { ok: true };
}

module.exports = { setup, openForOwner };
