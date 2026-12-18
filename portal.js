// محرك مواقع الشركات على الحاسوب (سكاي، ليان، ألوها، أرين): لكل شركة نافذة مخفية محفوظة الجلسة.
// نفس الأوامر الخمسة اللي بالجوال (SkyRechargeModule): فتح صفحة، تنفيذ خطوة، عرض/إخفاء، تبديل الشركة، المفتوح.
// «العقل» (شو يعبّي وشو يكبس) بسحاب نفسه — هون بس الإيدين.
const { BrowserWindow, ipcMain, safeStorage, app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const ORIGIN = 'https://sahabpos.net';
const LABELS = { sky: 'سكاي', layan: 'ليان', areen: 'أرين', aloha: 'ألوها', quickline: 'كويك لاين', main: 'الموقع' };
const tabs = new Map();          // key → BrowserWindow
let activeKey = 'main';
const waits = new Map();         // token → { resolve, timer }
let pageWait = null;             // { resolve, timer, win }
let log = () => {};

function fromSahab(e) {
  try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(ORIGIN); } catch (x) { return false; }
}

function makeWin(key) {
  const w = new BrowserWindow({
    show: false, width: 1280, height: 900, title: 'سحاب — ' + (LABELS[key] || key),
    autoHideMenuBar: true, icon: path.join(__dirname, 'build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload-portal.js'), contextIsolation: true, nodeIntegration: false,
      partition: 'persist:portals', backgroundThrottling: false,
    },
  });
  // إغلاق النافذة = إخفاؤها (الجلسة تبقى)
  w.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); w.hide(); } });
  w.webContents.setWindowOpenHandler(({ url }) => { w.loadURL(url); return { action: 'deny' }; });
  w.webContents.on('did-finish-load', () => {
    if (pageWait && pageWait.win === w) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: true, url: w.webContents.getURL() }); }
  });
  w.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3 = أُلغي بتحويل لصفحة أخرى
    log('portal', `لم تفتح الصفحة: ${desc} (${code}) ${url}`);
    if (pageWait && pageWait.win === w) { const p = pageWait; pageWait = null; clearTimeout(p.timer); p.resolve({ ok: false, error: desc || ('خطأ ' + code), url }); }
  });
  w.webContents.on('render-process-gone', (e, d) => log('portal', `صفحة ${LABELS[key] || key} توقفت: ${d.reason}`));
  return w;
}

function active() {
  let w = tabs.get(activeKey);
  if (!w || w.isDestroyed()) { w = makeWin(activeKey); tabs.set(activeKey, w); }
  return w;
}

function vaultFile() { return path.join(app.getPath('userData'), 'vault.json'); }
function vaultRead() { try { return JSON.parse(fs.readFileSync(vaultFile(), 'utf8')); } catch (e) { return {}; } }

function setup(logFn) {
  log = logFn || log;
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
      w.loadURL(String(url)).catch(() => {}); // النتيجة من did-finish-load / did-fail-load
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
    if (show) { w.show(); w.focus(); } else w.hide();
    return true;
  });
  ipcMain.handle('portal:tab', (e, key) => {
    if (!fromSahab(e)) return false;
    const k = key ? String(key) : 'main';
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
    return { active: activeKey, tabs: [...tabs.entries()].filter(([k, w]) => k !== 'main' && !w.isDestroyed()).map(([k, w]) => ({ key: k, label: LABELS[k] || k, url: w.webContents.getURL(), loading: w.webContents.isLoading() })) };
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
    w.show(); w.focus(); log('portal', `فتح نافذة ${LABELS[key] || key} للدخول من شاشة جوالي`);
    return true;
  });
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

module.exports = { setup, ORIGIN };
