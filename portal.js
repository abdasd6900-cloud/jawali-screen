// محرك مواقع الشركات على الحاسوب (سكاي، ليان، ألوها، أرين): لكل شركة نافذة مخفية محفوظة الجلسة.
// نفس الأوامر الخمسة اللي بالجوال (SkyRechargeModule): فتح صفحة، تنفيذ خطوة، عرض/إخفاء، تبديل الشركة، المفتوح.
// «العقل» (شو يعبّي وشو يكبس) بسحاب نفسه — هون بس الإيدين.
const { BrowserWindow, WebContentsView, ipcMain, safeStorage, app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const ORIGIN = 'https://sahabpos.net';
const LABELS = { sky: 'سكاي', layan: 'ليان', areen: 'أرين', aloha: 'ألوها', quickline: 'كويك لاين', main: 'الموقع', whatsapp: 'واتساب' };
// (19/12) واتساب ويب: نفس الحاضن والعرض الحي، بس جلسة خاصة فيه، وبدون أدوات مواقع الشركات.
// (19/12) «بدي الإعدادات كأنه فتح من جوال على جوال، مش سطح مكتب»: صفحات الشركات بتنفتح بهوية جوال وبعرض جوال —
// نفس شكل الموقع اللي على جوال المحل (والخطوات اللي تعلّمها البرنامج هناك). واتساب ويب بيضل سطح مكتب.
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const PHONE_W = 412, PHONE_H = 915;
// (19/12 صورة: الصفحة صغيرة ومقصوصة) — «جوال» حقيقي: محاكاة شاشة جوال بكروميوم (عرض 412، والصفحات اللي ما إلها
// إعداد جوال بتنرسم عريضة وبتتصغّر لتدخل — متل متصفح الجوال بالضبط)، و«scale» بيكبّرها لتعبّي عرض المكان.
function phoneView(wc, width) {
  // (19/12 «لما اضغط على فتح موقع الشركه بسكر برنامج شاشة جوالي») — محاكاة الجهاز (enableDeviceEmulation) كانت بتطيّح
  // البرنامج كله؛ رجعنا للتكبير العادي: عرض الصفحة 412 (جوال) مكبّر ليعبّي المكان كله، بدون فراغ.
  try { if (!wc || wc.isDestroyed()) return; wc.setZoomFactor(Math.max(0.5, Math.min(2.5, (width || PHONE_W) / PHONE_W))); } catch (x) {}
}
// (20/12 «الباركود ناقص لا بقدر اطلع ولا انزل») — واتساب ويب صفحة سطح مكتب (أقل من حوالي 900 بكسل بتنقص)؛ بمكان الجوال
// الضيق بتتصغّر لتدخل كلها (الباركود والمحادثات)، وبالنافذة الكبيرة بترجع لحجمها.
/** نافذة لقدّام: من التصغير، ومن ورا نوافذ تانية (ويندوز ما بيقبل focus لحاله أحياناً). */
function bringFront(w) {
  try {
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.setAlwaysOnTop(true);
    w.moveTop();
    w.focus();
    setTimeout(() => { try { if (!w.isDestroyed()) w.setAlwaysOnTop(false); } catch (_) {} }, 400);
  } catch (x) { log('portal', 'ما قدرت أطلّع النافذة لقدّام: ' + (x && x.message || x)); }
}
const WA_MIN_W = 900;
let waZoomLogged = '';
function waFit(wc, width) {
  try {
    if (!wc || wc.isDestroyed()) return;
    const z = width && width < WA_MIN_W ? Math.max(0.3, width / WA_MIN_W) : 1;
    wc.setZoomFactor(z);
    const sig = z.toFixed(2);
    if (sig !== waZoomLogged) { waZoomLogged = sig; log('portal', `واتساب ويب: تكبير ${Math.round(z * 100)}% ليدخل بالمكان (عرض ${Math.round(width || 0)})`); }
  } catch (x) { log('portal', 'واتساب ويب: ما قدرت أصغّر الصفحة — ' + (x && x.message || x)); }
}
const WA_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const tabs = new Map();          // key → BrowserWindow
let activeKey = 'main';
const waits = new Map();         // token → { resolve, timer }
let pageWait = null;             // { resolve, timer, win }
let log = () => {};
// (19/12) الصفحة الحية جوّا شاشة جوالي: صفحة الشركة نفسها (مش صورة) بتنحط بنافذة شاشة جوالي فوق مكان الجوال.
let getMain = () => null;        // نافذة شاشة جوالي
let embedded = null;             // { key, rect }
let glass = null;                // طبقة شفافة فوق الصفحة وقت عملية شغّالة: أول ضغطة بتسأل «أوقف العملية؟»
let glassOn = false;

function fromSahab(e) {
  try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(ORIGIN); } catch (x) { return false; }
}

function makeWin(key) {
  // «الحاضن»: نافذة مخفية فيها صفحة الشركة (WebContentsView) — بتنشال منها لشاشة جوالي وبترجع إلها.
  const holder = new BrowserWindow({
    show: false, width: key === 'whatsapp' ? 1280 : PHONE_W, height: key === 'whatsapp' ? 900 : PHONE_H, title: 'سحاب — ' + (LABELS[key] || key),
    autoHideMenuBar: true, icon: path.join(__dirname, 'build/icon.png'),
    webPreferences: { backgroundThrottling: false },
  });
  const isWa = key === 'whatsapp';
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, isWa ? 'preload-wa.js' : 'preload-portal.js'), contextIsolation: true, nodeIntegration: false,
      partition: isWa ? 'persist:wa' : 'persist:portals', backgroundThrottling: false,
    },
  });
  view.webContents.setUserAgent(isWa ? WA_UA : PHONE_UA);
  if (isWa) view.webContents.on('dom-ready', () => { const e = embedded && embedded.key === key ? embedded.rect : null; waFit(view.webContents, e ? e.width : 0); });
  if (!isWa) { phoneView(view.webContents); view.webContents.on('dom-ready', () => { const e = embedded && embedded.key === key ? embedded.rect : null; phoneView(view.webContents, e && e.width); }); }
  holder.contentView.addChildView(view);
  const fit = () => { if (embedded && embedded.key === key) return; const [w, h] = holder.getContentSize(); view.setBounds({ x: 0, y: 0, width: w, height: h }); };
  fit(); holder.on('resize', fit);
  // إغلاق النافذة = إخفاؤها (الجلسة تبقى)
  holder.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); holder.hide(); } });
  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url }) => { if (isWa) { shell.openExternal(url).catch(() => {}); return { action: 'deny' }; } wc.loadURL(url); return { action: 'deny' }; });
  const t = {
    key, holder, view, webContents: wc, fit,
    // (21/12 «إعادة الضغط عليه لا يخرجه الى الواجهة»): نافذة مفتوحة ورا غيرها بتطلع لقدّام — من التصغير كمان.
    show() { unembed('نافذة كبيرة'); bringFront(holder); },
    hide() { holder.hide(); },
    focus() { holder.focus(); },
    isDestroyed() { return holder.isDestroyed() || wc.isDestroyed(); },
  };
  wc.on('did-finish-load', () => {
    if (pageWait && pageWait.win === t) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: true, url: wc.getURL() }); }
  });
  wc.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3 = أُلغي بتحويل لصفحة أخرى
    log('portal', `لم تفتح الصفحة: ${desc} (${code}) ${url}`);
    if (pageWait && pageWait.win === t) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: false, error: desc || ('خطأ ' + code), url }); }
  });
  wc.on('render-process-gone', (e, d) => log('portal', `صفحة ${LABELS[key] || key} توقفت: ${d.reason}`));
  return t;
}

/** The company's live page into the Jawali window at rect (CSS px of that page), or back to its hidden holder. */
function embed(key, rect) {
  const main = getMain();
  const t = key ? tabs.get(String(key)) : null;
  if (!main || main.isDestroyed() || !t || t.isDestroyed() || !rect || rect.width < 40 || rect.height < 40) { unembed(); return false; }
  const r = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  if (embedded && embedded.key !== t.key) unembed();
  if (!embedded) {
    try { t.holder.contentView.removeChildView(t.view); } catch (x) {}
    main.contentView.addChildView(t.view);
    embedded = { key: t.key, rect: r };
    log('portal', `صفحة ${LABELS[t.key] || t.key} الحية انعرضت بشاشة جوالي`);
  }
  embedded.rect = r;
  // صفحة شركة: شاشة جوال بتعبّي المكان (عرض 412 مكبّر لعرض المكان، وبطوله كله)
  let b = r;
  if (t.key !== 'whatsapp') phoneView(t.view.webContents, r.width);
  else waFit(t.view.webContents, r.width);
  embedded.rect = b;
  t.view.setBounds(b);
  placeGlass();
  return true;
}
function unembed(why) {
  if (!embedded) return;
  const t = tabs.get(embedded.key);
  const main = getMain();
  try { if (main && !main.isDestroyed() && t) main.contentView.removeChildView(t.view); } catch (x) {}
  try { if (glass && main && !main.isDestroyed()) main.contentView.removeChildView(glass); } catch (x) {}
  if (t && !t.isDestroyed()) { t.holder.contentView.addChildView(t.view); embedded = null; t.fit(); if (t.key !== 'whatsapp') phoneView(t.view.webContents); else waFit(t.view.webContents, 0); }
  embedded = null;
  if (why) log('portal', `الصفحة الحية رجعت مخفية (${why})`);
}
// وقت عملية شغّالة: طبقة شفافة فوق الصفحة — الضغطة ما بتوصل للصفحة، بتسأل بشاشة جوالي «أوقف العملية وكمّل بإيدك؟»
function placeGlass() {
  const main = getMain();
  if (!main || main.isDestroyed()) return;
  if (!glassOn || !embedded) { if (glass) { try { main.contentView.removeChildView(glass); } catch (x) {} } return; }
  if (!glass) {
    glass = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false } });
    glass.setBackgroundColor('#00000000');
    glass.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body style="margin:0;background:transparent;cursor:not-allowed"></body></html>'));
    glass.webContents.on('input-event', (e, ev) => {
      if (ev.type !== 'mouseDown' && ev.type !== 'keyDown') return;
      const m = getMain();
      if (m && !m.isDestroyed()) m.webContents.executeJavaScript('window.__portalGlassTap && window.__portalGlassTap()').catch(() => {});
    });
  }
  try { main.contentView.removeChildView(glass); } catch (x) {}
  main.contentView.addChildView(glass);           // فوق الصفحة
  glass.setBounds(embedded.rect);
}

function active() {
  let w = tabs.get(activeKey);
  if (!w || w.isDestroyed()) { w = makeWin(activeKey); tabs.set(activeKey, w); }
  return w;
}

function vaultFile() { return path.join(app.getPath('userData'), 'vault.json'); }
function vaultRead() { try { return JSON.parse(fs.readFileSync(vaultFile(), 'utf8')); } catch (e) { return {}; } }

function setup(logFn, mainFn) {
  log = logFn || log;
  if (mainFn) getMain = mainFn;
  ipcMain.on('portal:step', (e, token, json) => {
    const w = waits.get(token);
    if (!w) return;
    waits.delete(token); clearTimeout(w.timer); w.resolve(json);
  });
  ipcMain.handle('portal:load', (e, url, timeoutMs) => {
    if (!fromSahab(e)) return { ok: false, error: 'ممنوع' };
    const w = active();
    if (pageWait) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: false, error: 'replaced' }); }
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (pageWait && pageWait.resolve === resolve) pageWait = null; resolve({ ok: false, error: 'timeout', url: w.webContents.getURL() }); }, timeoutMs > 0 ? timeoutMs : 30000);
      pageWait = { resolve, timer, win: w };
      w.webContents.loadURL(String(url)).catch(() => {}); // النتيجة من did-finish-load / did-fail-load
    });
  });
  ipcMain.handle('portal:run', (e, token, script, timeoutMs) => {
    if (!fromSahab(e)) return '{"ok":false,"error":"ممنوع"}';
    const w = active();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (waits.delete(token)) resolve('{"ok":false,"error":"timeout"}'); }, timeoutMs > 0 ? timeoutMs : 10000);
      waits.set(String(token), { resolve, timer });
      w.webContents.executeJavaScript(String(script), true).catch(() => {
        const x = waits.get(token); if (x) { waits.delete(token); clearTimeout(x.timer); resolve('{"ok":false,"error":"eval_failed"}'); }
      });
    });
  });
  ipcMain.handle('portal:show', (e, show) => {
    if (!fromSahab(e)) return false;
    const w = active();
    // (19/12) التعليم وأي عرض من سحاب: الصفحة الحية بشاشة جوالي (لو مفتوحة)، وإلا النافذة الكبيرة متل قبل.
    const main = getMain();
    if (show && main && !main.isDestroyed() && main.isVisible() && !main.isMinimized()) {
      main.webContents.executeJavaScript(`window.__portalShowLive && window.__portalShowLive(${JSON.stringify(activeKey)})`).then((ok) => {
        if (!ok) bringFront(w);
      }).catch(() => bringFront(w));
      log('portal', `عرض ${LABELS[activeKey] || activeKey} بشاشة جوالي`);
      return true;
    }
    if (show) bringFront(w); else w.hide();
    return true;
  });
  ipcMain.handle('portal:tab', (e, key) => {
    if (!fromSahab(e)) return false;
    const k = key ? String(key) : 'main';
    if (k === 'whatsapp') return false;   // واتساب ويب مش لأدوات مواقع الشركات
    if (pageWait && pageWait.win !== tabs.get(k)) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: false, error: 'replaced' }); }
    activeKey = k; active();
    return true;
  });
  ipcMain.handle('portal:tabs', (e) => {
    if (!fromSahab(e)) return [];
    return [...tabs.entries()].filter(([, w]) => !w.isDestroyed()).map(([k, w]) => ({ key: k, label: LABELS[k] || k, url: w.webContents.getURL(), active: k === activeKey }));
  });
  ipcMain.handle('portal:capture', async (e, width, quality) => {
    if (!fromSahab(e)) return null;
    try {
      const img = await active().webContents.capturePage();
      if (img.isEmpty()) return null;
      const sized = width && img.getSize().width > width ? img.resize({ width: Math.round(width) }) : img;
      return sized.toJPEG(Math.max(20, Math.min(95, Number(quality) || 55))).toString('base64');
    } catch (x) { return null; }
  });
  // (19/12) العرض المباشر بشاشة جوالي: صورة صفحة شركة معيّنة بدون ما يتغيّر التبويب الشغّال (العملية ما بتتأثر).
  ipcMain.handle('portal:list', (e) => {
    if (!fromSahab(e)) return { tabs: [], active: '' };
    return { active: activeKey, tabs: [...tabs.entries()].filter(([k, w]) => k !== 'main' && k !== 'whatsapp' && !w.isDestroyed()).map(([k, w]) => ({ key: k, label: LABELS[k] || k, url: w.webContents.getURL(), loading: w.webContents.isLoading() })) };
  });
  ipcMain.handle('portal:peek', async (e, key, width, quality) => {
    if (!fromSahab(e)) return null;
    const w = tabs.get(String(key));
    if (!w || w.isDestroyed()) return null;
    try {
      const img = await w.webContents.capturePage();
      if (img.isEmpty()) return null;
      const sized = width && img.getSize().width > width ? img.resize({ width: Math.round(width) }) : img;
      return sized.toJPEG(Math.max(20, Math.min(90, Number(quality) || 60))).toString('base64');
    } catch (x) { return null; }
  });
  // «افتح للدخول»: نافذة الشركة نفسها قدامك (إنت بتدخل وبتكتب الكود) — بدون تبديل التبويب الشغّال.
  ipcMain.handle('portal:open', (e, key) => {
    if (!fromSahab(e)) return false;
    const w = tabs.get(String(key));
    if (!w || w.isDestroyed()) return false;
    w.show(); log('portal', `فتح نافذة ${LABELS[key] || key} الكبيرة من شاشة جوالي`);
    return true;
  });
  ipcMain.handle('portal:embed', (e, key, rect) => (fromSahab(e) ? embed(key, rect) : false));
  ipcMain.handle('portal:glass', (e, on) => { if (!fromSahab(e)) return false; glassOn = !!on; placeGlass(); return true; });
  // كلمات سر مواقع الشركات: مشفّرة بويندوز (DPAPI) على هذا الحاسوب فقط، لا تُرسل لأي مكان
  ipcMain.handle('vault:get', (e, k) => {
    if (!fromSahab(e) || !safeStorage.isEncryptionAvailable()) return null;
    const v = vaultRead()[String(k)];
    if (!v) return null;
    try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch (x) { log('vault', 'تعذّر فك تشفير قيمة محفوظة'); return null; }
  });
  ipcMain.handle('vault:set', (e, k, v) => {
    if (!fromSahab(e) || !safeStorage.isEncryptionAvailable()) return false;
    const all = vaultRead();
    if (v == null || v === '') delete all[String(k)];
    else all[String(k)] = safeStorage.encryptString(String(v)).toString('base64');
    try { fs.writeFileSync(vaultFile(), JSON.stringify(all)); return true; } catch (x) { log('vault', 'تعذّر حفظ الخزنة: ' + x.message); return false; }
  });
}

/** A tab by key, made if missing (واتساب ويب). */
function ensureTab(key) {
  let t = tabs.get(key);
  if (!t || t.isDestroyed()) { t = makeWin(key); tabs.set(key, t); }
  return t;
}
module.exports = { setup, ORIGIN, unembed, ensureTab, tabs, bringFront };
