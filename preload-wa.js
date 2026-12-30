// (19/12) واتساب ويب جوّا شاشة جوالي — «أذن الحاسوب»: بنلقط إشعارات واتساب ويب (متل أذن الجوال اللي بتلقط إشعارات
// الواتساب)، وكمان الرسائل الجديدة بالمحادثة المفتوحة (لأنها ما بتطلع إشعار). للقراءة بس — الإرسال من main.js بأمر سحاب.
const { contextBridge, ipcRenderer, webFrame } = require('electron');
contextBridge.exposeInMainWorld('__sahabWa', {
  msg: (o) => { try { ipcRenderer.send('wa:in', o); } catch (e) {} },
});
// (30/12) فحص قائمة المحادثات (للقراءة بس): بيوصل للسجل فقط، ما بيدخل معالجة الرسائل.
contextBridge.exposeInMainWorld('__sahabWaDump', (s) => { try { ipcRenderer.send('wa:dump', String(s)); } catch (e) {} });
webFrame.executeJavaScript(`(function(){
  if (window.__sahabWaHooked) return; window.__sahabWaHooked = true;
  var tell = function (src, title, body, tag, media) { try { window.__sahabWa.msg({ src: src, title: String(title || ''), body: String(body || ''), tag: String(tag || ''), at: Date.now(), media: media || null }); } catch (e) {} };
  // (19/12) الصورة / التسجيل نفسه من المحادثة المفتوحة (لقراءة الإيصالات والرسائل الصوتية بسحاب) — حتى 8MB.
  var grab = function (row) {
    return new Promise(function (done) {
      try {
        var el = null, imgs = row.querySelectorAll('img[src^="blob:"]');
        for (var k = 0; k < imgs.length; k++) { if (!el || imgs[k].naturalWidth * imgs[k].naturalHeight > el.naturalWidth * el.naturalHeight) el = imgs[k]; }
        if (!el) el = row.querySelector('audio[src^="blob:"]');
        if (!el) return done(null);
        fetch(el.src).then(function (r) { return r.blob(); }).then(function (b) {
          if (!b || b.size < 300 || b.size > 8 * 1024 * 1024) return done(null);
          var fr = new FileReader();
          fr.onload = function () { var u = String(fr.result || ''); var i = u.indexOf(','); done(i > 0 ? { mime: b.type || (el.tagName === 'AUDIO' ? 'audio/ogg' : 'image/jpeg'), base64: u.slice(i + 1) } : null); };
          fr.onerror = function () { done(null); };
          fr.readAsDataURL(b);
        }).catch(function () { done(null); });
      } catch (e) { done(null); }
    });
  };
  // 1) الإشعارات (رسالة بمحادثة مش مفتوحة)
  var N = window.Notification;
  if (N) {
    // ما بنطلّع إشعار ويندوز (كان بيطلع لكل رسالة) — بس بنلقطه
    var W = function (title, opts) { opts = opts || {}; tell('notify', title, opts.body, opts.tag); return { close: function () {}, addEventListener: function () {}, removeEventListener: function () {}, onclick: null, onclose: null, onshow: null, onerror: null }; };
    W.prototype = N.prototype; W.requestPermission = function (cb) { var p = Promise.resolve('granted'); if (cb) p.then(cb); return p; };
    Object.defineProperty(W, 'permission', { get: function () { return 'granted'; } });
    window.Notification = W;
  }
  try {
    var SR = window.ServiceWorkerRegistration && window.ServiceWorkerRegistration.prototype;
    if (SR && SR.showNotification) { var orig = SR.showNotification; SR.showNotification = function (title, opts) { opts = opts || {}; tell('notify', title, opts.body, opts.tag); return Promise.resolve(); }; void orig; }
  } catch (e) {}
  // 2) المحادثة المفتوحة: الرسائل الواردة الجديدة (ما إلها إشعار)
  var seen = new Set(), ready = false;
  setTimeout(function () { ready = true; }, 8000);       // اللي كان معروض أول ما فتح مش جديد
  var scan = function () {
    var rows = document.querySelectorAll('[data-id^="false_"]');
    var head = document.querySelector('#main header span[title], #main header span[dir="auto"]');
    var chat = head ? (head.getAttribute('title') || head.textContent || '') : '';
    for (var i = 0; i < rows.length; i++) {
      var id = rows[i].getAttribute('data-id'); if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!ready) continue;
      var t = rows[i].querySelector('.selectable-text, [data-pre-plain-text] span');
      var body = t ? t.innerText : (rows[i].querySelector('img') ? '📷 صورة' : (rows[i].querySelector('[data-icon*="audio"], [data-icon*="ptt"]') ? '🎤 رسالة صوتية' : ''));
      if (body && /^(📷|🎤)/.test(body)) { (function (r, c, bd, d) { setTimeout(function () { grab(r).then(function (m) { tell('open-chat', c, bd, d, m); }); }, 1500); })(rows[i], chat, body, id); }
      else if (body) tell('open-chat', chat, body, id);
    }
    // (19/12) رسائل صاحب المحل اللي بيكتبها بإيده بالمحادثة المفتوحة: الأذن بتسكت 30 دقيقة عن هالزبون (متل الجوال).
    // ردود الأذن نفسها بتطلع هون كمان — سحاب بيعرفها (بتنحفظ قبل الإرسال) وما بيعتبرها منه.
    var mine = document.querySelectorAll('[data-id^="true_"]');
    for (var j = 0; j < mine.length; j++) {
      var mid = mine[j].getAttribute('data-id'); if (!mid || seen.has(mid)) continue;
      seen.add(mid);
      if (!ready) continue;
      var mt = mine[j].querySelector('.selectable-text, [data-pre-plain-text] span');
      var mb = mt ? mt.innerText : (mine[j].querySelector('img') ? '📷 صورة' : '');
      if (mb) tell('self', chat, mb, mid);
    }
  };
  new MutationObserver(function () { clearTimeout(window.__sahabWaT); window.__sahabWaT = setTimeout(scan, 300); }).observe(document, { childList: true, subtree: true });
  // (30/12) فحص للقراءة فقط: يسجّل شكل قائمة المحادثات (أسماء + علامات غير المقروء) في السجل — ما يفتح شي ولا يرسل شي.
  // بيساعد نعرف الشكل الحقيقي للصفحة قبل ما نضيف قراءة المحادثات غير المقروءة.
  var dumpChats = function () {
    try {
      var side = document.querySelector('#pane-side');
      if (!side) { window.__sahabWaDump && window.__sahabWaDump('قائمة المحادثات غير ظاهرة'); return; }
      var rows = side.querySelectorAll('[role="listitem"], [role="row"], [data-testid="cell-frame-container"]');
      var out = [], unread = 0;
      for (var r = 0; r < rows.length && out.length < 12; r++) {
        var row = rows[r];
        var tEl = row.querySelector('span[title]');
        var name = tEl ? tEl.getAttribute('title') : '';
        if (!name) continue;
        var marks = [];
        var els = row.querySelectorAll('[aria-label]');
        for (var k = 0; k < els.length && marks.length < 5; k++) {
          var al = els[k].getAttribute('aria-label') || '';
          if (al && al !== name) marks.push(al.slice(0, 40));
        }
        var badge = row.querySelector('[aria-label*="unread"], [aria-label*="غير مقروء"], [data-testid*="unread"]');
        if (badge) unread++;
        out.push(name.slice(0, 30) + ' | ' + (badge ? 'غير مقروء' : '-') + ' | ' + marks.join(' ; '));
      }
      var txt = 'قائمة المحادثات: ' + rows.length + ' صف، غير مقروء ' + unread + ' — ' + out.join(' || ');
      window.__sahabWaDump && window.__sahabWaDump(txt.slice(0, 1500));
    } catch (e) { window.__sahabWaDump && window.__sahabWaDump('فحص القائمة تعذّر: ' + (e && e.message || e)); }
  };
  setTimeout(dumpChats, 20000);
  setInterval(dumpChats, 10 * 60 * 1000);
  // (30/12) قراءة فقط: المحادثات غير المقروءة (بدون تكرار)، كل دقيقتين، للسجل. ما بتفتح ولا بترد.
  var unreadScan = function () {
    try {
      var side = document.querySelector('#pane-side');
      if (!side) return;
      var rows = side.querySelectorAll('[role="listitem"], [role="row"], [data-testid="cell-frame-container"]');
      var names = {}, out = [];
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var badge = row.querySelector('[aria-label*="غير مقروء"], [aria-label*="unread"]');
        if (!badge) continue;
        var tEl = row.querySelector('span[title]');
        var name = tEl ? tEl.getAttribute('title') : '';
        if (!name || names[name]) continue;
        names[name] = true;
        out.push(name.slice(0, 40) + ' (' + String(badge.getAttribute('aria-label') || '').slice(0, 30) + ')');
      }
      if (out.length) window.__sahabWaDump && window.__sahabWaDump('غير مقروءة ' + out.length + ': ' + out.join(' | ').slice(0, 1200));
    } catch (e) {}
  };
  setTimeout(unreadScan, 30000);
  setInterval(unreadScan, 2 * 60 * 1000);
})();`).catch(() => {});
