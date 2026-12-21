package net.sahabpos.jawali.guard;

import android.content.Context;
import android.os.Build;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Owner 21/12 («حارس شاشة جوالي بدك تخلي التحديث يصل اله دون الضغط على اي زر»): the guard updates itself.
 * Every 6 hours (and soon after it starts), when its own link to the phone works: the published guard's SHA-256
 * (downloads/guard/JawaliGuard.apk.sha256) is compared with the APK installed now; different → the new APK is
 * downloaded, its SHA-256 checked, and installed over itself through its own link (pm install -r: same signature
 * only, never a downgrade). The install outlives the guard's own process; after it, Android starts the new one
 * (MY_PACKAGE_REPLACED) and it writes whether the update went in. Every step and every reason → the log.
 */
final class Updater {
    private Updater() {}

    private static final String BASE = "https://nguksqxmoaborxorbquw.supabase.co/storage/v1/object/public/downloads/guard/";
    private static boolean running = false;
    private static boolean startedFresh = true;

    /** 21/12: an update is downloading or installing — nothing may restart the phone's adb now (it killed one). */
    static boolean busy(Context c) { return running || !G.store(c).getString("upd_want", "").isEmpty(); }

    /** Called by the guard's minute check. */
    static void check(Context c, boolean linked) {
        try {
            long now = System.currentTimeMillis();
            // After an update: did it go in?
            String want = G.store(c).getString("upd_want", "");
            if (!want.isEmpty()) {
                String mine = sha(new File(c.getApplicationInfo().sourceDir));
                if (want.equals(mine)) G.log(c, "✅ الحارس تحدّث لحاله للنسخة الجديدة (" + version(c) + ")");
                else if (now - G.store(c).getLong("upd_at", 0) > 5 * 60_000L) {
                    // 21/12: why it didn't go in (pm's own answer), and another try in 15 minutes instead of 6 hours.
                    String why = "";
                    try { why = SelfAdb.run(c, "cat /data/local/tmp/guard-update.txt 2>&1").trim(); } catch (Throwable t) { why = "ما قدرت أقرا الجواب: " + SelfAdb.why(t); }
                    if (why.isEmpty()) why = "ما في جواب من التثبيت (غالباً انقطع قبل ما يخلص)";
                    G.log(c, "⚠️ تحديث الحارس ما دخل — النسخة المثبتة لسا القديمة (" + version(c) + "). السبب: " + (why.length() > 200 ? why.substring(0, 200) : why) + " — بجرّب كمان 15 دقيقة");
                    G.store(c).edit().putLong("upd_check_at", now - 6 * 3600_000L + 15 * 60_000L).apply();
                }
                else return;   // still installing
                G.store(c).edit().remove("upd_want").apply();
            }
            if (!linked || running) return;
            long last = G.store(c).getLong("upd_check_at", 0);
            // every 6 hours; once soon after the guard starts (≥ 15 minutes since the last look)
            if (now - last < (startedFresh ? 15 * 60_000L : 6 * 3600_000L)) return;
            startedFresh = false;
            G.store(c).edit().putLong("upd_check_at", now).apply();
            running = true;
            new Thread(() -> { try { run(c); } finally { running = false; } }, "guard-update").start();
        } catch (Throwable t) { G.log(c, "فحص تحديث الحارس: " + t.getClass().getSimpleName() + " " + t.getMessage()); }
    }

    private static void run(Context c) {
        File f = null;
        try {
            String remote = text(BASE + "JawaliGuard.apk.sha256").trim().toLowerCase(java.util.Locale.ROOT);
            if (!remote.matches("[0-9a-f]{64}")) { G.log(c, "تحديث الحارس: ما قدرت أقرا بصمة النسخة المنشورة («" + (remote.length() > 40 ? remote.substring(0, 40) : remote) + "»)"); return; }
            String mine = sha(new File(c.getApplicationInfo().sourceDir));
            if (remote.equals(mine)) return;   // already the published one (not logged: every 6 hours)
            G.log(c, "في نسخة حارس جديدة — بنزّلها وبحدّث حالي (المثبتة " + version(c) + ")");
            File dir = c.getExternalCacheDir();
            if (dir == null) { G.log(c, "تحديث الحارس: ما في مكان أنزّل فيه الملف"); return; }
            f = new File(dir, "JawaliGuard-new.apk");
            download(BASE + "JawaliGuard.apk", f);
            String got = sha(f);
            if (!remote.equals(got)) { G.log(c, "⚠️ تحديث الحارس: الملف اللي نزل بصمته غير المنشورة — ما ثبّته"); return; }
            String tmp = "/data/local/tmp/JawaliGuard-new.apk";
            String cp = SelfAdb.run(c, "cp '" + f.getAbsolutePath() + "' " + tmp + " 2>&1 && echo OK").trim();
            if (!cp.endsWith("OK")) { G.log(c, "⚠️ تحديث الحارس: ما قدرت أنسخ الملف للتثبيت — " + cp); return; }
            G.store(c).edit().putString("upd_want", remote).putLong("upd_at", System.currentTimeMillis()).apply();
            G.log(c, "بثبّت نسخة الحارس الجديدة هلا — الحارس بيوقف ثواني وبيرجع لحاله");
            // Detached: the install goes on after this process is replaced.
            SelfAdb.run(c, "nohup sh -c 'sleep 2; pm install -r -g " + tmp + " > /data/local/tmp/guard-update.txt 2>&1; rm -f " + tmp + "' >/dev/null 2>&1 &");
        } catch (Throwable t) {
            G.log(c, "⚠️ تحديث الحارس ما زبط: " + t.getClass().getSimpleName() + (t.getMessage() != null ? " " + t.getMessage() : ""));
        } finally {
            if (f != null && G.store(c).getString("upd_want", "").isEmpty()) { try { f.delete(); } catch (Throwable ignored) {} }
        }
    }

    static String version(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Throwable t) { return "?"; }
    }

    private static String text(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url + "?t=" + System.currentTimeMillis()).openConnection();
        h.setConnectTimeout(15000); h.setReadTimeout(20000);
        try (InputStream in = h.getInputStream()) {
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096]; int n;
            while ((n = in.read(buf)) > 0 && b.size() < 4096) b.write(buf, 0, n);
            return b.toString("UTF-8");
        } finally { h.disconnect(); }
    }

    private static void download(String url, File to) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url + "?t=" + System.currentTimeMillis()).openConnection();
        h.setConnectTimeout(15000); h.setReadTimeout(60000);
        int code = h.getResponseCode();
        if (code != 200) throw new IllegalStateException("HTTP " + code);
        try (InputStream in = h.getInputStream(); FileOutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[65536]; int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } finally { h.disconnect(); }
    }

    static String sha(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536]; int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder s = new StringBuilder();
        for (byte b : md.digest()) s.append(String.format("%02x", b));
        return s.toString();
    }
}
