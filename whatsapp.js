// (19/12) واتساب ويب على الحاسوب: «الإرسال من الحاسوب بسرعة».
// - بيضل شغّال مخفي (تبويب «whatsapp» عند محرك الصفحات، جلسة خاصة فيه)، وبينعرض حي بشاشة جوالي بزر «💬 واتساب».
// - الاستقبال: preload-wa.js بيلقط الإشعارات والرسائل الجديدة بالمحادثة المفتوحة ← نافذة سحاب (window.__waWebIn).
// - الإرسال: بأمر سحاب (wa:send) — رقم ← رابط المحادثة، اسم ← البحث. واحدة ورا التانية، وكل نتيجة بالسجل.
const { ipcMain, session, shell } = require('electron');

const WA_URL = 'https://web.whatsapp.com/';
let log = () => {};
let getSahab = () => null;
let portal = null;
const recent = new Map();        // مفتاح الرسالة ← وقتها (ما نبعت نفس الرسالة مرتين)
let inCount = 0, sentCount = 0, failCount = 0;
const queue = [];
let busy = false;

const tab = () => portal.ensureTab('whatsapp');
const wc = () => tab().webContents;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evalJs = async (js, ms = 8000) => {
  try { return await Promise.race([wc().executeJavaScript(js, true), sleep(ms).then(() => undefined)]); } catch (e) { return undefined; }
};

async function state() {
  const url = wc().getURL();
  if (!url.startsWith(WA_URL)) return { linked: false, qr: false, loading: true, url };
  const r = await evalJs(`(function(){
    var linked = !!document.querySelector('#pane-side, [aria-label="Chat list"], [aria-label="قائمة الدردشات"]');
    var qr = !!document.querySelector('canvas[aria-label*="QR"], canvas[aria-label*="Scan"], [data-ref] canvas, div[data-ref]');
    return { linked: linked, qr: !linked && qr };
  })()`, 5000);
  return { linked: !!(r && r.linked), qr: !!(r && r.qr), loading: !r };
}

const composeJs = `document.querySelector('footer div[contenteditable="true"], #main div[contenteditable="true"][data-tab="10"], #main [role="textbox"][contenteditable="true"]')`;
const sendBtnJs = `document.querySelector('button[aria-label="Send"], button[aria-label="إرسال"], span[data-icon="send"], span[data-icon="wds-ic-send-filled"], [data-testid="send"]')`;

/** One message. `to`: a number (05…/972…/970…) or a chat name. → { ok, why } */
async function sendOne(to, text) {
  const st = await state();
  if (!st.linked) return { ok: false, why: st.qr ? 'واتساب ويب مش مربوط — امسح الكود من «💬 واتساب»' : 'واتساب ويب لسا ما فتح' };
  // (21/12 «⁦+972 59-771-2053⁩» من إشعار رقم مش محفوظ: علامات اتجاه الكتابة حوالين الرقم خلّته يتعامل معه كاسم)
  let digits = String(to).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/^wa:/, '').trim();
  const isNum = /^\+?[\d\s-]{9,16}$/.test(digits);
  if (isNum) {
    digits = digits.replace(/\D/g, '');
    if (/^05\d{8}$/.test(digits)) digits = '970' + digits.slice(1);   // رقم محلي ← فلسطين (متل الجوال)
    await wc().loadURL(`${WA_URL}send?phone=${digits}&text=${encodeURIComponent(text)}`);
    // استنى صندوق الكتابة فيه النص، أو رسالة «الرقم مش على واتساب»
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      const r = await evalJs(`(function(){
        var bad = /phone number shared via url is invalid|رقم الهاتف الذي تمت مشاركته|isn't on WhatsApp|ليس على واتساب/i.test(document.body ? document.body.innerText : '');
        var c = ${composeJs}; var b = ${sendBtnJs};
        return { bad: bad, ready: !!(c && (c.innerText || '').trim() && b) };
      })()`, 4000);
      if (r && r.bad) return { ok: false, why: 'الرقم مش على واتساب' };
      if (r && r.ready) break;
      if (i === 59) return { ok: false, why: 'محادثة الرقم ما فتحت خلال دقيقة' };
    }
  } else {
    // اسم محادثة (متل ما بيوصل من الإشعار): البحث وفتح أول نتيجة مطابقة
    const name = digits;
    const opened = await evalJs(`(async function(){
      var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
      // (21/12 «ما لقيت مربع البحث» 60 مرة لاسم «عز الدين عواد…»: واتساب ويب غيّر مربع البحث) — أي مربع كتابة ظاهر
      // بقائمة المحادثات (مش بالمحادثة نفسها)، input أو contenteditable.
      var vis = function(e){ var r = e.getBoundingClientRect(); return r.width > 20 && r.height > 8; };
      var cands = [].slice.call(document.querySelectorAll('#side input, #side [contenteditable="true"], #side [role="textbox"], [aria-label*="Search"], [aria-label*="بحث"], [title*="Search"], [title*="بحث"], input[type="text"]'))
        .filter(function(e){ return vis(e) && !(e.closest && e.closest('#main, footer')) && (e.tagName === 'INPUT' || e.isContentEditable || e.getAttribute('role') === 'textbox'); });
      var box = cands[0];
      if (!box) {
        var seen = [].slice.call(document.querySelectorAll('input, [contenteditable="true"], [role="textbox"]')).slice(0, 8).map(function(e){ return e.tagName + '[' + (e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('placeholder') || '') + ']' + (e.closest && e.closest('#side') ? '@side' : '') + (vis(e) ? '' : '(مخفي)'); }).join(' ، ');
        return 'no-search|' + (seen || 'ولا مربع كتابة بالصفحة');
      }
      box.focus();
      if (box.tagName === 'INPUT') {
        var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(box, ${JSON.stringify(name)});
        box.dispatchEvent(new Event('input', { bubbles: true }));
      } else { document.execCommand('selectAll', false); document.execCommand('insertText', false, ${JSON.stringify(name)}); }
      for (var i = 0; i < 20; i++) {
        await sleep(400);
        var clean = function(t){ return String(t || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim(); };
        var hits = [].slice.call(document.querySelectorAll('#pane-side span[title], #side span[title], [role="grid"] span[title], [role="listitem"] span[title]')).filter(function(s){ return clean(s.getAttribute('title')) === clean(${JSON.stringify(name)}); });
        if (hits.length) { var row = hits[0].closest('[role="listitem"], [role="row"], div[tabindex]') || hits[0];
          ['mousedown','mouseup','click'].forEach(function(t){ row.dispatchEvent(new MouseEvent(t, { bubbles: true })); }); return 'ok'; }
      }
      return 'not-found';
    })()`, 15000);
    if (opened !== 'ok') return { ok: false, why: opened === 'not-found' ? `ما لقيت محادثة باسم «${name}»` : `ما لقيت مربع البحث${String(opened || '').startsWith('no-search|') ? ' — اللي بالصفحة: ' + String(opened).slice(10, 300) : ''}` };
    // (30/12) لا يكتب إلا إذا المحادثة المفتوحة فعلاً هي المطلوبة: وإلا يصير الرد في محادثة زبون ثاني (شوهد 30/12).
    let headerOk = false, headerNow = '';
    for (let i = 0; i < 10 && !headerOk; i++) {
      await sleep(500);
      headerNow = String(await evalJs(`(function(){ var h = document.querySelector('#main header span[title], #main header span[dir="auto"]'); return h ? (h.getAttribute('title') || h.textContent || '') : ''; })()`, 3000) || '');
      const cl = (s) => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\s]/g, '');
      headerOk = cl(headerNow) === cl(name);
    }
    if (!headerOk) return { ok: false, why: `فتحت محادثة «${headerNow || 'غير معروفة'}» بدل «${name}» — ما أرسلت شي` };
    const typed = await evalJs(`(function(){ var c = ${composeJs}; if (!c) return false; c.focus(); document.execCommand('insertText', false, ${JSON.stringify(text)}); return true; })()`);
    if (!typed) return { ok: false, why: 'ما لقيت مكان الكتابة بالمحادثة' };
    await sleep(500);
  }
  const clicked = await evalJs(`(function(){ var b = ${sendBtnJs}; if (!b) return false; (b.closest('button') || b).click(); return true; })()`);
  if (!clicked) return { ok: false, why: 'ما لقيت زر الإرسال' };
  // انبعتت = صندوق الكتابة فضي
  for (let i = 0; i < 10; i++) {
    await sleep(500);
    const empty = await evalJs(`(function(){ var c = ${composeJs}; return !c || !(c.innerText || '').trim(); })()`, 3000);
    if (empty) return { ok: true };
  }
  return { ok: false, why: 'ضغطت إرسال بس النص ضل بالصندوق' };
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    let r;
    try { r = await sendOne(job.to, job.text); } catch (e) { r = { ok: false, why: String(e && e.message || e).slice(0, 150) }; }
    if (r.ok) sentCount++; else failCount++;
    log('whatsapp', `إرسال لـ${job.to}: ${r.ok ? 'انبعتت ✅' : '❌ ' + r.why}`);
    job.resolve(r);
    await sleep(3000 + Math.floor(Math.random() * 5000));   // 3–8 ثواني بين رسالة ورسالة (طبيعي، مش آلي)
  }
  busy = false;
}

function setup({ logFn, sahabFn, portalMod }) {
  log = logFn || log; getSahab = sahabFn || getSahab; portal = portalMod;
  const fromSahab = (e) => { try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(portal.ORIGIN); } catch (x) { return false; } };
  try {
    const ses = session.fromPartition('persist:wa');
    ses.setPermissionRequestHandler((wcx, perm, cb) => cb(perm === 'notifications' || perm === 'clipboard-sanitized-write'));
  } catch (e) {}
  // بيفتح لحاله مع البرنامج
  setTimeout(() => {
    try { const w = wc(); if (!w.getURL().startsWith(WA_URL)) w.loadURL(WA_URL); log('whatsapp', 'واتساب ويب انفتح بالخلفية'); } catch (e) { log('whatsapp', 'واتساب ويب ما فتح: ' + (e && e.message || e)); }
  }, 8000);
  ipcMain.on('wa:in', (e, o) => {
    try { if (e.sender !== wc()) return; } catch (x) { return; }
    if (!o || !o.title || !o.body) return;
    const key = (o.src === 'self' ? 'self|' : '') + o.title + '|' + o.body;
    const now = Date.now();
    // نفس الرسالة من الإشعار ومن المحادثة المفتوحة — إلا إذا وصلت الصورة/التسجيل نفسه هالمرة (سحاب بيقراه لحاله)
    if (now - (recent.get(key) || 0) < 30000 && !(o.media && o.media.base64)) return;
    recent.set(key, now);
    for (const [k, t] of recent) if (now - t > 120000) recent.delete(k);
    if (o.src !== 'self') inCount++;
    if (o.media && o.media.base64) log('whatsapp', 'صورة/تسجيل من المحادثة المفتوحة (' + o.title + '، ' + Math.round(o.media.base64.length * 0.75 / 1024) + 'KB) ← سحاب');
    const s = getSahab();
    if (s && !s.isDestroyed()) s.webContents.executeJavaScript(`window.__waWebIn && window.__waWebIn(${JSON.stringify({ title: o.title, body: o.body.slice(0, 4000), src: o.src, at: o.at, tag: String(o.tag || ''), media: o.media && o.media.base64 ? { mime: String(o.media.mime || ''), base64: String(o.media.base64) } : undefined })})`).catch(() => {});
  });
  // (30/12) فحص قائمة المحادثات: للسجل فقط — ما بيوصل لمعالجة الرسائل ولا للرد.
  ipcMain.on('wa:dump', (e, s) => {
    try { if (e.sender !== wc()) return; } catch (x) { return; }
    log('whatsapp', String(s || '').slice(0, 1500));
  });
  ipcMain.handle('wa:state', async (e) => (fromSahab(e) ? { ...(await state()), inCount, sentCount, failCount, queued: queue.length } : null));
  ipcMain.handle('wa:send', (e, to, text) => {
    // Every request that reaches the computer is logged first: where it went (queue) or why it was refused.
    const tShow = String(text || '').slice(0, 60);
    if (!fromSahab(e)) { log('whatsapp', `طلب إرسال لـ${String(to)} مرفوض: مش من سحاب — «${tShow}»`); return { ok: false, why: 'مش من سحاب' }; }
    if (!to || !text) { log('whatsapp', `طلب إرسال مرفوض: ناقص (الرقم «${String(to || '')}») — «${tShow}»`); return { ok: false, why: 'ناقص' }; }
    log('whatsapp', `طلب إرسال لـ${String(to)} دخل الطابور (${queue.length + 1} بالانتظار): «${tShow}»`);
    return new Promise((resolve) => { queue.push({ to: String(to), text: String(text), resolve }); pump(); });
  });
  // (28/12) فتح محادثة رقم داخل واتساب ويب بالبرنامج (بدون إرسال): محادثة الزبون ما بتفتح بالمتصفح.
  ipcMain.handle('wa:open', (e, to) => {
    if (!fromSahab(e)) return { ok: false, why: 'مش من سحاب' };
    let digits = String(to || '').replace(/\D/g, '');
    if (/^05\d{8}$/.test(digits)) digits = '970' + digits.slice(1);
    if (digits.length < 9) return { ok: false, why: 'رقم ناقص' };
    try {
      tab().webContents.loadURL(`${WA_URL}send?phone=${digits}`).catch(() => {});
      portal.bringFront(tab());
      log('whatsapp', 'فتح محادثة ' + digits + ' بواتساب ويب بالبرنامج');
      return { ok: true, why: '' };
    } catch (x) { log('whatsapp', 'ما قدرت أفتح محادثة ' + digits + ': ' + x.message); return { ok: false, why: x.message }; }
  });
  ipcMain.handle('wa:reload', (e) => { if (!fromSahab(e)) return false; wc().loadURL(WA_URL); log('whatsapp', 'إعادة فتح واتساب ويب'); return true; });
  void shell;
}

module.exports = { setup };
