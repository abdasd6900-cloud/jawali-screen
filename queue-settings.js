// نافذة إعداد طابور السيرفر: عنوان السيرفر والمفتاح العام فقط.
// تُحفظ في الخزنة المشفّرة (screen.queue_url و screen.queue_key). المفتاح لا يُعرض بعد الحفظ.
const { BrowserWindow, ipcMain, globalShortcut } = require('electron');
const path = require('path');

const PRELOAD = path.join(__dirname, 'queue-settings-preload.js');

const HTML = `<!doctype html><html dir="rtl"><head><meta charset="utf-8">
<style>
body{font-family:Segoe UI,Tahoma,sans-serif;margin:16px;background:#fff;color:#111}
label{display:block;margin-top:12px;font-weight:600}
input{width:100%;padding:8px;margin-top:4px;box-sizing:border-box;direction:ltr}
button{margin-top:16px;padding:8px 18px}
#msg{margin-top:12px;font-size:14px}
</style></head><body>
<h3>إعداد طابور السيرفر</h3>
<label>عنوان السيرفر<input id="url" placeholder="https://xxxx.supabase.co"></label>
<label>المفتاح العام (anon)<input id="key" type="password" placeholder="يُدخل مرة واحدة"></label>
<button id="save">حفظ</button>
<div id="msg"></div>
<script>
const msg = (t) => document.getElementById('msg').textContent = t;
window.qs.load().then((u) => { if (u) document.getElementById('url').value = u; });
document.getElementById('save').onclick = async () => {
  const url = document.getElementById('url').value.trim();
  const key = document.getElementById('key').value.trim();
  const r = await window.qs.save(url, key);
  if (r.ok) { document.getElementById('key').value = ''; msg('تم الحفظ. أعد تشغيل البرنامج ليبدأ الطابور.'); }
  else msg(r.msg);
};
</script></body></html>`;

let win = null;

// deps: { saveSecret(k, v), loadSecret(k), logFn }
function setup(deps) {
  ipcMain.handle('qs:load', () => {
    try { return deps.loadSecret('screen.queue_url') || ''; } catch (e) { return ''; }
  });
  ipcMain.handle('qs:save', (e, url, key) => {
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(String(url || ''))) return { ok: false, msg: 'عنوان السيرفر لازم يبدأ بـ https://' };
    if (!key) return { ok: false, msg: 'المفتاح العام مطلوب' };
    try {
      deps.saveSecret('screen.queue_url', String(url));
      deps.saveSecret('screen.queue_key', String(key));
      deps.logFn('queue', 'تم حفظ إعدادات الطابور من النافذة');
      return { ok: true };
    } catch (x) { return { ok: false, msg: 'تعذّر الحفظ: ' + (x && x.message || x) }; }
  });
  // فتح النافذة بالاختصار Ctrl+Alt+Q
  try { globalShortcut.register('Control+Alt+Q', open); } catch (e) { deps.logFn('queue', 'اختصار الإعداد ما اشتغل'); }
}

function open() {
  if (win && !win.isDestroyed()) { win.focus(); return; }
  win = new BrowserWindow({
    width: 460, height: 340, title: 'إعداد الطابور', autoHideMenuBar: true,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false },
  });
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML));
  win.on('closed', () => { win = null; });
}

module.exports = { setup, open };
