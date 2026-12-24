// طابور السيرفر (work_queue، kind=portal) — المرحلة الأولى: مراقبة فقط.
// ما يفعله: يقرأ المهام المعلّقة كل دقيقة ويسجّلها في سجل البرنامج.
// ما لا يفعله: لا يلتقط أي مهمة، ولا يغيّر أي سطر في السيرفر، ولا ينفّذ شيئاً.
// المرحلة الثالثة (التنفيذ) معطّلة: MODE يبقى 'observe' حتى تنجح المرحلة الثانية على الحاسوب.

const MODE = 'observe'; // 'off' | 'observe' | 'execute' (execute غير مُنفَّذ بعد)
const POLL_MS = 60 * 1000;
let timer = null;

// getSecret(k): يقرأ قيمة مشفّرة من خزنة البرنامج (مفاتيح تبدأ بـ screen.)
function start({ logFn, getSecret }) {
  if (MODE === 'off') return;
  if (MODE === 'execute') { logFn('queue', 'وضع التنفيذ غير مُنفَّذ بعد — يعمل وضع المراقبة فقط'); }
  const url = getSecret('screen.queue_url');
  const key = getSecret('screen.queue_key');
  if (!url || !key) { logFn('queue', 'الطابور: لم تُحفظ إعدادات الاتصال بعد — لم يبدأ'); return; }
  const base = String(url).replace(/\/+$/, '');

  const tick = async () => {
    try {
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
