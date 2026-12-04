// «شاشة جوالي» لويندوز — نافذة خفيفة تفتح صفحة البرنامج من الموقع (فتصل كل التحديثات مباشرة)
// وتضيف ما لا يقدر عليه المتصفح: أي مقاس، تثبيت حقيقي على طرف الشاشة، فوق كل البرامج، التشغيل مع ويندوز.
const { app, BrowserWindow, session, ipcMain, screen, shell, Menu } = require('electron');
const appbar = require('./appbar');

const START_URL = 'https://sahabpos.net/screen/?app=exe';
const ORIGIN = 'https://sahabpos.net';
let win = null;
let docked = 'none';
let lastFit = { ar: 0.45, headerH: 44 };

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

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
  ses.setDevicePermissionHandler(details => details.origin === ORIGIN || (details.origin || '').startsWith(ORIGIN));
  ses.setPermissionCheckHandler((wc, permission, origin) => (origin || '').startsWith(ORIGIN));
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb((details.requestingUrl || '').startsWith(ORIGIN)));
}

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.min(wa.height, 1000), w = Math.round((h - 40) * 0.45);
  win = new BrowserWindow({
    width: w, height: h, x: wa.x + wa.width - w - 8, y: wa.y,
    minWidth: 160, minHeight: 300,
    title: 'شاشة جوالي', icon: __dirname + '/build/icon.png',
    backgroundColor: '#0f1115', autoHideMenuBar: true,
    webPreferences: { preload: __dirname + '/preload.js', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.loadURL(START_URL);
  // روابط خارج البرنامج (إعدادات ويندوز، GitHub...) تفتح في مكانها الطبيعي
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/screen')) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control) win.webContents.openDevTools({ mode: 'detach' });
  });
  win.on('closed', () => { win = null; });
  win.on('close', () => { try { appbar.undock(win); } catch (e) {} });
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
    appbar.undock(win); docked = 'none';
    win.setAlwaysOnTop(false); win.setMovable(true); win.setResizable(true);
    applyFit(); return;
  }
  docked = side;
  win.setAlwaysOnTop(true, 'screen-saver'); win.setMovable(false);
  const wDip = phoneWidth(disp.workArea);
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
  win.setBounds(target);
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

ipcMain.handle('jd:version', () => app.getVersion());
ipcMain.handle('jd:fit', (e, ar, headerH) => { if (ar > 0.2 && ar < 3) lastFit = { ar, headerH: headerH || 44 }; applyFit(); return true; });
ipcMain.handle('jd:dock', (e, side) => { applyDock(['left', 'right'].includes(side) ? side : 'none'); return docked; });
ipcMain.handle('jd:onTop', (e, on) => { if (win) win.setAlwaysOnTop(!!on); return !!on; });
ipcMain.handle('jd:autostart', (e, on) => {
  if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on });
  return app.getLoginItemSettings().openAtLogin;
});
ipcMain.handle('jd:state', () => ({ docked, onTop: win ? win.isAlwaysOnTop() : false, autostart: app.getLoginItemSettings().openAtLogin, version: app.getVersion() }));

app.whenReady().then(() => {
  setupSession();
  createWindow();
  screen.on('display-metrics-changed', () => { if (docked !== 'none') setTimeout(() => applyDock(docked), 300); });
});
app.on('before-quit', () => { try { if (win) appbar.undock(win); } catch (e) {} });
app.on('window-all-closed', () => app.quit());
