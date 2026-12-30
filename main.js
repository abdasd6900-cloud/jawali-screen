// «شاشة جوالي» لويندوز — نافذة خفيفة تفتح صفحة البرنامج من الموقع (فتصل كل التحديثات مباشرة)
// وتضيف ما لا يقدر عليه المتصفح: أي مقاس، تثبيت حقيقي على طرف الشاشة، فوق كل البرامج، التشغيل مع ويندوز.
const { app, BrowserWindow, session, ipcMain, screen, shell, Menu, Notification } = require('electron');
const net = require('net');
const appbar = require('./appbar');
const topbar = require('./topbar');
const portal = require('./portal');
const router = require('./router');
const emulator = require('./emulator');
const fs = require('fs');
const path = require('path');
let autoUpdater = null;
try { autoUpdater = require('electron-updater').autoUpdater; } catch (e) {}

const START_URL = 'https://sahabpos.net/screen/?app=exe';
const ORIGIN = 'https://sahabpos.net';
let win = null;
let docked = 'none';
let lastFit = { ar: 0.45, headerH: 44 };
let userWidth = 0;          // عرض اختاره المستخدم بسحب حافة النافذة وهي مثبتة
let applying = false;

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  openSahab(); // فتح البرنامج مرة ثانية يُظهر نافذة سحاب أيضًا
});

// ---- سحاب على الحاسوب (18/12): نافذة سحاب الكاملة، ومعها محرك مواقع الشركات (portal.js) ----
const SAHAB_URL = 'https://sahabpos.net/';
// 29/12 (owner chose: key in a local file, never in the code): the bar reads the main device from the cloud
// rows directly. The public anon key comes from «cloud.json» in the program's data folder (next to sahab-pc.log),
// e.g. {"supabaseAnonKey":"..."}. Without that file the bar keeps the last list, as before.
const SUPABASE_URL = 'https://nguksqxmoaborxorbquw.supabase.co';
const cloudConfigFile = () => path.join(app.getPath('userData'), 'cloud.json');
function cloudAnonKey() {
  try { return String(JSON.parse(fs.readFileSync(cloudConfigFile(), 'utf8')).supabaseAnonKey || ''); } catch (e) { return ''; }
}
async function readPrimaryFromCloud() {
  const key = cloudAnonKey();
  if (!key) { logLine('bar', 'الأساسي من السحابة: ملف cloud.json غير موجود أو فارغ — ما انقرأ'); return null; }
  try {
    const res = await fetch(SUPABASE_URL + '/rest/v1/device_heartbeats?select=device_id,last_seen,device_info&device_id=in.(primary-phone,primary-computer,pc-engine)', { headers: { apikey: key, Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) { logLine('bar', 'الأساسي من السحابة: رد ' + res.status); return null; }
    const rows = await res.json();
    const choice = rows.find((r) => r.device_id === 'primary-computer');
    const phone = rows.find((r) => r.device_id === 'primary-phone');
    const eng = rows.find((r) => r.device_id === 'pc-engine');
    const alive = !!(eng && eng.last_seen) && Date.now() - Date.parse(eng.last_seen) < 120000;
    return { pc: !!choice && String((choice.device_info || {}).id || '') === 'pc-engine' && alive, phoneId: phone ? String((phone.device_info || {}).id || '') : '' };
  } catch (e) { logLine('bar', 'تعذّرت قراءة الأساسي من السحابة: ' + (e && e.message)); return null; }
}
const MANUAL_URL = 'https://github.com/abdasd6900-cloud/jawali-screen/releases/latest/download/JawaliScreen-Setup.exe';
let sahabWin = null;
function logLine(place, msg) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'sahab-pc.log'), `${new Date().toISOString()} [${place}] ${msg}\n`); } catch (e) {}
  // (19/12) آخر 5 أسطر بملف «run.json»: إذا البرنامج طاح فجأة، الفتحة الجاية بتكتب بالسجل شو كان آخر إشي صار.
  try { runState.last = [...(runState.last || []), `${new Date().toISOString().slice(11, 19)} [${place}] ${String(msg).slice(0, 160)}`].slice(-5); saveRun(); } catch (e) {}
}
// 24/12: نافذة سحاب هي التي تنفّذ الطابور على الحاسوب. تبقى شغّالة (مخفية) طالما البرنامج مفتوح.
function sahabAlive() {
  return !!sahabWin && !sahabWin.isDestroyed() && !sahabWin.webContents.isCrashed();
}
function openSahab(opts = {}) {
  if (sahabWin && !sahabWin.isDestroyed()) { if (opts.hidden) return; if (sahabWin.isMinimized()) sahabWin.restore(); sahabWin.show(); sahabWin.focus(); return; }
  sahabWin = new BrowserWindow({
    width: 1280, height: 860, title: 'سحاب — v' + app.getVersion(), icon: __dirname + '/build/icon.png', autoHideMenuBar: true, show: !opts.hidden,
    webPreferences: { preload: __dirname + '/preload-sahab.js', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  sahabWin.on('page-title-updated', (e) => e.preventDefault());
  sahabWin.loadURL(SAHAB_URL, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' });
  sahabWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  sahabWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); shell.openExternal(url); } });
  sahabWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control) sahabWin.webContents.openDevTools({ mode: 'detach' });
  });
  // إغلاق نافذة سحاب يخفيها فقط: المحرك يضل يستلم طلبات الشحن من الحاسوب والمتجر
  sahabWin.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); sahabWin.hide(); } });
  sahabWin.webContents.on('render-process-gone', (e, d) => { logLine('sahab', 'صفحة سحاب توقفت: ' + d.reason); setTimeout(() => { try { sahabWin.reload(); } catch (x) {} }, 3000); });
  // 24/12: تحميل فاشل (انقطاع الإنترنت مثلاً) يُعاد بعد 10 ثوانٍ بدل أن تبقى الصفحة فارغة.
  sahabWin.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;
    logLine('sahab', `تحميل سحاب فشل (${code} ${desc}) — يُعاد بعد 10 ثوانٍ`);
    setTimeout(() => { try { if (sahabWin && !sahabWin.isDestroyed()) sahabWin.loadURL(SAHAB_URL, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' }); } catch (x) {} }, 10000);
  });
  // نافذة مدمّرة أو صفحة معطوبة: تُعاد مخفية بالتحقق كل دقيقة.
  if (!openSahab._watch) {
    openSahab._watch = setInterval(() => { if (!app.isQuitting && !sahabAlive()) { logLine('sahab', 'نافذة سحاب غير شغّالة — تُعاد مخفية'); if (sahabWin && !sahabWin.isDestroyed()) { try { sahabWin.reload(); } catch (x) {} } else openSahab({ hidden: true }); } }, 60000);
  }
}

function isAdb(d) {
  // الجوال الذي فيه "تصحيح USB" — الصفحة تطلبه بنفس الفلتر، فأول جهاز هو المطلوب
  return !!d;
}

function setupSession() {
  const ses = session.defaultSession;
  // USB: نختار الجوال تلقائيًا ونحفظ الإذن (لا نوافذ اختيار)
  ses.on('select-usb-device', (event, details, callback) => {
    event.preventDefault();
    const d = (details.deviceList || []).find(isAdb);
    callback(d ? d.deviceId : undefined);
  });
  const ALLOWED = new Set(['usb', 'hid', 'serial', 'clipboard-read', 'clipboard-sanitized-write', 'notifications']);
  const fromSite = u => (u || '').startsWith(ORIGIN);
  ses.setDevicePermissionHandler(details => fromSite(details.origin));
  ses.setPermissionCheckHandler((wc, permission, origin) => fromSite(origin) && ALLOWED.has(permission));
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(fromSite(details.requestingUrl) && ALLOWED.has(permission)));
}

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.min(wa.height, 1000), w = Math.round((h - 40) * 0.45);
  win = new BrowserWindow({
    width: w, height: h, x: wa.x + wa.width - w - 8, y: wa.y,
    minWidth: 160, minHeight: 300,
    title: 'شاشة جوالي — v' + app.getVersion(), icon: __dirname + '/build/icon.png',
    backgroundColor: '#0f1115', autoHideMenuBar: true,
    webPreferences: { preload: __dirname + '/preload.js', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.on('page-title-updated', (e) => e.preventDefault());
  win.loadURL(START_URL, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' });
  // روابط خارج البرنامج (إعدادات ويندوز، GitHub...) تفتح في مكانها الطبيعي
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/screen')) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control) win.webContents.openDevTools({ mode: 'detach' });
  });
  // نافذة شاشة الجوال مسكّرة: البرنامج كله يطلع (سحاب ونوافذ الشركات مخفية، فلا يضل شغّال بالخفاء)
  win.on('closed', () => { win = null; app.isQuitting = true; app.quit(); });
  // سحب حافة النافذة وهي مثبتة: نحجز العرض الجديد فتتحرك البرامج الأخرى بجانبها
  win.on('resized', () => {
    if (applying || docked === 'none') return;
    userWidth = win.getBounds().width; applyDock(docked);
  });
  win.on('close', () => { try { appbar.undock(win); } catch (e) {} });
  // (19/12) الصفحة الحية: النافذة صغرت أو اختفت → صفحة الشركة بترجع لنافذتها المخفية (الشغل ما بيوقف).
  for (const ev of ['minimize', 'hide']) win.on(ev, () => { try { portal.unembed('النافذة ' + (ev === 'minimize' ? 'تصغّرت' : 'اختفت')); } catch (e) {} });
}

/** المقاس المناسب لشاشة الجوال داخل منطقة العمل. */
function phoneWidth(area) {
  const frame = win.getSize()[1] - win.getContentSize()[1];
  const contentH = area.height - frame - (lastFit.headerH || 44);
  return Math.max(160, Math.round(contentH * lastFit.ar) + (win.getSize()[0] - win.getContentSize()[0]));
}

function applyDock(side) {
  if (!win) return;
  const disp = screen.getDisplayMatching(win.getBounds());
  if (side === 'none') {
    userWidth = 0;
    appbar.undock(win); docked = 'none';
    win.setAlwaysOnTop(false); win.setMovable(true); win.setResizable(true);
    applyFit(); return;
  }
  docked = side;
  win.setAlwaysOnTop(true, 'screen-saver'); win.setMovable(false);
  const wDip = userWidth || phoneWidth(disp.workArea);
  // AppBar يعمل بالبكسل الحقيقي
  const physBounds = screen.dipToScreenRect(win, disp.bounds);
  const wPx = Math.round(wDip * disp.scaleFactor);
  const rc = appbar.dock(win, side, physBounds, wPx);
  let target;
  if (rc) target = screen.screenToDipRect(win, { x: rc.left, y: rc.top, width: rc.right - rc.left, height: rc.bottom - rc.top });
  else { // بدون حجز: نلصقها بالطرف فقط
    const wa = disp.workArea;
    target = { x: side === 'left' ? wa.x : wa.x + wa.width - wDip, y: wa.y, width: wDip, height: wa.height };
  }
  applying = true; win.setBounds(target); setTimeout(() => { applying = false; }, 400);
}

function applyFit() {
  if (!win) return;
  if (docked !== 'none') { applyDock(docked); return; }
  const disp = screen.getDisplayMatching(win.getBounds());
  const wa = disp.workArea, b = win.getBounds();
  const h = Math.min(wa.height, b.height > 300 ? Math.max(b.height, 600) : wa.height);
  const w = phoneWidth({ height: h });
  win.setBounds({ x: Math.min(b.x, wa.x + wa.width - w), y: Math.max(wa.y, Math.min(b.y, wa.y + wa.height - h)), width: w, height: h });
}

// جسر TCP خام للاتصال بالجوال عبر الواي فاي (ADB on TCP)
const sockets = new Map(); let nextSock = 1;
ipcMain.handle('tcp:connect', (e, host, port) => new Promise(resolve => {
  const id = nextSock++;
  let done = false;
  const s = net.connect({ host, port: port || 5555 }, () => { done = true; resolve({ ok: true, id }); });
  s.setNoDelay(true);
  s.on('data', d => { if (win && !win.isDestroyed()) win.webContents.send('tcp:data', id, new Uint8Array(d)); });
  s.on('error', err => { if (!done) { done = true; resolve({ ok: false, error: err.message }); } if (win && !win.isDestroyed()) win.webContents.send('tcp:close', id); });
  s.on('close', () => { if (win && !win.isDestroyed()) win.webContents.send('tcp:close', id); sockets.delete(id); });
  sockets.set(id, s);
  setTimeout(() => { if (!done) { done = true; try { s.destroy(); } catch (x) {} resolve({ ok: false, error: 'انتهت مهلة الاتصال' }); } }, 8000);
}));
// 21/12 (owner: the cable kept dropping the phone's wireless link): the phone found on the network without the cable —
// the guard opens ADB port 5555 on the phone (once per boot, on a known network); this looks for it on this computer's
// own networks (each /24, 5555 only, 700 ms each, all at once). Only an address — the page still needs the phone's
// approval of this computer's key, as over the cable.
ipcMain.handle('adb:scan', async (e, port) => {
  const os = require('os');
  const p = port || 5555;
  const bases = new Set();
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' && a.family !== 4) continue;
    if (a.internal || !/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a.address)) continue;
    bases.add(a.address.split('.').slice(0, 3).join('.'));
  }
  const probe = (host) => new Promise(res => {
    let done = false; const s = net.connect({ host, port: p });
    const end = (ok) => { if (done) return; done = true; try { s.destroy(); } catch (x) {} res(ok ? host : null); };
    s.on('connect', () => end(true)); s.on('error', () => end(false)); setTimeout(() => end(false), 700);
  });
  const hosts = [];
  for (const b of bases) for (let i = 1; i < 255; i++) hosts.push(b + '.' + i);
  const found = (await Promise.all(hosts.map(probe))).filter(Boolean);
  return { ok: true, nets: [...bases], found };
});
ipcMain.handle('tcp:write', (e, id, bytes) => { const s = sockets.get(id); if (s) s.write(Buffer.from(bytes)); });
ipcMain.handle('tcp:close', (e, id) => { const s = sockets.get(id); if (s) { try { s.destroy(); } catch (x) {} sockets.delete(id); } });

ipcMain.handle('jd:version', () => app.getVersion());

// ---- حارس الجوال (20/12): الصفحة بتثبّته على الجوال، وبتحفظ رمز القفل مشفّراً هون ----
const fromScreen = (e) => { try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(ORIGIN + '/screen'); } catch (x) { return false; } };
// The guard's APK from its fixed release, checked against its published SHA-256 before it reaches the phone.
ipcMain.handle('jd:guardApk', async (e) => {
  if (!fromScreen(e)) return { ok: false, error: 'مش من صفحة شاشة جوالي' };
  // built and signed by Sahab's private repo (its key never in a repo), published to the public bucket «downloads»
  const base = 'https://nguksqxmoaborxorbquw.supabase.co/storage/v1/object/public/downloads/guard/';
  try {
    const get = async (u) => { const r = await fetch(u, { cache: 'no-store', redirect: 'follow' }); if (!r.ok) throw new Error(`${r.status} ${u.split('/').pop()}`); return Buffer.from(await r.arrayBuffer()); };
    const apk = await get(base + 'JawaliGuard.apk');
    const want = (await get(base + 'JawaliGuard.apk.sha256')).toString('utf8').trim().split(/\s+/)[0];
    const got = require('crypto').createHash('sha256').update(apk).digest('hex');
    if (!want || want !== got) return { ok: false, error: 'بصمة الملف مش مطابقة — ما بثبّته' };
    return { ok: true, bytes: new Uint8Array(apk), size: apk.length, sha256: got };
  } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});
// The screen page's own small vault (the phone's lock PIN): Windows' encryption (DPAPI), keys «screen.*» only.
const { safeStorage } = require('electron');
const screenVaultFile = () => path.join(app.getPath('userData'), 'screen-vault.json');
const screenVaultRead = () => { try { return JSON.parse(fs.readFileSync(screenVaultFile(), 'utf8')); } catch (x) { return {}; } };
ipcMain.handle('jd:vaultGet', (e, k) => {
  if (!fromScreen(e) || !/^screen\./.test(String(k)) || !safeStorage.isEncryptionAvailable()) return null;
  const v = screenVaultRead()[String(k)];
  if (!v) return null;
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch (x) { return null; }
});
ipcMain.handle('jd:vaultSet', (e, k, v) => {
  if (!fromScreen(e) || !/^screen\./.test(String(k)) || !safeStorage.isEncryptionAvailable()) return false;
  const all = screenVaultRead();
  if (v) all[String(k)] = safeStorage.encryptString(String(v)).toString('base64'); else delete all[String(k)];
  try { fs.writeFileSync(screenVaultFile(), JSON.stringify(all)); return true; } catch (x) { return false; }
});
// شريط الحالة بالنافذة الرئيسية (18/12): سحاب، الراوتر، المحاكي — كل وحدة بكلمتين
ipcMain.handle('jd:health', async () => {
  const out = { version: app.getVersion(), sahab: { open: false, beatAge: null, router: null }, emu: await emulator.brief().catch(() => null) };
  try {
    if (sahabWin && !sahabWin.isDestroyed()) {
      out.sahab.open = true;
      const s = await sahabWin.webContents.executeJavaScript('({ok: window.__sahabPcBeatOk || 0, router: window.__routerState || null})', true);
      out.sahab.beatAge = s && s.ok ? Math.round((Date.now() - s.ok) / 1000) : null;
      out.sahab.router = s ? s.router : null;
    }
  } catch (e) {}
  return out;
});
ipcMain.handle('jd:openSahab', () => { openSahab(); return true; });
// (19/12) صفحة الراوتر لصاحب المحل: نفس دخول سحاب (عنوانه من سحاب)، وسحاب بيوقف عن الراوتر وهي مفتوحة.
ipcMain.handle('jd:routerOpen', async () => {
  let address = '';
  try { if (sahabWin && !sahabWin.isDestroyed()) address = String(await sahabWin.webContents.executeJavaScript('window.__routerAddress || ""', true) || ''); } catch (x) { logLine('router', 'ما قدرت أعرف عنوان الراوتر من سحاب: ' + String(x && x.message || x)); }
  return router.openForOwner(address);
});
// (19/12) أزرار المحاكي صارت بشاشة جوالي؛ تثبيت نسخة سحاب بدّه روابط من حساب سحاب — فبتطلبها نافذة سحاب.
// (19/12) «الجهاز الأساسي» (جوال المحل / المحاكي) إعداد بسحاب — بشاشة جوالي بيتقرا وبيتغيّر من نافذة سحاب.
ipcMain.handle('jd:primaryDevice', async (e, want) => {
  if (!sahabWin || sahabWin.isDestroyed()) return { ok: false, msg: 'نافذة سحاب مسكّرة — افتحها من زر «سحاب»' };
  try {
    const arg = want === 'phone' || want === 'emulator' || want === 'pc' ? JSON.stringify(want) : 'undefined';
    const r = await sahabWin.webContents.executeJavaScript(`(window.__primaryDevice ? window.__primaryDevice(${arg}) : null)`, true);
    if (!r) return { ok: false, msg: 'سحاب لسا ما حمّل — استنى دقيقة' };
    if (want) logLine('emulator', 'الجهاز الأساسي من شاشة جوالي: ' + (r.value === 'emulator' ? 'المحاكي' : r.value === 'pc' ? 'الحاسوب (الأذن على الحاسوب)' : 'جوال المحل'));
    return { ok: true, value: r.value };
  } catch (x) { logLine('emulator', 'تغيير الجهاز الأساسي فشل: ' + String(x && x.message || x)); return { ok: false, msg: String(x && x.message || x).slice(0, 150) }; }
});
// (19/12) شو بيصير على مواقع الشركات هلا (الطابور وآخر خطوة) — من نافذة سحاب، للعرض المباشر بشاشة جوالي.
ipcMain.handle('jd:portalLive', async () => {
  if (!sahabWin || sahabWin.isDestroyed()) return { ok: false, msg: 'نافذة سحاب مسكّرة — الشحن واقف' };
  try {
    const r = await sahabWin.webContents.executeJavaScript('(window.__portalLive ? window.__portalLive() : null)', true);
    return r ? { ok: true, ...r } : { ok: false, msg: 'سحاب لسا ما حمّل' };
  } catch (x) { return { ok: false, msg: String(x && x.message || x).slice(0, 150) }; }
});
// (19/12) التعليم من شاشة جوالي: الأوامر بتتنفّذ بنافذة سحاب (هي اللي بتسجّل الخطوات وبتحفظها).
ipcMain.handle('jd:portalLearn', async (e, cmd, arg) => {
  if (!sahabWin || sahabWin.isDestroyed()) return { ok: false, msg: 'نافذة سحاب مسكّرة' };
  if (!['state', 'takeOver', 'finish', 'start', 'open'].includes(String(cmd))) return { ok: false, msg: 'أمر غلط' };
  try {
    if (cmd !== 'state') logLine('portal', 'التعليم من شاشة جوالي: بلّش ' + cmd + ' ' + JSON.stringify(arg ?? '').slice(0, 60));
    const r = await sahabWin.webContents.executeJavaScript(`(window.__portalLearn ? window.__portalLearn[${JSON.stringify(String(cmd))}](${JSON.stringify(arg ?? null)}) : null)`, true);
    if (cmd !== 'state') logLine('portal', 'التعليم من شاشة جوالي: ' + cmd + ' ← ' + JSON.stringify(r && (r.msg || r.ok)).slice(0, 200));
    return r || { ok: false, msg: 'سحاب لسا ما حمّل' };
  } catch (x) { logLine('portal', 'التعليم من شاشة جوالي فشل: ' + String(x && x.message || x)); return { ok: false, msg: String(x && x.message || x).slice(0, 150) }; }
});
ipcMain.handle('jd:emuInstallSahab', async () => {
  if (!sahabWin || sahabWin.isDestroyed()) { logLine('emulator', 'تثبيت سحاب على المحاكي: نافذة سحاب مسكّرة'); return 'افتح سحاب أول (زر «سحاب» فوق) وجرّب كمان مرة'; }
  try {
    const r = await sahabWin.webContents.executeJavaScript('(window.__emuInstallLatest ? window.__emuInstallLatest(true) : Promise.resolve("سحاب لسا ما حمّل — استنى دقيقة وجرّب"))', true);
    logLine('emulator', 'تثبيت سحاب على المحاكي: ' + String(r));
    return String(r);
  } catch (x) { logLine('emulator', 'تثبيت سحاب على المحاكي فشل: ' + String(x && x.message || x)); return 'ما زبط: ' + String(x && x.message || x).slice(0, 150); }
});
ipcMain.handle('jd:fit', (e, ar, headerH) => {
  const changed = Math.abs(ar - lastFit.ar) > 0.01;
  if (ar > 0.2 && ar < 3) lastFit = { ar, headerH: headerH || 44 };
  if (changed) userWidth = 0;        // تدوير الجوال: نرجع للمقاس المناسب
  applyFit(); return true;
});
ipcMain.handle('jd:dock', (e, side) => { applyDock(['left', 'right'].includes(side) ? side : 'none'); return docked; });
ipcMain.handle('jd:onTop', (e, on) => { if (win) win.setAlwaysOnTop(!!on); return !!on; });
ipcMain.handle('jd:autostart', (e, on) => {
  if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on });
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle('jd:state', () => ({ docked, onTop: win ? win.isAlwaysOnTop() : false, autostart: app.getLoginItemSettings().openAtLogin, version: app.getVersion() }));

// (19/12 «لما اضغط على فتح موقع الشركه بسكر برنامج شاشة جوالي» وما انكتب إشي بالسجل): كل طيحة بتنسجّل.
let runState = { clean: true, last: [] };
const runFile = () => path.join(app.getPath('userData'), 'run.json');
function saveRun() { try { fs.writeFileSync(runFile(), JSON.stringify(runState)); } catch (e) {} }
function toPage(msg) {
  const send = () => { try { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`try{report('crash', ${JSON.stringify(msg)})}catch(e){}`).catch(() => {}); } catch (e) {} };
  setTimeout(send, 15000);
}
process.on('uncaughtException', (x) => { logLine('crash', 'خطأ بالبرنامج: ' + String(x && x.stack || x).slice(0, 400)); toPage('خطأ بالبرنامج: ' + String(x && x.message || x).slice(0, 300)); });
app.on('child-process-gone', (e, d) => { const m = `جزء من البرنامج وقف: ${d.type} — ${d.reason} (رمز ${d.exitCode})`; logLine('crash', m); toPage(m); });
app.on('render-process-gone', (e, wc, d) => { const m = `صفحة وقفت: ${String(wc && wc.getURL && wc.getURL() || '').slice(0, 80)} — ${d.reason}`; logLine('crash', m); toPage(m); });
app.on('before-quit', () => { runState.clean = true; saveRun(); });
app.on('will-quit', () => { runState.clean = true; saveRun(); });
app.whenReady().then(async () => {
  try {
    const prev = JSON.parse(fs.readFileSync(runFile(), 'utf8'));
    if (prev && prev.clean === false) toPage('البرنامج سكّر فجأة المرة الماضية — آخر إشي صار: ' + (prev.last || []).join(' | '));
  } catch (e) {}
  runState = { clean: false, last: [] }; saveRun();
  // إشعارات ويندوز (التحديث) بتحتاج هوية البرنامج
  try { if (process.platform === 'win32') app.setAppUserModelId('net.sahabpos.jawali'); } catch (e) {}
  setupSession();
  portal.setup(logLine, () => win);
  // طابور السيرفر — المرحلة الأولى: مراقبة فقط (لا يلتقط ولا ينفّذ)
  try {
    require('./queue').start({ logFn: logLine, getSahabAlive: sahabAlive, getSecret: (k) => {
      const v = screenVaultRead()[String(k)];
      if (!v || !safeStorage.isEncryptionAvailable()) return null;
      try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch (x) { return null; }
    } });
  } catch (e) { logLine('queue', 'الطابور ما اشتغل: ' + (e && e.message || e)); }
  // نافذة إعداد الطابور (Ctrl+Alt+Q) — تحفظ في الخزنة المشفّرة نفسها
  try {
    const decrypt = (k) => {
      const v = screenVaultRead()[String(k)];
      if (!v || !safeStorage.isEncryptionAvailable()) return null;
      try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch (x) { return null; }
    };
    require('./queue-settings').setup({
      logFn: logLine,
      loadSecret: decrypt,
      saveSecret: (k, v) => {
        if (!/^screen\./.test(k) || !safeStorage.isEncryptionAvailable()) throw new Error('الخزنة غير متاحة');
        const all = screenVaultRead();
        all[k] = safeStorage.encryptString(String(v)).toString('base64');
        fs.writeFileSync(screenVaultFile(), JSON.stringify(all));
      },
    });
  } catch (e) { logLine('queue', 'نافذة الإعداد ما اشتغلت: ' + (e && e.message || e)); }
  // (19/12) واتساب ويب على الحاسوب
  try { require('./whatsapp').setup({ logFn: logLine, sahabFn: () => sahabWin, portalMod: portal }); } catch (e) { logLine('whatsapp', 'واتساب ويب ما اشتغل: ' + (e && e.message || e)); }
  router.setup(logLine);
  emulator.setup(logLine, (msg) => { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`try{report('emulator', ${JSON.stringify(msg)})}catch(e){}`).catch(() => {}); });
  // (18/12، 20:48–21:46: بعد ما رجع النت ضل المحرك واقف لحد ما انفتح البرنامج من جديد)
  // كل دقيقة: إذا آخر «أنا شغّال» ناجح من صفحة سحاب أقدم من 4 دقائق، والنت موجود، وما في عملية على موقع شركة،
  // بتنعمل إعادة تحميل للصفحة — وبتنكتب بالسجل (الملف + سجل شاشة جوالي).
  let lastReloadAt = 0;
  setInterval(async () => {
    try {
      if (!sahabWin || sahabWin.isDestroyed() || sahabWin.webContents.isLoading()) return;
      const st = await sahabWin.webContents.executeJavaScript('({ok: window.__sahabPcBeatOk || 0, busy: !!window.__sahabPcBusy, online: navigator.onLine})', true);
      if (!st || !st.ok) return; // الصفحة لسا ما سجّلت ولا مرة (تسجيل الدخول…): ما في شي نقارن فيه
      const age = Date.now() - st.ok;
      if (age < 4 * 60000 || !st.online || st.busy || Date.now() - lastReloadAt < 10 * 60000) return;
      lastReloadAt = Date.now();
      const msg = `نافذة سحاب ما سجّلت إنها شغّالة من ${Math.round(age / 60000)} د والنت موجود — إعادة تحميل`;
      logLine('sahab', msg);
      if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`try{report('sahab', ${JSON.stringify(msg)})}catch(e){}`).catch(() => {});
      sahabWin.webContents.reloadIgnoringCache();
    } catch (e) { /* الصفحة بتتحمّل */ }
  }, 60000);
  // افتح النافذة فورًا (الصفحة تُحمَّل بترويسة no-cache فتصل أحدث نسخة بلا انتظار)،
  // ثم امسح ذاكرة الصفحة في الخلفية دون تأخير الفتح
  createWindow();
  // الشريط العلوي: البرنامج كله من هنا (سحاب، واتساب، الشركات بنفس النافذة الكبيرة الحالية)
  const COMPANY_KEYS = { sky: 'sky', layan: 'layan', aloha: 'aloha', areen: 'areen', quickline: 'quickline' };
  topbar.init({ log: (msg) => logLine('bar', msg), setPrimary: async (id, pc) => {
    try {
      if (!sahabAlive()) { logLine('bar', 'تحويل الجهاز: سحاب غير جاهز'); return 'error'; }
      const r = await sahabWin.webContents.executeJavaScript(`(window.__barSetPrimary ? window.__barSetPrimary(${JSON.stringify(id)}, ${pc ? 'true' : 'false'}) : 'error')`, true);
      logLine('bar', 'تحويل الجهاز الأساسي من الشريط: ' + r);
      return r;
    } catch (e) { logLine('bar', 'تعذّر تحويل الجهاز: ' + (e && e.message)); return 'error'; }
  }, devices: async () => {
    try {
      if (!sahabAlive()) { logLine('bar', 'الأجهزة: سحاب غير جاهز — ما انقرأت القائمة'); return null; }
      const raw = await sahabWin.webContents.executeJavaScript('(window.__barDevices ? window.__barDevices() : null)', true);
      if (raw == null) return null;
      const v = JSON.parse(raw);
      if (v && v.error) { logLine('bar', 'حالة الأجهزة: ' + v.error); return null; }
      const list = Array.isArray(v) ? v : null;
      const cloud = list ? await readPrimaryFromCloud() : null;
      if (!list || !cloud) return list;
      return list.map((d) => {
        const isMain = d.pc ? cloud.pc : (!cloud.pc && !!cloud.phoneId && d.id === cloud.phoneId);
        return { ...d, main: isMain, pcMain: d.pc ? isMain : false };
      });
    } catch (e) { logLine('bar', 'تعذّر جلب حالة الأجهزة: ' + (e && e.message)); return null; }
  }, counts: async () => {
    try {
      if (!sahabAlive()) return null;
      const raw = await sahabWin.webContents.executeJavaScript(`(window.__barCounts ? window.__barCounts() : null)`, true);
      if (raw == null) return null;
      return JSON.parse(raw);
    } catch (e) { logLine('bar', 'تعذّر قراءة عدادات الشريط من سحاب: ' + (e && e.message)); return null; }
  }, preview: async (text) => {
    try {
      if (!sahabAlive()) openSahab({ hidden: true });
      const raw = await sahabWin.webContents.executeJavaScript(`(window.__barSearch ? window.__barSearch(${JSON.stringify(text)}) : null)`, true);
      if (raw == null) { logLine('bar', 'سحاب لم يجهز نتائج البحث بعد'); return null; }
      return JSON.parse(raw);
    } catch (e) { logLine('bar', 'تعذّر جلب نتائج البحث من سحاب: ' + (e && e.message)); return null; }
  }, search: (text) => {
    try {
      const url = SAHAB_URL.replace(/\/$/, '') + '/pos-telecom?q=' + encodeURIComponent(text);
      if (!sahabAlive()) openSahab({ hidden: true });
      sahabWin.loadURL(url, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' });
      if (sahabWin.isMinimized()) sahabWin.restore();
      sahabWin.show(); sahabWin.focus(); logLine('bar', 'بحث في سحاب من الشريط: ' + text);
    } catch (e) { logLine('bar', 'تعذّر البحث في سحاب: ' + (e && e.message)); }
  }, open: (key) => {
    try {
      if (key === 'sahab') { openSahab(); return; }
      if (key === 'messages') {
        if (!sahabAlive()) openSahab({ hidden: true });
        sahabWin.loadURL(SAHAB_URL.replace(/\/$/, '') + '/messages', { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' });
        if (sahabWin.isMinimized()) sahabWin.restore();
        sahabWin.show(); sahabWin.focus(); logLine('bar', 'فتح الرسائل من الشريط'); return;
      }
      const k = key === 'whatsapp' ? 'whatsapp' : COMPANY_KEYS[key];
      if (!k) { logLine('bar', 'مفتاح غير معروف: ' + key); return; }
      const w = portal.ensureTab(k);
      w.show(); w.focus(); logLine('bar', 'فتح ' + k + ' من الشريط');
    } catch (e) { logLine('bar', 'تعذّر الفتح: ' + (e && e.message)); }
  } });
  openSahab();
  session.defaultSession.clearCache().catch(() => {});
  screen.on('display-metrics-changed', () => { if (docked !== 'none') setTimeout(() => applyDock(docked), 300); });
  // تحديث البرنامج نفسه تلقائيًا: يُحمَّل بصمت ويُثبَّت عند الإغلاق التالي
  // (18/12) كل خطوة بالتحديث تنكتب: على الشاشة + سجل شاشة جوالي (jawali_logs) + ملف sahab-pc.log
  const upd = (msg, show) => {
    logLine('update', msg);
    const js = show ? `try{log(${JSON.stringify(msg)})}catch(e){}` : `try{report('update', ${JSON.stringify(msg)})}catch(e){}`;
    // الصفحة لسا ما تحمّلت؟ نخزّن الرسالة ونبعتها أول ما تجهز (ما تضيع)
    if (!win || win.isDestroyed()) return;
    if (win.webContents.isLoading()) { updQ.push(js); return; }
    win.webContents.executeJavaScript(js).catch(() => {});
  };
  const updQ = [];
  if (win) win.webContents.on('did-finish-load', () => {
    for (const js of updQ.splice(0)) win.webContents.executeJavaScript(js).catch(() => {});
  });
  upd('نسخة البرنامج v' + app.getVersion(), false);
  if (!app.isPackaged) upd('البرنامج غير مثبّت (نسخة تطوير) — لا تحديث تلقائي', false);
  else if (!autoUpdater) upd('⚠️ أداة التحديث غير موجودة بالبرنامج — نزّل النسخة الجديدة يدويًا: ' + MANUAL_URL, true);
  if (autoUpdater && app.isPackaged) {
    autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
    let lastPct = -1, fails = 0, readyVersion = '';
    autoUpdater.on('checking-for-update', () => upd('فحص تحديث البرنامج…', false));
    autoUpdater.on('update-not-available', (i) => { fails = 0; upd('لا تحديث — البرنامج على آخر نسخة v' + app.getVersion() + (i && i.version ? ` (المنشورة v${i.version})` : ''), false); });
    // (19/12) «يعطيني إشعار أو يظهر نسبة التقدم»: إشعار ويندوز أول التنزيل وآخره، والنسبة بالشريط فوق وعلى أيقونة البرنامج بشريط المهام.
    let dlVersion = '', lastShown = 0;
    const notify = (title, body) => {
      try {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, icon: path.join(__dirname, 'build/icon.png') });
        n.on('click', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
        n.show();
      } catch (e) { logLine('update', 'إشعار ويندوز ما طلع: ' + (e && e.message || e)); }
    };
    const toPage = (js) => { if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.executeJavaScript(`try{${js}}catch(e){}`).catch(() => {}); };
    const taskbar = (v) => { try { if (win && !win.isDestroyed()) win.setProgressBar(v); } catch (e) {} };
    autoUpdater.on('update-available', (i) => {
      dlVersion = (i && i.version) || '';
      upd(`⬇️ في نسخة جديدة v${dlVersion} — عم تتحمّل…`, true);
      notify('شاشة جوالي — تحديث', `⬇️ نسخة جديدة v${dlVersion} عم تتنزّل. خلّي البرنامج مفتوح.`);
      toPage(`window.__exeUpdateProgress&&window.__exeUpdateProgress(${JSON.stringify({ v: dlVersion, pct: 0 })})`);
      taskbar(0.01);
    });
    autoUpdater.on('download-progress', (p) => {
      const pct = Math.floor((p && p.percent) || 0);
      if (pct >= lastPct + 10 || pct === 100) { lastPct = pct; upd(`تحميل التحديث ${pct}%`, false); }
      taskbar(Math.max(0.01, ((p && p.percent) || 0) / 100));
      if (Date.now() - lastShown < 1000 && pct < 100) return;          // الشريط مرة بالثانية بالكتير
      lastShown = Date.now();
      toPage(`window.__exeUpdateProgress&&window.__exeUpdateProgress(${JSON.stringify({ v: dlVersion, pct, got: (p && p.transferred) || 0, total: (p && p.total) || 0, bps: (p && p.bytesPerSecond) || 0 })})`);
    });
    autoUpdater.on('update-downloaded', (i) => {
      fails = 0; readyVersion = (i && i.version) || '?';
      taskbar(-1);
      notify('شاشة جوالي — التحديث جاهز', `✅ النسخة v${readyVersion} تنزّلت. افتح البرنامج واضغط «أعد التشغيل للتحديث».`);
      upd(`✅ التحديث v${readyVersion} جاهز — اضغط «أعد التشغيل للتحديث» فوق، أو بيتثبّت لما تسكّر البرنامج`, true);
      // (18/12: 1.0.8 ما وصل ساعة كاملة) شريط بالنافذة بزر تحديث فوري بدل ما يستنى إغلاق البرنامج
      if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`try{window.__exeUpdateReady&&window.__exeUpdateReady(${JSON.stringify(readyVersion)})}catch(e){}`).catch(() => {});
    });
    // زر «أعد التشغيل للتحديث» + «بحث عن تحديثات» من الصفحة
    ipcMain.handle('jd:installUpdate', () => { upd('تثبيت التحديث الآن (إعادة تشغيل البرنامج)', false); app.isQuitting = true; setImmediate(() => autoUpdater.quitAndInstall(true, true)); return true; });
    ipcMain.handle('jd:checkUpdate', async () => {
      if (readyVersion) return { state: 'ready', version: readyVersion };
      try { const r = await autoUpdater.checkForUpdates(); const v = r && r.updateInfo && r.updateInfo.version; return { state: v && v !== app.getVersion() ? 'downloading' : 'current', version: v || app.getVersion() }; }
      catch (e) { upd('❌ البحث عن تحديث فشل: ' + String(e && e.message || e).slice(0, 200), true); return { state: 'error', error: String(e && e.message || e).slice(0, 200) }; }
    });
    autoUpdater.on('error', (e) => {
      fails++;
      try { if (win && !win.isDestroyed()) win.setProgressBar(-1); } catch (x) {}
      try { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`try{window.__exeUpdateProgress&&window.__exeUpdateProgress({fail:true})}catch(e){}`).catch(() => {}); } catch (x) {}
      upd(`❌ تحديث البرنامج فشل (${fails}): ${(e && e.message || String(e)).slice(0, 300)}`, fails >= 3);
      if (fails === 3) upd('نزّل النسخة الجديدة يدويًا وثبّتها فوق القديمة: ' + MANUAL_URL, true);
    });
    const check = () => { lastPct = -1; autoUpdater.checkForUpdates().catch(() => {}); };
    // كل ساعة (كان كل 6 ساعات)
    setTimeout(check, 15000); setInterval(check, 3600 * 1000);
  }
});
app.on('before-quit', () => { app.isQuitting = true; try { if (win) appbar.undock(win); } catch (e) {} });
// نافذة شاشة الجوال مسكّرة = البرنامج يطلع (سحاب والمحرك معه)
app.on('window-all-closed', () => app.quit());
