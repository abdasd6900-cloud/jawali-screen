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
const OLD_TAG = 'google_apis';                   // النسخة الأولى (بلا Play) — بتنحذف بعد ما تجهز الجديدة
const IMG_REPO = REPO + 'sys-img/' + TAG + '/';
const API = 34;
const AVD = 'sahab_play';
const OLD_AVD = 'sahab';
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
const oldImgDir = () => path.join(sdk(), 'system-images', 'android-' + API, OLD_TAG);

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
  removeOld();
  say('ready', 'المحاكي جاهز (فيه متجر Play)', 100);
}

/** (19/12) النسخة الأولى بلا Play: نظامها وجهازها بينحذفوا (مساحة)، وبالسجل شو انحذف. */
function removeOld() {
  const gone = [];
  for (const p of [oldImgDir(), path.join(avdHome(), OLD_AVD + '.avd'), path.join(avdHome(), OLD_AVD + '.ini')]) {
    try { if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); gone.push(path.basename(p)); } }
    catch (e) { log('emulator', `ما قدرت أحذف ${p}: ${e.message}`); }
  }
  if (gone.length) log('emulator', 'انحذفت النسخة القديمة بلا Play: ' + gone.join('، '));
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

async function booted() {
  const r = await adb(['shell', 'getprop', 'sys.boot_completed'], 15000);
  return r.ok && r.out.trim() === '1';
}

let starting = null;
/** (19/12: 3 copies started together at 09:09 — «exit 1», load 23) one start at a time. */
function start(visible) {
  if (starting) { if (visible) wantVisible = true; return starting; }
  starting = startOnce(visible).finally(() => { starting = null; });
  return starting;
}
async function startOnce(visible) {
  const c = readCfg();
  if (!fs.existsSync(emuExe()) || !fs.existsSync(path.join(imgDir(), 'system.img'))) { say('error', 'المحاكي مش منزّل بعد'); return false; }
  if (proc) return true;
  // a copy still up from before (its window closed, or the program restarted): stopped cleanly first
  if (await booted()) { note('المحاكي: لقيت نسخة شغّالة من قبل — بسكّرها وبشغّل من جديد'); await adb(['emu', 'kill'], 30000); for (let i = 0; i < 20 && (await booted()); i++) await new Promise((r) => setTimeout(r, 1000)); }
  makeAvd(c.mode || 'phone');
  const m = MODES[c.mode] || MODES.phone;
  const args = ['-avd', AVD, '-no-boot-anim', '-no-audio', '-memory', '2048', '-cores', String(cores()), '-gpu', gpuMode(), '-skin', `${m.w}x${m.h}`, '-port', '5554'];
  // (19/12) «لما كان برّا كان أفضل»: العرض جوّا شاشة جوالي وصل 0.4 صورة/ث (ترميز الفيديو جوّا المحاكي تقيل).
  // فالمحاكي إله نافذته (سريعة، بكرت الشاشة)، والإظهار والإخفاء فوري بدون إعادة تشغيل (winShow).
  wantVisible = !!visible;
  const t0 = Date.now();
  wantRunning = true;
  say('starting', `بيشتغل (${c.mode === 'tablet' ? 'وضع آيباد' : 'وضع جوال'}${visible ? '، ظاهر' : '، مخفي'}، ${cores()} أنوية، الرسم: ${gpuMode() === 'host' ? 'كرت الشاشة' : 'تلقائي'})`);
  proc = spawn(emuExe(), args, { env: env(), windowsHide: !visible, detached: false });
  let tail = '';
  const keep = (d) => { tail = (tail + String(d)).slice(-3000); };
  proc.stdout.on('data', keep); proc.stderr.on('data', keep);
  proc.on('exit', (code) => {
    proc = null;
    // كرت الشاشة ما زبط: سكّر بأول دقيقة وهو على «host» → المرة الجاية «auto»
    if (wantRunning && gpuMode() === 'host' && Date.now() - t0 < 60000 && /gpu|opengl|vulkan|egl|gles|graphics|renderer/i.test(tail) && !/already running|in use|lock/i.test(tail)) {
      const cc = readCfg(); cc.gpuFallback2 = true; writeCfg(cc); note('المحاكي: الرسم بكرت الشاشة ما زبط — رجعت للتلقائي: ' + tail.replace(/\s+/g, ' ').slice(-200));
    }
    say(wantRunning ? 'error' : 'stopped', wantRunning ? `المحاكي سكّر لحاله (رمز ${code}) — بيرجع يشتغل بعد دقيقة` : 'المحاكي انطفى');
    if (wantRunning) log('emulator', 'آخر كلام المحاكي: ' + tail.replace(/\s+/g, ' ').slice(-1500));
  });
  await run(adbExe(), ['start-server'], 30000);
  for (let i = 0; i < 60; i++) {           // لحد 5 دقائق أول مرة (الإقلاع من الصفر)
    await new Promise((r) => setTimeout(r, 5000));
    if (!proc) return false;
    if (await booted()) { lastBootOkAt = Date.now(); say('running', `المحاكي اشتغل ✅ (بـ${Math.round((Date.now() - t0) / 1000)} ثانية)`); await lighten(); perfLater(tail); if (!wantVisible) await winShow(false); return true; }
  }
  say('error', 'المحاكي ما خلّص الإقلاع خلال 5 دقائق');
  return false;
}

let wantVisible = false;
/**
 * Shows / hides the emulator's own window at once (no restart): Windows' ShowWindow on the windows titled
 * «Android Emulator - …» (its toolbar too). Returns how many windows; 0 = not found (logged).
 */
function winShow(show) {
  if (process.platform !== 'win32') return Promise.resolve(0);
  // (19/12: ظهر شريط الأزرار بس، والشاشة نفسها ضلت مخفية — هي نافذة بلا عنوان) — الإخفاء بيحفظ أرقام كل النوافذ
  // الظاهرة للمحاكي بملف، والإظهار بيرجّع نفسها بالضبط.
  const file = path.join(sdk(), 'emu-windows.txt').replace(/'/g, "''");
  const ps = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class SW { public delegate bool EP(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(EP f, IntPtr l);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }
"@
$ids = @(Get-Process -Name 'qemu-system-x86_64*','emulator*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$file = '${file}'
$n = 0
$main = [IntPtr]::Zero
$mine = New-Object System.Collections.ArrayList
[SW]::EnumWindows({ param($h, $l)
  $p2 = 0; [void][SW]::GetWindowThreadProcessId($h, [ref]$p2)
  if ($ids -contains [int]$p2) {
    $sb = New-Object Text.StringBuilder 512; [void][SW]::GetWindowText($h, $sb, 512); $t = $sb.ToString()
    if ($t -like 'Android Emulator*') { $script:main = $h }
    [void]$script:mine.Add(@{ h = $h; t = $t; v = [SW]::IsWindowVisible($h) })
  }
  $true }, [IntPtr]::Zero) | Out-Null
if (${show ? '$true' : '$false'}) {
  $saved = @(); if (Test-Path $file) { $saved = Get-Content $file | Where-Object { $_ } | ForEach-Object { [IntPtr][long]$_ } }
  foreach ($h in $saved) { if ([SW]::IsWindow($h)) { [void][SW]::ShowWindow($h, 5); $n++ } }
  # ما في ملف (انخبّت بنسخة قديمة): نوافذه اللي بلا عنوان كمان (فيهن الشاشة نفسها)
  if ($n -eq 0) { foreach ($w in $mine) { if ($w.t -eq '' -or $w.t -eq 'Emulator' -or $w.t -like 'Android Emulator*') { [void][SW]::ShowWindow($w.h, 5); $n++ } } }
  if ($main -ne [IntPtr]::Zero) { [void][SW]::ShowWindow($main, 5); [void][SW]::SetForegroundWindow($main); if ($n -eq 0) { $n = 1 } }
} else {
  $vis = @($mine | Where-Object { $_.v })
  if ($vis.Count -gt 0) { ($vis | ForEach-Object { [long]$_.h }) -join [Environment]::NewLine | Set-Content $file }
  foreach ($w in $vis) { [void][SW]::ShowWindow($w.h, 0); $n++ }
  if ($n -eq 0 -and $main -ne [IntPtr]::Zero) { $n = 1 }
}
Write-Output $n`;
  return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], 20000).then((r) => {
    const n = parseInt((r.out || '').trim(), 10) || 0;
    note(`المحاكي: ${show ? 'نافذته ظاهرة' : 'نافذته مخفية'} (${n} نافذة)${n ? '' : ' — ما لقيت نافذته (' + (r.err || '').slice(0, 160) + ')'}`);
    return n;
  });
}

/** (19/12) سجل السرعة: نوع الرسم اللي اختاره المحاكي، وحِمل أندرويد بعد دقيقتين — عشان نعرف السبب من الأرقام. */
function perfLater(tail) {
  const gpu = (String(tail).match(/(?:GPU emulation|graphics backend|Graphics Adapter|renderer)[^\n]{0,120}/i) || [''])[0].trim();
  setTimeout(async () => {
    if (!proc) return;
    const la = await adb(['shell', 'cat', '/proc/loadavg'], 15000);
    const mem = await adb(['shell', 'grep', '-E', 'MemAvailable', '/proc/meminfo'], 15000);
    const load = la.ok ? la.out.trim().split(/\s+/).slice(0, 3).join(' / ') : '?';
    const avail = mem.ok ? Math.round(Number((mem.out.match(/(\d+)/) || [0, 0])[1]) / 1024) + ' م.ب' : '?';
    note(`المحاكي: سرعة — حِمل أندرويد ${load} (على ${cores()} أنوية؛ فوق ${cores()} = مزحوم)، ذاكرة فاضية ${avail}${gpu ? '، ' + gpu.slice(0, 100) : ''}`);
  }, 120000);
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
  if (!proc) return true;
  await adb(['emu', 'kill'], 30000);          // بيحفظ لقطة للفتح السريع
  for (let i = 0; i < 20 && proc; i++) await new Promise((r) => setTimeout(r, 1000));
  if (proc) { try { proc.kill(); } catch (e) {} }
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
      mode: c.mode || 'phone', licenseAccepted: !!c.licenseAccepted, autoStart: c.autoStart !== false, apkSha: c.apkSha || '' };
  });
  ipcMain.handle('emu:accept', (e) => { if (!guard(e)) return false; const c = readCfg(); c.licenseAccepted = true; c.acceptedAt = new Date().toISOString(); writeCfg(c); log('emulator', 'صاحب المحل وافق على رخصة أدوات أندرويد من جوجل'); return true; });
  ipcMain.handle('emu:install', async (e) => {
    if (!guard(e)) return { ok: false };
    try { await install(); return { ok: true }; } catch (x) { say('error', 'التنزيل/التجهيز: ' + String(x.message || x)); return { ok: false, msg: state.msg }; }
  });
  ipcMain.handle('emu:accel', async (e) => (guard(e) ? accelCheck() : null));
  ipcMain.handle('emu:start', async (e, visible) => (guard(e) ? start(!!visible) : false));
  ipcMain.handle('emu:stop', async (e) => (guard(e) ? stop() : false));
  ipcMain.handle('emu:show', async (e, visible) => {
    if (!guard(e)) return false;
    if (!proc) return start(!!visible);
    wantVisible = !!visible;
    let n = 0;
    for (let i = 0; i < 4 && !n; i++) { if (i) await new Promise((r) => setTimeout(r, 2500)); n = await winShow(!!visible); }
    if (!n) note('المحاكي: ما لقيت نافذته (شغّال بس نافذته مش ظاهرة لويندوز) — ما عدت شغّلته');
    return !!n || !visible;
  });
  ipcMain.handle('emu:mode', async (e, mode) => {
    if (!guard(e) || !MODES[mode]) return false;
    const c = readCfg(); c.mode = mode; writeCfg(c);
    say('mode', mode === 'tablet' ? `وضع آيباد (${MODES.tablet.w}×${MODES.tablet.h})` : `وضع جوال (${MODES.phone.w}×${MODES.phone.h})`);
    if (proc) { await stop(); return start(false); }
    return true;
  });
  // (19/12) العرض جوّا شاشة جوالي: جسر ADB محلي (127.0.0.1) — الصفحة بتتصل فيه متل الجوال، وهو بيوصل للمحاكي عبر adb.
  let bridge = null;
  const ensureUp = async () => {
    if (!fs.existsSync(emuExe())) return false;
    await run(adbExe(), ['start-server'], 30000);
    if (proc && await booted()) return true;
    if (!proc) { log('emulator', 'عرض المحاكي طلب تشغيله — بيقلع (مخفي)'); return start(false); }
    for (let i = 0; i < 60; i++) { if (await booted()) return true; await new Promise((r) => setTimeout(r, 2000)); }
    return false;
  };
  ipcMain.handle('emu:bridge', async (e) => {
    if (!guard(e)) return { port: 0 };
    if (!bridge) bridge = await require('./adbbridge').start({ log: (m) => log('emulator', m), serial: SERIAL, ensure: ensureUp });
    return { port: bridge.port };
  });
  ipcMain.handle('emu:saver', async (e, on) => {
    if (!guard(e)) return false;
    const c = readCfg(); c.saver = !!on; writeCfg(c);
    note(`المحاكي: ${on ? 'الوضع الموفّر (نواتين — أبطأ وأخف على البطارية)' : 'الوضع العادي (4 أنوية)'}${proc ? ' — بيعيد التشغيل' : ''}`);
    if (proc) { await stop(); return start(false); }
    return true;
  });
  ipcMain.handle('emu:autostart', (e, on) => { if (!guard(e)) return false; const c = readCfg(); c.autoStart = !!on; writeCfg(c); return true; });
  ipcMain.handle('emu:apk', async (e, urls, sha256, size) => (guard(e) ? installApk(urls, sha256, size) : { ok: false }));

  // تشغيل مع البرنامج + حارس كل دقيقة
  setTimeout(() => { const c = readCfg(); if (c.autoStart !== false && c.licenseAccepted && fs.existsSync(emuExe())) start(false); }, 20000);
  setInterval(async () => {
    if (!wantRunning) return;
    if (!proc) { start(false); return; }
    if (Date.now() - lastBootOkAt < 60000) return;
    if (await booted()) lastBootOkAt = Date.now();
    else if (Date.now() - lastBootOkAt > 5 * 60000 && lastBootOkAt) { say('error', 'المحاكي ما بيرد من 5 دقائق — إعادة تشغيل'); await stop(); wantRunning = true; start(false); }
  }, 60000);
  app.on('before-quit', () => { wantRunning = false; if (proc) { try { execFile(adbExe(), ['-s', SERIAL, 'emu', 'kill'], { env: env() }); } catch (x) {} } });
}

/** For the main window's status bar. */
async function brief() {
  const installed = fs.existsSync(emuExe()) && fs.existsSync(path.join(imgDir(), 'system.img'));
  return { installed, running: !!proc, booted: proc ? Date.now() - lastBootOkAt < 120000 : false, phase: state.phase, msg: state.msg };
}

module.exports = { setup, brief };
