// (19/12) واتساب ويب جوّا شاشة جوالي — «أذن الحاسوب»: بنلقط إشعارات واتساب ويب (متل أذن الجوال اللي بتلقط إشعارات
// الواتساب)، وكمان الرسائل الجديدة بالمحادثة المفتوحة (لأنها ما بتطلع إشعار). للقراءة بس — الإرسال من main.js بأمر سحاب.
const { contextBridge, ipcRenderer, webFrame } = require('electron');
contextBridge.exposeInMainWorld('__sahabWa', {
  msg: (o) => { try { ipcRenderer.send('wa:in', o); } catch (e) {} },
});
webFrame.executeJavaScript(`(function(){
  if (window.__sahabWaHooked) return; window.__sahabWaHooked = true;
  var tell = function (src, title, body, tag) { try { window.__sahabWa.msg({ src: src, title: String(title || ''), body: String(body || ''), tag: String(tag || ''), at: Date.now() }); } catch (e) {} };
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
      if (body) tell('open-chat', chat, body, id);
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
})();`).catch(() => {});
