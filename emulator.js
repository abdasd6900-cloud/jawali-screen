// «محاكي سحاب»: محاكي أندرويد الرسمي من جوجل، بلا إعلانات، يديره البرنامج نفسه (owner 18/12).
//  · التنزيل أول مرة: المحاكي + أدوات adb + نظام أندرويد 14 «Google Play» (x86_64، فيه متجر Play — owner 19/12) من خوادم جوجل، مع التحقق من
//    بصمة كل ملف (sha1) ويكمّل من مكانه إذا انقطع النت. التنزيل ما ببلش إلا بعد موافقة صاحب المحل على رخصة جوجل.
//  · وضعين: «جوال» (720×1280 طولي) و«آيباد» (1280×800 عرضي) — تبديل الوضع = إعادة تشغيل بالحجم الجديد.
//  · مخفي افتراضياً؛ «إظهار» بيعيد تشغيله ظاهر (بيفتح من اللقطة المحفوظة بثواني).
//  · كل دقيقة: إذا وقف بيرجّعه، وكل شي بالسجل (sahab-pc.log + سجل شاشة جوالي).
//  · تثبيت/تحديث سحاب عليه: آخر نسخة APK من السيرفر (أجزاء + بصمة sha256)، بـ adb install -r (البيانات بتضل).
const { app, ipcMain } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const ORIGIN = 'https://sahabpos.net';
const REPO = 'https://dl.google.com/android/repository/';
const TAG = 'google_apis_playstore';             // (19/12) نسخة فيها متجر Play
const IMG_REPO = REPO + 'sys-img/' + TAG + '/';
const API = 34;
const AVD = 'sahab_play';
const SERIAL = 'emulator-5554';
// (19/12 «أخف على البطارية»): شاشة أصغر = رسم أقل. بيكفي للواتساب وسحاب.
const MODES = { phone: { w: 540, h: 960, dpi: 240 }, tablet: { w: 1024, h: 640, dpi: 160 } };

let log = () => {};
let note = () => {};            // سطر لسجل شاشة جوالي (من main.js)
let proc = null;                // عملية المحاكي
let state = { phase: 'idle', pct: 0, msg: '' };
let wantRunning = false;
let lastBootOkAt = 0;

const root = () => path.join(app.getPath('userData'), 'android');
const sdk = () => path.join(root(), 'sdk');
const avdHome = () => path.join(root(), 'avd');
const cfgFile = () => path.join(root(), 'sahab-emulator.json');
const emuExe = () => path.join(sdk(), 'emulator', 'emulator.exe');
const adbExe = () => path.join(sdk(), 'platform-tools', 'adb.exe');
const imgDir = () => path.join(sdk(), 'system-images', 'android-' + API, TAG, 'x86_64');

function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { return {}; } }
function writeCfg(c) { fs.mkdirSync(root(), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 1)); }
function say(phase, msg, pct) {
  state = { phase, pct: pct == null ? state.pct : pct, msg };
  log('emulator', `${phase}: ${msg}`);
  if (phase !== 'download') note(`المحاكي: ${msg}`);
}
const env = () => ({ ...process.env, ANDROID_SDK_ROOT: sdk(), ANDROID_HOME: sdk(), ANDROID_AVD_HOME: avdHome(), ANDROID_EMULATOR_HOME: root() });

function run(file, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(file, args, { env: env(), timeout: timeoutMs || 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}
const adb = (args, t) => run(adbExe(), ['-s', SERIAL, ...args], t);

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(get(res.headers.location)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' ' + url)); }
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    }).on('error', reject);
  });
}

/** One file, resumed where it stopped (Range), its sha1 checked; progress into state. */
function download(url, dest, sha1, label, from, span) {
  return new Promise((resolve, reject) => {
    const part = dest + '.part';
    let have = 0; try { have = fs.statSync(part).size; } catch (e) {}
    const go = (u) => {
      const req = https.get(u, { headers: have ? { Range: `bytes=${have}-` } : {} }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return go(res.headers.location); }
        if (res.statusCode === 200 && have) have = 0;        // الخادم ما بيدعم الإكمال: من الأول
        if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        const total = have + Number(res.headers['content-length'] || 0);
        const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
        let got = have, lastPct = -1;
        res.on('data', (c) => {
          got += c.length;
          const p = total ? Math.floor(from + span * got / total) : state.pct;
          if (p !== lastPct) { lastPct = p; state = { phase: 'download', pct: p, msg: `تنزيل ${label}: ${Math.round(got / 1048576)} من ${Math.round(total / 1048576)} MB` }; }
        });
        res.pipe(out);
        out.on('finish', () => {
          if (sha1) {
            const h = crypto.createHash('sha1'); const s = fs.createReadStream(part);
            s.on('data', (d) => h.update(d)); s.on('error', reject);
            s.on('end', () => {
              if (h.digest('hex').toLowerCase() !== String(sha1).toLowerCase()) { try { fs.unlinkSync(part); } catch (e) {} return reject(new Error(`بصمة ${label} غلط — انحذف وبينعاد تنزيله`)); }
              fs.renameSync(part, dest); resolve();
            });
          } else { fs.renameSync(part, dest); resolve(); }
        });
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(60000, () => req.destroy(new Error('النت وقف أكتر من دقيقة — بيكمّل من مكانه بالمحاولة الجاية')));
    };
    go(url);
  });
}

/** Windows' own «tar» opens zip files (Windows 10 1803+). */
async function unzip(zip, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const r = await run('tar', ['-xf', zip, '-C', dir], 20 * 60000);
  if (!r.ok) throw new Error('فك الضغط فشل: ' + r.err.slice(0, 200));
}

/** The newest stable package of a path in Google's list: {url, sha1, size, rev}. */
function pick(xml, pkgPath, base) {
  const re = new RegExp('<remotePackage path="' + pkgPath.replace(/[;.]/g, (c) => '\\' + c) + '"[^>]*>([\\s\\S]*?)</remotePackage>', 'g');
  let best = null, m;
  while ((m = re.exec(xml))) {
    const b = m[1];
    if (!/<channelRef ref="channel-0"\s*\/>/.test(b)) continue;
    const num = (t) => Number((b.match(new RegExp('<' + t + '>(\\d+)</' + t + '>')) || [])[1] || 0);
    const rev = num('major') * 1e6 + num('minor') * 1e3 + num('micro');
    const arcs = b.match(/<archive>[\s\S]*?<\/archive>/g) || [];
    const arc = arcs.find((a) => /<host-os>windows<\/host-os>/.test(a) && (!/<host-arch>/.test(a) || /<host-arch>x64<\/host-arch>/.test(a)))
      || arcs.find((a) => !/<host-os>/.test(a));
    if (!arc) continue;
    const url = (arc.match(/<url>([^<]+)<\/url>/) || [])[1];
    const sha1 = (arc.match(/<checksum[^>]*>([0-9a-f]{40})<\/checksum>/i) || [])[1];
    const size = Number((arc.match(/<size>(\d+)<\/size>/) || [])[1] || 0);
    if (url && (!best || rev > best.rev)) best = { url: /^https?:/.test(url) ? url : base + url, sha1, size, rev };
  }
  return best;
}

async function install() {
  const c = readCfg();
  if (!c.licenseAccepted) throw new Error('لازم توافق على رخصة جوجل أول');
  fs.mkdirSync(sdk(), { recursive: true });
  fs.mkdirSync(path.join(sdk(), 'platforms'), { recursive: true });   // المحاكي بيدوّر على هالمجلد ولو فاضي
  const tmp = path.join(root(), 'downloads'); fs.mkdirSync(tmp, { recursive: true });
  say('download', 'بجيب قائمة جوجل', 1);
  const xml = await get(REPO + 'repository2-3.xml');
  const imgXml = await get(IMG_REPO + 'sys-img2-3.xml');
  const emu = pick(xml, 'emulator', REPO);
  const pt = pick(xml, 'platform-tools', REPO);
  const img = pick(imgXml, `system-images;android-${API};${TAG};x86_64`, IMG_REPO);
  if (!emu || !pt || !img) throw new Error('ما لقيت الملفات بقائمة جوجل (' + [!emu && 'المحاكي', !pt && 'adb', !img && 'النظام'].filter(Boolean).join('، ') + ')');
  log('emulator', `الملفات: ${emu.url} · ${pt.url} · ${img.url}`);
  const steps = [
    { it: pt, label: 'أدوات adb', dir: sdk(), check: adbExe(), from: 2, span: 6 },
    { it: emu, label: 'المحاكي', dir: sdk(), check: emuExe(), from: 8, span: 30 },
    { it: img, label: 'نظام أندرويد', dir: path.dirname(imgDir()), check: path.join(imgDir(), 'system.img'), from: 38, span: 55 },
  ];
  for (const s of steps) {
    if (fs.existsSync(s.check)) continue;
    const zip = path.join(tmp, path.basename(s.it.url));
    if (!fs.existsSync(zip)) await download(s.it.url, zip, s.it.sha1, s.label, s.from, s.span);
    say('install', `بفك ${s.label}`, s.from + s.span);
    await unzip(zip, s.dir);
    if (!fs.existsSync(s.check)) throw new Error(`${s.label} انفك بس ما لقيت ${path.basename(s.check)}`);
    try { fs.unlinkSync(zip); } catch (e) {}
  }
  makeAvd(c.mode || 'phone');
  say('ready', 'المحاكي جاهز (فيه متجر Play)', 100);
}

// (19/12) «لما كان المحاكي برّا كان كويس، هلا جوّا بيعلق»: بدون نافذة (-no-window) الرسم بيصير على المعالج.
// فالمخفي صار نافذة مخفية (-qt-hide-window) والرسم على كرت الشاشة (host) — متل لما كان برّا. لو كرت الشاشة ما زبط
// (المحاكي سكّر بأول دقيقة) بيرجع لحاله لـ«auto» وبيتسجّل. و4 أنوية، إلا بـ«الوضع الموفّر» (2).
const cores = () => (readCfg().saver ? 2 : 4);
// v2 (19/12): the first flag came from a second copy that could not start (AVD in use) — not the graphics.
const gpuMode = () => (readCfg().gpuFallback2 ? 'auto' : 'host');

function makeAvd(mode) {
  const m = MODES[mode] || MODES.phone;
  const dir = path.join(avdHome(), AVD + '.avd');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(avdHome(), AVD + '.ini'), `avd.ini.encoding=UTF-8\npath=${dir}\npath.rel=avd\\${AVD}.avd\ntarget=android-${API}\n`);
  const cfg = {
    'AvdId': AVD, 'avd.ini.displayname': 'Sahab', 'abi.type': 'x86_64', 'hw.cpu.arch': 'x86_64', 'hw.cpu.ncore': String(cores()),
    'hw.ramSize': '2048', 'vm.heapSize': '256', 'hw.lcd.width': String(m.w), 'hw.lcd.height': String(m.h), 'hw.lcd.density': String(m.dpi),
    'image.sysdir.1': `system-images\\android-${API}\\${TAG}\\x86_64\\`, 'tag.id': TAG, 'tag.display': 'Google Play',
    'disk.dataPartition.size': '6G', 'hw.keyboard': 'yes', 'hw.gpu.enabled': 'yes', 'hw.gpu.mode': gpuMode(), 'hw.audioInput': 'no', 'hw.audioOutput': 'no',
    'hw.camera.back': 'none', 'hw.camera.front': 'none', 'hw.sensors.orientation': 'no', 'hw.accelerometer': 'no', 'hw.gyroscope': 'no',
    'hw.gps': 'no', 'hw.sensors.proximity': 'no', 'hw.sensors.light': 'no', 'hw.sensors.pressure': 'no', 'hw.sensors.humidity': 'no',
    'hw.sensors.magnetic_field': 'no', 'hw.sensors.temperature': 'no', 'hw.battery': 'yes', 'showDeviceFrame': 'no', 'PlayStore.enabled': 'true',
    'fastboot.forceColdBoot': 'no', 'fastboot.forceFastBoot': 'yes',
  };
  fs.writeFileSync(path.join(dir, 'config.ini'), Object.entries(cfg).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
}

async function accelCheck() {
  if (!fs.existsSync(emuExe())) return { ok: false, msg: 'المحاكي مش منزّل' };
  const r = await run(emuExe(), ['-accel-check'], 60000);
  const out = (r.out + r.err).trim();
  const ok = /is installed and usable|accel:\s*0/i.test(out) && !/not|unusable|disabled/i.test(out.split('\n').slice(-2).join(' '));
  log('emulator', 'فحص التسريع: ' + out.replace(/\s+/g, ' ').slice(0, 300));
  return { ok, msg: ok ? 'التسريع شغّال ✅' : 'ميزة «Windows Hypervisor Platform» مش مفعّلة بويندوز', detail: out.slice(0, 600) };
}

/** (19/12) المحاكي موجود (شغّال أو عم يقلع) حتى لو مش من هالنسخة من البرنامج. */
async function present() {
  const r = await run(adbExe(), ['devices'], 15000).catch(() => null);
  return !!(r && r.ok && new RegExp(SERIAL + '\\s+(device|offline)').test(r.out || ''));
}
/**
 * (19/12 12:23، صورة: نافذة المحاكي واقفة على 11:49 وكل تشغيل جديد بيسكّر بنفس الثانية) — نسخة معلّقة (adb ما بيشوفها)
 * ماسكة المحاكي. بنسكّرها بالقوة وبنمسح أقفاله، وبنكتب شو انسكّر.
 */
async function killStale(why) {
  const names = ['qemu-system-x86_64.exe', 'qemu-system-x86_64-headless.exe', 'emulator.exe', 'netsimd.exe'];
  const done = [];
  for (const n of names) {
    const r = await run('taskkill', ['/F', '/T', '/IM', n], 20000).catch(() => null);
    if (r && r.ok) done.push(n);
  }
  let locks = 0;
  try {
    const dir = path.join(avdHome(), AVD + '.avd');
    for (const f of fs.readdirSync(dir)) {
      if (/\.lock$/i.test(f)) { try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); locks++; } catch (e) {} }
    }
  } catch (e) {}
  note(`المحاكي: ${why} — سكّرت بالقوة: ${done.length ? done.join('، ') : 'ولا إشي'}؛ أقفال انمسحت: ${locks}`);
  await new Promise((r) => setTimeout(r, 2000));
}
/*
 * (19/12 «بدي اخلي كل الشغل من برنامج الحاسوب» + «كود الواتس من المحاكي بيفتحه وبيسكره بعدها»):
 * المحاكي وقت الحاجة بس — ماسك واتساب المحل. بيشتغل لحاله لكود شركة (ليان) وبيطفي بعد ما ياخذه، وربع ساعة كل 3 أيام
 * حتى ما ينفصل واتساب ويب. الكود بينقرا من إشعار واتساب على المحاكي (أو من شاشة واتساب) — ما بينكتب بأي سجل.
 * لما يشتغل لهيك: سحاب على المحاكي بيتوقّف (رد واحد بس — الحاسوب).
 */
const SAHAB_PKG = 'com.sahab.pos';
const WA_PKGS = ['com.whatsapp', 'com.whatsapp.w4b'];
const NAMES = { layan: /layan|ليان/i, areen: /areen|أرين|ارين/i, aloha: /aloha|ألوها|الوها/i, sky: /sky|سكاي/i, quickline: /quick|كويك/i };
let byNeed = null;                 // 'code' | 'keepalive' — المحاكي اشتغل لحاله لهالسبب (مش إنت)
const onDemand = () => readCfg().onDemand !== false;
const codeIn = (t) => { const m = String(t || '').match(/(?:^|\D)(\d{4,8})(?!\d)/); return m ? m[1] : ''; };
const looksCode = (t) => /verification|code|otp|رمز|كود|التحقق/i.test(String(t || ''));
/** إشعارات واتساب على المحاكي: [{title, text, when}] */
async function waNotifs() {
  const r = await adb(['shell', 'dumpsys', 'notification', '--noredact'], 20000);
  if (!r.ok) return null;
  const out = [];
  for (const blk of r.out.split(/NotificationRecord\(/).slice(1)) {
    if (!WA_PKGS.some((p) => blk.includes('pkg=' + p))) continue;
    const g = (k) => { const m = blk.match(new RegExp(k.replace('.', '\\.') + '=\\S+ \\(([\\s\\S]*?)\\)\\s*\\n')); return m ? m[1] : ''; };
    const when = Number((blk.match(/\bwhen=(\d{10,})/) || [])[1]) || 0;
    out.push({ title: g('android.title'), text: [g('android.text'), g('android.bigText'), g('android.textLines')].join(' '), when });
  }
  return out;
}
/** شاشة واتساب (قائمة المحادثات): [{title, text}] — لما الإشعار مش موجود. */
async function waScreen() {
  await adb(['shell', 'monkey', '-p', 'com.whatsapp', '-c', 'android.intent.category.LAUNCHER', '1'], 15000);
  await new Promise((r) => setTimeout(r, 2500));
  const d = await adb(['shell', 'uiautomator', 'dump', '/sdcard/wa_ui.xml'], 20000);
  if (!d.ok) return null;
  const c = await adb(['shell', 'cat', '/sdcard/wa_ui.xml'], 15000);
  await adb(['shell', 'rm', '-f', '/sdcard/wa_ui.xml'], 10000);
  if (!c.ok) return null;
  const texts = [...c.out.matchAll(/text="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const rows = [];
  for (let i = 0; i < texts.length; i++) rows.push({ title: texts[i], text: texts.slice(i + 1, i + 4).join(' ') });
  return rows;
}
async function sahabQuiet(why) {
  const r = await adb(['shell', 'am', 'force-stop', SAHAB_PKG], 15000);
  note(`المحاكي: سحاب عليه توقّف (${why}) — الرد على الزباين من الحاسوب بس` + (r.ok ? '' : ' — ما زبط: ' + (r.err || '').slice(0, 100)));
}
async function stopIfByNeed(reason, delayMs) {
  await new Promise((r) => setTimeout(r, delayMs));
  if (byNeed !== reason) return;   // إنت شغّلته بنفسك بعدها، أو سبب ثاني ماسكه
  byNeed = null;
  note(`المحاكي: خلص (${reason === 'code' ? 'كود الشركة' : 'ربط واتساب ويب'}) — بطفيه`);
  await stop();
}
/** كود شركة من واتساب المحاكي. بيرجع {ok, code} أو {ok:false, msg}. الكود ما بينكتب بالسجل. */
async function waCode(provider, since, timeoutMs) {
  const name = NAMES[provider] || new RegExp(String(provider || ''), 'i');
  const label = { layan: 'ليان', areen: 'أرين', aloha: 'ألوها', sky: 'سكاي', quickline: 'كويك لاين' }[provider] || provider;
  const wasUp = !!proc && (await booted());
  if (!wasUp) {
    if (!readCfg().licenseAccepted || !fs.existsSync(emuExe())) { note(`كود ${label}: المحاكي مش منزّل — ما في مين ياخذ الكود`); return { ok: false, msg: 'المحاكي مش منزّل' }; }
    byNeed = 'code';
    note(`كود ${label}: بشغّل المحاكي حتى آخذ الكود من واتساب`);
    const ok = await start();
    if (!ok) { byNeed = null; note(`كود ${label}: المحاكي ما اشتغل — ما في كود`); return { ok: false, msg: 'المحاكي ما اشتغل' }; }
    await sahabQuiet('اشتغل لكود ' + label);
  }
  const before = new Set();
  // الأكواد الموجودة قبل الطلب (إشعار قديم بلا وقت، أو آخر رسالة بالشاشة) ما بتنأخذ.
  try { (await waNotifs() || []).filter((x) => !x.when && name.test(x.title) && looksCode(x.text)).forEach((x) => before.add(codeIn(x.text))); } catch (e) {}
  try { (await waScreen() || []).filter((x) => name.test(x.title) && looksCode(x.text)).forEach((x) => before.add(codeIn(x.text))); } catch (e) {}
  const end = Date.now() + (timeoutMs || 180000);
  let got = '', from = '', n = 0;
  while (!got && Date.now() < end) {
    n++;
    const ns = await waNotifs();
    for (const x of (ns || [])) {
      if (name.test(x.title) && looksCode(x.text) && (x.when ? x.when >= since - 60000 : true)) { const c = codeIn(x.text); if (c && (x.when || !before.has(c))) { got = c; from = 'إشعار واتساب'; } }
    }
    if (!got && n % 3 === 0) {
      for (const x of (await waScreen() || [])) {
        if (name.test(x.title) && looksCode(x.text)) { const c = codeIn(x.text); if (c && !before.has(c)) { got = c; from = 'شاشة واتساب'; break; } }
      }
    }
    if (!got) await new Promise((r) => setTimeout(r, 3000));
  }
  note(got ? `كود ${label}: انقرا من ${from} على المحاكي ✅ (بعد ${Math.round((Date.now() - since) / 1000)} ث)` : `كود ${label}: ما وصل على واتساب المحاكي خلال ${Math.round((timeoutMs || 180000) / 60000)} دقائق`);
  if (!wasUp && byNeed === 'code') stopIfByNeed('code', 20000);
  return got ? { ok: true, code: got } : { ok: false, msg: 'ما وصل الكود' };
}
/** (19/12 «المحاكي معلق ع واتس اب من نص ساعة»): نسخة شغّالة من قبل بنتبنّاها بدل ما نسكّرها — ما في عملية إلنا عليها. */
function adopt() {
  const me = { adopted: true, kill() {} };
  proc = me; wantRunning = true;
  return me;
}
async function booted() {
  const r = await adb(['shell', 'getprop', 'sys.boot_completed'], 15000);
  return r.ok && r.out.trim() === '1';
}

/*
 * (19/12، بعد «المشاكل الكثيرة والحل الجزئي»): التشغيل بأبسط شكل وطريق واحد.
 *  - نافذة المحاكي العادية (كرت الشاشة، سريعة). بتصغّرها متل أي برنامج. ما في إخفاء ولا إظهار ولا عرض جوّا البرنامج.
 *  - تشغيل واحد بأي وقت؛ نسخة قديمة شغّالة بتنسكّر قبل.
 *  - سكّرت نافذته بـ✕ = انطفى (ما برجع يشغّله لحاله). وقف بخطأ = برجع يشغّله، لحد 3 مرات بالساعة.
 */
let starting = null;
const crashes = [];
function start() {
  if (proc) return Promise.resolve(true);
  if (starting) return starting;
  starting = startOnce().finally(() => { starting = null; });
  return starting;
}
async function startOnce() {
  const c = readCfg();
  if (!fs.existsSync(emuExe()) || !fs.existsSync(path.join(imgDir(), 'system.img'))) { say('error', 'المحاكي مش منزّل بعد'); return false; }
  await run(adbExe(), ['start-server'], 30000);
  // (19/12) سكّرة البرنامج ما عادت بتطفي المحاكي (كانت بتقطع واتساب نص استرجاع الوسائط). لما يفتح البرنامج والمحاكي
  // شغّال أو عم يقلع: بيكمّل عليه، ما بيسكّره.
  if (await present()) {
    const me = adopt();
    const t1 = Date.now();
    note('المحاكي: لقيته شغّال من قبل — بكمّل عليه بدون إعادة تشغيل');
    for (let i = 0; i < 120; i++) {            // لحد 10 دقائق إذا كان عم يقلع
      if (proc !== me) return false;
      if (await booted()) { lastBootOkAt = Date.now(); say('running', `المحاكي شغّال ✅${i ? ` (خلص إقلاعه بـ${Math.round((Date.now() - t1) / 1000)} ثانية)` : ''}`); perfLater(''); return true; }
      if (!(await present())) { proc = null; say('stopped', 'المحاكي انطفى وهو عم يقلع'); return false; }
      await new Promise((r) => setTimeout(r, 5000));
    }
    say('error', 'المحاكي الشغّال من قبل ما خلّص إقلاعه خلال 10 دقائق — اضغط «⏹️ إيقاف» وبعدين «▶️ تشغيل»');
    return false;
  }
  // ما في محاكي ظاهر لـadb: أي نسخة باقية (معلّقة) بتنسكّر قبل التشغيل، وإلا التشغيل الجديد بيطلع بنفس الثانية.
  await killStale('قبل التشغيل، أي نسخة معلّقة باقية');
  makeAvd(c.mode || 'phone');
  const m = MODES[c.mode] || MODES.phone;
  const args = ['-avd', AVD, '-no-boot-anim', '-no-audio', '-memory', '2048', '-cores', String(cores()), '-gpu', gpuMode(), '-skin', `${m.w}x${m.h}`, '-port', '5554'];
  const t0 = Date.now();
  wantRunning = true;
  say('starting', `بيشتغل (${c.mode === 'tablet' ? 'وضع آيباد' : 'وضع جوال'}، ${cores()} أنوية، الرسم: ${gpuMode() === 'host' ? 'كرت الشاشة' : 'تلقائي'})`);
  // (19/12 «لما اسكر نافذة الاوامر بسكر المحاكي … حل المشاكل من جذورها») — المحاكي برنامج «أوامر»: لما ينفتح لحاله
  // (detached) ويندوز بيعطيه نافذة أوامر، وسكّرتها بتطفيه. الجذر: بيتشغّل عن طريق ويندوز نفسه (Start-Process) بنافذة
  // أوامر مخفية — ما في نافذة أوامر أصلاً، نافذة المحاكي (الشاشة) طبيعية، وما إله علاقة بسكرة شاشة جوالي أو تحديثها.
  const outFile = path.join(root(), 'emulator-out.log'), errFile = path.join(root(), 'emulator-err.log');
  const q = (x) => "'" + String(x).replace(/'/g, "''") + "'";
  const ps = `$p = Start-Process -FilePath ${q(emuExe())} -ArgumentList ${args.map(q).join(',')} -WindowStyle Hidden -PassThru -RedirectStandardOutput ${q(outFile)} -RedirectStandardError ${q(errFile)}; $p.Id`;
  const st = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], 60000);
  const pid = Number((st.out.match(/(\d+)\s*$/) || [])[1]) || 0;
  if (!st.ok || !pid) { say('error', 'المحاكي ما انفتح: ' + (st.err || st.out).replace(/\s+/g, ' ').slice(0, 300)); crashes.push(Date.now()); return false; }
  note(`المحاكي: انفتح (رقم العملية ${pid}) بدون نافذة أوامر`);
  const me = { pid, external: true, kill() { execFile('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => {}); } };
  proc = me;
  let tail = '';
  const readTail = () => { let a = '', b2 = ''; try { a = fs.readFileSync(outFile, 'utf8'); } catch (e) {} try { b2 = fs.readFileSync(errFile, 'utf8'); } catch (e) {} tail = (a + '\n' + b2).slice(-3000); return tail; };
  const alive = async () => { const r = await run('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], 15000); return r.ok && new RegExp('\\b' + pid + '\\b').test(r.out); };
  let shownChecked = false;
  for (let i = 0; i < 120; i++) {          // لحد 10 دقائق (إقلاع بعد طفية مفاجئة بيطوّل)
    await new Promise((r) => setTimeout(r, 5000));
    if (proc !== me) return false;
    if (!(await alive())) {
      readTail();
      if (proc === me) proc = null;
      const quick = Date.now() - t0 < 60000;
      note(`المحاكي: طلع (بعد ${Math.round((Date.now() - t0) / 1000)} ث) — آخر كلامه: ` + tail.replace(/\s+/g, ' ').slice(-1200));
      if (!wantRunning) { say('stopped', 'المحاكي انطفى'); return false; }
      if (quick) {
        crashes.push(Date.now());
        say('error', 'المحاكي سكّر لحاله أول ما بلّش' + (/running multiple|already running|in use|lock/i.test(tail) ? ' (في نسخة ثانية ماسكته)' : '') + ' — بيرجع يجرّب بعد دقيقة');
        if (gpuMode() === 'host' && /gpu|opengl|vulkan|egl|gles|graphics|renderer/i.test(tail) && !/already running|in use|lock/i.test(tail)) {
          const cc = readCfg(); cc.gpuFallback2 = true; writeCfg(cc); note('المحاكي: الرسم بكرت الشاشة ما زبط — المرة الجاية تلقائي');
        }
      } else { wantRunning = false; say('stopped', 'نافذة المحاكي انسكّرت وهو عم يقلع — المحاكي انطفى'); }
      return false;
    }
    if (!shownChecked && i >= 3) {
      // نافذة المحاكي لازم تكون ظاهرة: بنفحص ونكتب النتيجة (MainWindowHandle = نافذة ظاهرة).
      shownChecked = true;
      const w = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-Process | Where-Object { $_.ProcessName -like 'qemu-system*' -or $_.ProcessName -eq 'emulator' } | ForEach-Object { $_.ProcessName + ':' + [int]($_.MainWindowHandle -ne 0) + ':' + $_.MainWindowTitle }"], 20000);
      const lines = (w.out || '').trim().replace(/\s*\n\s*/g, ' | ');
      note('المحاكي: نوافذه — ' + (lines || 'ما لقيت إشي') + ' (1 = ظاهرة)');
      if (w.ok && !/:1:/.test(w.out || '')) note('المحاكي: ما لقيت نافذته ظاهرة بعد 15 ثانية — (' + (lines || 'لا شيء') + ')');
    }
    if (await booted()) { lastBootOkAt = Date.now(); try { const cc = readCfg(); cc.waSeenAt = Date.now(); writeCfg(cc); } catch (e) {} say('running', `المحاكي اشتغل ✅ (بـ${Math.round((Date.now() - t0) / 1000)} ثانية)`); await lighten(); perfLater(readTail()); return true; }
    if (i === 60) note('المحاكي: صارله 5 دقائق عم يقلع — بستنى لحد 10 (ما بسكّره)');
  }
  say('error', 'المحاكي ما خلّص الإقلاع خلال 10 دقائق — اضغط «⏹️ إيقاف» وبعدين «▶️ تشغيل»؛ إذا تكرر: «🗑 حذف كامل»');
  return false;
}

/** (19/12) سجل السرعة: نوع الرسم اللي اختاره المحاكي، وحِمل أندرويد بعد دقيقتين — عشان نعرف السبب من الأرقام. */
function perfLater(tail) {
  const gpu = (String(tail).match(/(?:GPU emulation|graphics backend|Graphics Adapter|renderer)[^\n]{0,120}/i) || [''])[0].trim();
  // (19/12 «نفس تعليقة الواتس صارت ثاني» — الساعة 12:36 الحِمل كان 31.7 على 4 أنوية): مين اللي ماكل المعالج؟
  // كل 3 دقائق لنص ساعة: الحِمل، ولما يكون عالي (فوق ضعف الأنوية) أكثر 6 برامج أكلاً — بالسجل، عشان نصلّح السبب مش العَرَض.
  let n = 0, saidCalm = false;
  const check = async () => {
    if (!proc) return;
    n++;
    const la = await adb(['shell', 'cat', '/proc/loadavg'], 15000);
    const mem = await adb(['shell', 'grep', '-E', 'MemAvailable', '/proc/meminfo'], 15000);
    const l1 = la.ok ? Number(la.out.trim().split(/\s+/)[0]) : NaN;
    const load = la.ok ? la.out.trim().split(/\s+/).slice(0, 3).join(' / ') : '?';
    const avail = mem.ok ? Math.round(Number((mem.out.match(/(\d+)/) || [0, 0])[1]) / 1024) + ' م.ب' : '?';
    const high = Number.isFinite(l1) && l1 > cores() * 2;
    let topTxt = '';
    let hostTxt = '';
    if (high) {
      // الحاسوب نفسه: عدد أنويته وكم مشغول — إذا الحاسوب مخنوق، أندرويد بيبيّن مخنوق وهو مش السبب.
      const hc = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors; (Get-CimInstance Win32_ComputerSystem).NumberOfProcessors; $os = Get-CimInstance Win32_OperatingSystem; [math]::Round($os.FreePhysicalMemory/1024); [math]::Round($os.TotalVisibleMemorySize/1024); Get-Process | Sort-Object CPU -Descending | Select-Object -First 4 | ForEach-Object { $_.ProcessName }"], 25000);
      const hl = (hc.out || '').trim().split(/\s*\n\s*/);
      hostTxt = hc.ok ? `؛ الحاسوب: مشغول ${hl[0] || '?'}٪، أنويته ${hl[1] || '?'}، ذاكرته الفاضية ${hl[3] || '?'} من ${hl[4] || '?'} م.ب، أكثر برامجه: ${hl.slice(5).join('، ')}` : '؛ الحاسوب: ما قدرت أقرا حِمله';
      const t = await adb(['shell', 'top', '-b', '-n', '1', '-m', '8', '-o', '%CPU,RES,NAME'], 20000);
      if (t.ok) topTxt = t.out.split('\n').map((x) => x.trim()).filter((x) => /^\d/.test(x)).slice(0, 6).map((x) => x.replace(/\s+/g, ' ')).join(' | ');
      else topTxt = 'ما قدرت أقرا البرامج: ' + (t.err || '').slice(0, 120);
    }
    if (n === 1 || high || !saidCalm) {
      note(`المحاكي: سرعة — حِمل أندرويد ${load} (على ${cores()} أنوية؛ فوق ${cores()} = مزحوم)، ذاكرة فاضية ${avail}${n === 1 && gpu ? '، ' + gpu.slice(0, 100) : ''}${high ? ' — الأكثر أكلاً بأندرويد (معالج٪، ذاكرة، اسم): ' + topTxt + hostTxt : ''}`);
      if (!high && n > 1) saidCalm = true;
    }
    if (n < 10) setTimeout(check, 180000);
  };
  setTimeout(check, 120000);
}

/** (19/12) أخف على الحاسوب والبطارية: بلا حركات (أنيميشن) جوّا أندرويد. كل خطوة ونتيجتها بالسجل. */
async function lighten() {
  const cmds = [
    ['settings', 'put', 'global', 'window_animation_scale', '0'],
    ['settings', 'put', 'global', 'transition_animation_scale', '0'],
    ['settings', 'put', 'global', 'animator_duration_scale', '0'],
  ];
  let bad = 0;
  for (const c of cmds) { const r = await adb(['shell', ...c], 15000); if (!r.ok) bad++; }
  log('emulator', bad ? `تخفيف المحاكي: ${bad} من ${cmds.length} إعدادات ما انطبقت` : 'تخفيف المحاكي: الحركات انطفت');
}

async function stop() {
  wantRunning = false;
  if (!proc && !(await present())) return true;
  note('المحاكي: بطفيه (بطلبك)');
  await adb(['emu', 'kill'], 30000);          // بيحفظ لقطة للفتح السريع
  for (let i = 0; i < 30 && (await present()); i++) await new Promise((r) => setTimeout(r, 1000));
  if (proc && !proc.adopted) { try { proc.kill(); } catch (e) {} }
  proc = null;
  return true;
}

/** The newest Sahab APK (parts + sha256 from the server, signed links made by the page) installed with -r. */
async function installApk(urls, sha256, size) {
  if (!(await booted())) return { ok: false, msg: 'المحاكي مش شغّال' };
  const dir = path.join(root(), 'apk'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'sahab.apk');
  const out = fs.createWriteStream(file);
  const h = crypto.createHash('sha256');
  let got = 0;
  for (let i = 0; i < urls.length; i++) {
    state = { phase: 'apk', pct: Math.floor(100 * i / urls.length), msg: `تنزيل نسخة سحاب: الجزء ${i + 1}/${urls.length}` };
    const buf = await new Promise((resolve, reject) => {
      const go = (u) => https.get(u, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return go(res.headers.location); }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve(Buffer.concat(c))); res.on('error', reject);
      }).on('error', reject);
      go(urls[i]);
    });
    h.update(buf); out.write(buf); got += buf.length;
  }
  await new Promise((r) => out.end(r));
  if (sha256 && h.digest('hex').toLowerCase() !== String(sha256).toLowerCase()) return { ok: false, msg: 'بصمة النسخة غلط — ما تثبّتت' };
  if (size && got !== size) return { ok: false, msg: `حجم النسخة غلط (${got} بدل ${size})` };
  say('apk', 'بثبّت نسخة سحاب على المحاكي');
  const r = await adb(['install', '-r', '-g', file], 10 * 60000);
  const ok = /Success/.test(r.out);
  say(ok ? 'running' : 'error', ok ? 'نسخة سحاب الجديدة تثبّتت على المحاكي ✅' : 'تثبيت سحاب فشل: ' + (r.out + r.err).replace(/\s+/g, ' ').slice(0, 200));
  if (ok) { const c = readCfg(); c.apkSha = sha256; writeCfg(c); await adb(['shell', 'monkey', '-p', 'com.sahab.pos', '-c', 'android.intent.category.LAUNCHER', '1'], 30000); }
  return { ok, msg: state.msg };
}

function setup(logFn, noteFn) {
  log = logFn || log; note = noteFn || note;
  const guard = (e) => { try { return (e.senderFrame ? e.senderFrame.url : e.sender.getURL()).startsWith(ORIGIN); } catch (x) { return false; } };
  ipcMain.handle('emu:status', async (e) => {
    if (!guard(e)) return null;
    const c = readCfg();
    return { ...state, saver: !!c.saver, installed: fs.existsSync(emuExe()) && fs.existsSync(path.join(imgDir(), 'system.img')), running: !!proc, booted: proc ? await booted() : false,
      mode: c.mode || 'phone', licenseAccepted: !!c.licenseAccepted, autoStart: c.autoStart !== false, onDemand: c.onDemand !== false, byNeed, waSeenAt: c.waSeenAt || 0, apkSha: c.apkSha || '' };
  });
  ipcMain.handle('emu:accept', (e) => { if (!guard(e)) return false; const c = readCfg(); c.licenseAccepted = true; c.acceptedAt = new Date().toISOString(); writeCfg(c); log('emulator', 'صاحب المحل وافق على رخصة أدوات أندرويد من جوجل'); return true; });
  ipcMain.handle('emu:install', async (e) => {
    if (!guard(e)) return { ok: false };
    try { await install(); return { ok: true }; } catch (x) { say('error', 'التنزيل/التجهيز: ' + String(x.message || x)); return { ok: false, msg: state.msg }; }
  });
  ipcMain.handle('emu:accel', async (e) => (guard(e) ? accelCheck() : null));
  ipcMain.handle('emu:start', async (e) => { if (!guard(e)) return false; byNeed = null; return start(); });
  ipcMain.handle('emu:code', async (e, provider, since, timeoutMs) => (guard(e) ? waCode(String(provider || ''), Number(since) || Date.now(), Math.min(Number(timeoutMs) || 180000, 600000)) : { ok: false }));
  ipcMain.handle('emu:ondemand', (e, on) => { if (!guard(e)) return false; const c = readCfg(); c.onDemand = !!on; writeCfg(c); note(on ? 'المحاكي: وقت الحاجة بس (كود الشركات + ربط واتساب كل 3 أيام)' : 'المحاكي: بيشتغل مع البرنامج'); return true; });
  ipcMain.handle('emu:stop', async (e) => (guard(e) ? stop() : false));
  ipcMain.handle('emu:mode', async (e, mode) => {
    if (!guard(e) || !MODES[mode]) return false;
    const c = readCfg(); c.mode = mode; writeCfg(c);
    say('mode', mode === 'tablet' ? `وضع آيباد (${MODES.tablet.w}×${MODES.tablet.h})` : `وضع جوال (${MODES.phone.w}×${MODES.phone.h})`);
    if (proc) { await stop(); return start(); }
    return true;
  });
  ipcMain.handle('emu:saver', async (e, on) => {
    if (!guard(e)) return false;
    const c = readCfg(); c.saver = !!on; writeCfg(c);
    note(`المحاكي: ${on ? 'الوضع الموفّر (نواتين — أبطأ وأخف على البطارية)' : 'الوضع العادي (4 أنوية)'}${proc ? ' — بيعيد التشغيل' : ''}`);
    if (proc) { await stop(); return start(); }
    return true;
  });
  ipcMain.handle('emu:autostart', (e, on) => { if (!guard(e)) return false; const c = readCfg(); c.autoStart = !!on; writeCfg(c); return true; });
  // «احذفه بالكامل ونثبته مرة وحدة»: بيطفيه، وبيمسح كل ملفاته (البرامج، النظام، الجهاز وبياناته، الإعدادات) — بيضل بس
  // موافقتك على الرخصة ووضع جوال/آيباد — وبعدين بينزّله من جديد نظيف.
  ipcMain.handle('emu:reset', async (e) => {
    if (!guard(e)) return { ok: false };
    try {
      note('المحاكي: حذف كامل بطلب صاحب المحل — بيطفي وبيمسح كل ملفاته');
      await stop();
      try { await run(adbExe(), ['kill-server'], 15000); } catch (x) {}
      const keep = readCfg();
      fs.rmSync(root(), { recursive: true, force: true });
      writeCfg({ licenseAccepted: !!keep.licenseAccepted, acceptedAt: keep.acceptedAt, mode: keep.mode || 'phone', autoStart: keep.autoStart });
      note('المحاكي: انمسح بالكامل ✅ — بينزل من جديد');
      await install();
      return { ok: true };
    } catch (x) { say('error', 'الحذف/التنزيل من جديد: ' + String(x.message || x)); return { ok: false, msg: state.msg }; }
  });
  ipcMain.handle('emu:apk', async (e, urls, sha256, size) => (guard(e) ? installApk(urls, sha256, size) : { ok: false }));

  // تشغيل مع البرنامج + حارس كل دقيقة (وقف بخطأ = بيرجع، لحد 3 مرات بالساعة؛ ما بيرد 5 دقائق = إعادة تشغيل)
  setTimeout(async () => {
    const c = readCfg();
    if (!c.licenseAccepted || !fs.existsSync(emuExe())) return;
    if (c.onDemand !== false) {
      // وقت الحاجة: ما بيشتغل مع البرنامج. إذا كان شغّال من قبل (وإنت مش شغّله)، بيضل — بتطفيه من «⏹️ إيقاف».
      note('المحاكي: وقت الحاجة بس — ما بيشتغل مع البرنامج (بيشتغل لحاله لكود الشركات وربع ساعة كل 3 أيام)');
      if (await present()) start();
      return;
    }
    if (c.autoStart !== false) start();
  }, 20000);
  // ربط واتساب ويب: إذا واتساب المحاكي غاب 3 أيام، بيشغّله ربع ساعة وبيطفيه.
  setInterval(async () => {
    try {
      const c = readCfg();
      if (!onDemand() || !c.licenseAccepted || !fs.existsSync(emuExe()) || proc || starting) return;
      if (Date.now() - (c.waSeenAt || 0) < 3 * 86400000) return;
      byNeed = 'keepalive';
      note('المحاكي: صارله 3 أيام مطفي — بشغّله ربع ساعة حتى يضل واتساب ويب مربوط');
      if (await start()) { await sahabQuiet('ربط واتساب ويب'); stopIfByNeed('keepalive', 15 * 60000); } else byNeed = null;
    } catch (x) { note('المحاكي: ربط واتساب كل 3 أيام فشل — ' + String(x && x.message || x).slice(0, 150)); }
  }, 60 * 60000);
  let gaveUpSaid = false;
  setInterval(async () => {
    if (!wantRunning || starting) return;
    if (!proc) {
      const recent = crashes.filter((t) => Date.now() - t < 3600000);
      if (recent.length >= 3) { if (!gaveUpSaid) { gaveUpSaid = true; say('error', 'المحاكي وقف بخطأ 3 مرات بساعة — ما رح أعيد تشغيله لحاله. شغّله من «🤖 المحاكي» وابعت السجل'); } return; }
      gaveUpSaid = false; start(); return;
    }
    if ((proc.adopted || proc.external) && !(await present())) { proc = null; wantRunning = false; say('stopped', 'المحاكي انطفى (انسكّرت نافذته)'); return; }
    if (Date.now() - lastBootOkAt < 60000) return;
    if (await booted()) lastBootOkAt = Date.now();
    else if (Date.now() - lastBootOkAt > 10 * 60000 && lastBootOkAt) { say('error', 'المحاكي ما بيرد من 10 دقائق — إعادة تشغيل'); await stop(); wantRunning = true; start(); }
  }, 60000);
  // (19/12) سكّرة البرنامج أو تحديثه ما بتطفي المحاكي — بيضل شغّال، والفتحة الجاية بتكمّل عليه.
  app.on('before-quit', () => { wantRunning = false; if (proc) log('emulator', 'البرنامج سكّر — المحاكي ضل شغّال'); });
}

/** For the main window's status bar. */
async function brief() {
  const installed = fs.existsSync(emuExe()) && fs.existsSync(path.join(imgDir(), 'system.img'));
  return { installed, running: !!proc, booted: proc ? Date.now() - lastBootOkAt < 120000 : false, phase: state.phase, msg: state.msg };
}

module.exports = { setup, brief };
