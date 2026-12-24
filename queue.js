// طابور السيرفر (work_queue، kind=portal) — المرحلة الأولى: مراقبة فقط.
// ما يفعله: يقرأ المهام المعلّقة كل دقيقة ويسجّلها في سجل البرنامج.
// ما لا يفعله: لا يلتقط أي مهمة، ولا يغيّر أي سطر في السيرفر، ولا ينفّذ شيئاً.
// المرحلة الثالثة (التنفيذ) معطّلة: MODE يبقى 'observe' حتى تنجح المرحلة الثانية على الحاسوب.
// 24/12: التنفيذ يبقى داخل نافذة سحاب (وحدها تأخذ المهام، فلا تكرار). هذا الملف يراقب فقط:
//   · حالة نافذة سحاب (شغّالة أو لا) من main.js،
//   · عمر نبضة «pc-engine» (نافذة سحاب تكتبها كل دقائق)، ويسجّل تحذيراً إن تأخرت أكثر من 5 دقائق.

const MODE = 'observe'; // 'off' | 'observe' | 'execute' (execute غير مُنفَّذ بعد)
const POLL_MS = 60 * 1000;
let timer = null;

// getSecret(k): يقرأ قيمة مشفّرة من خزنة البرنامج (مفاتيح تبدأ بـ screen.)
function start({ logFn, getSecret, getSahabAlive }) {
  if (MODE === 'off') return;
  if (MODE === 'execute') { logFn('queue', 'وضع التنفيذ غير مُنفَّذ بعد — يعمل وضع المراقبة فقط'); }
  const url = getSecret('screen.queue_url');
  const key = getSecret('screen.queue_key');
  if (!url || !key) { logFn('queue', 'الطابور: لم تُحفظ إعدادات الاتصال بعد — لم يبدأ'); return; }
  const base = String(url).replace(/\/+$/, '');

  const tick = async () => {
    try {
      const alive = typeof getSahabAlive === 'function' ? getSahabAlive() : null;
      logFn('queue', `نافذة سحاب: ${alive === null ? 'غير معروف' : alive ? 'شغّالة' : 'متوقفة'}`);
      const hb = await fetch(`${base}/rest/v1/device_heartbeats?select=last_seen&device_id=eq.pc-engine&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: 'no-store' });
      if (hb.ok) {
        const hrows = await hb.json();
        const seen = hrows[0] && Date.parse(hrows[0].last_seen);
        if (!seen) logFn('queue', 'نبضة محرك سحاب (pc-engine) لم تُقرأ بعد');
        else if (Date.now() - seen > 5 * 60 * 1000) logFn('queue', `تحذير: نبضة محرك سحاب متأخرة ${Math.round((Date.now() - seen) / 60000)} دقيقة`);
      }
      const q = `${base}/rest/v1/work_queue?select=id,created_at,status,request&kind=eq.portal&status=eq.pending&order=created_at.asc&limit=50`;
      const r = await fetch(q, { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: 'no-store' });
      if (!r.ok) { logFn('queue', `الطابور: ردّ السيرفر ${r.status} — لا تغيير`); return; }
      const rows = await r.json();
      logFn('queue', `مراقبة: ${rows.length} مهمة معلّقة`);
      for (const x of rows) {
        const type = (x.request && (x.request.source || x.request.kind || x.request.operation)) || 'بلا نوع';
        logFn('queue', `معلّقة #${x.id} — النوع: ${type} — منذ ${x.created_at}`);
      }
    } catch (e) {
      logFn('queue', 'الطابور: ' + ((e && e.message) || e));
    }
  };

  tick();
  timer = setInterval(tick, POLL_MS);
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { start, stop, MODE };
