package net.sahabpos.jawali.guard;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.FileDescriptor;
import java.io.PrintWriter;

/**
 * Owner 20/12 «احتياطات الأمان… ما بدي ولا ثغره»: every minute (and at once on a restart, on Wi-Fi, on a command)
 *  1. developer options, USB debugging, wireless debugging (on Wi-Fi) and «no authorization timeout» back on;
 *  2. its own link to the phone (wireless debugging) connected — paired again by itself when Android dropped it;
 *  3. the protected apps' permissions put back;
 *  4. Samsung's «الحظر التلقائي» turned off when it came back on (the owner's choice, 20/12);
 *  5. «الحماية المتقدمة» / Play Protect watched and told;
 *  6. what needs the screen (pairing, Auto Blocker) while the phone is locked: «شاشة جوالي» on the computer is asked to
 *     unlock it with the PIN saved there (Settings.Global jawali_guard_unlock = the time); the PIN never comes here.
 * Every change, failure and reason → the log (`dumpsys activity service …GuardService` prints it).
 */
public class GuardService extends Service {
    private HandlerThread thread;
    private Handler h;
    private volatile String status = "{}";
    private int linkFails = 0;
    private long lockedSince = 0;
    private ConnectivityManager.NetworkCallback netCb;

    static void start(Context c, String why) {
        try {
            Intent i = new Intent(c, GuardService.class).putExtra("why", why);
            c.startForegroundService(i);
        } catch (Throwable t) {
            G.log(c, "ما قدرت أشغّل الحارس (" + why + "): " + SelfAdb.why(t));
        }
    }

    @Override public void onCreate() {
        super.onCreate();
        Notification_start();
        thread = new HandlerThread("guard");
        thread.start();
        h = new Handler(thread.getLooper());
        h.post(this::tick);
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            netCb = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { h.postDelayed(() -> check("رجع الوايفاي"), 3000); }
            };
            if (cm != null) cm.registerNetworkCallback(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), netCb);
        } catch (Throwable t) { G.log(this, "متابعة الوايفاي: " + SelfAdb.why(t)); }
        G.log(this, "الحارس اشتغل (" + G.sdk() + (G.userUnlocked(this) ? "" : "، قبل أول فتح للقفل") + ")");
    }

    private void Notification_start() {
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, G.ongoing(this, "شغّال"), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(1, G.ongoing(this, "شغّال"));
        } catch (Throwable t) { G.log(this, "إشعار الحارس الدائم: " + SelfAdb.why(t)); }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String why = intent == null ? "رجع اشتغل" : String.valueOf(intent.getStringExtra("why"));
        if (h != null) h.post(() -> check(why));
        return START_STICKY;
    }

    @Override public void onDestroy() {
        try { ConnectivityManager cm = getSystemService(ConnectivityManager.class); if (cm != null && netCb != null) cm.unregisterNetworkCallback(netCb); } catch (Throwable ignored) {}
        G.log(this, "الحارس وقف — Android وقّفه؛ بيرجع لحاله (START_STICKY / إعادة التشغيل / سحاب)");
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void tick() {
        check("كل دقيقة");
        h.postDelayed(this::tick, 60_000);
    }

    private void check(String why) {
        Context c = this;
        JSONObject st = new JSONObject();
        try {
            st.put("at", System.currentTimeMillis());
            st.put("why", why);
            st.put("device", G.sdk());
            st.put("version", versionName());
            boolean secure = G.canWriteSecure(c);
            st.put("writeSecure", secure);
            boolean wifi = G.onWifi(c);
            st.put("wifi", wifi);
            st.put("ssid", G.ssid(c));
            st.put("userUnlocked", G.userUnlocked(c));
            boolean locked = G.locked(c);
            st.put("locked", locked);

            // 1) developer options, debugging, no authorization timeout
            if (secure) {
                StringBuilder on = new StringBuilder();
                putIf(c, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 1, "خيارات المطور", on);
                putIf(c, Settings.Global.ADB_ENABLED, 1, "تصحيح USB", on);
                // 0 = an allowed computer never expires (Android drops an unused one after 7 days otherwise)
                putIf(c, "adb_allowed_connection_time", 0, "إلغاء انتهاء مهلة تراخيص التصحيح", on);
                if (wifi) putIf(c, "adb_wifi_enabled", 1, "التصحيح اللاسلكي", on);
                if (on.length() > 0) G.log(c, "🔧 رجّعت شغّلت: " + on.substring(0, on.length() - 2));
                G.cancel(c, 101);
            } else if (!G.store(c).getBoolean("told_secure", false)) {
                G.store(c).edit().putBoolean("told_secure", true).apply();
                G.alert(c, 101, "⚠️ الحارس ناقصه إذن", "وصّل الجوال بشاشة جوالي على الحاسوب واضغط «ثبّت الحارس» مرة — بياخد إذن تعديل الإعدادات.");
            }
            st.put("devOptions", G.global(c, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1);
            st.put("usbDebug", G.global(c, Settings.Global.ADB_ENABLED, 0) == 1);
            st.put("wifiDebug", G.global(c, "adb_wifi_enabled", 0) == 1);
            st.put("noTimeout", G.global(c, "adb_allowed_connection_time", -1) == 0);

            // 2) the guard's own link
            boolean linked = false;
            if (wifi && G.global(c, "adb_wifi_enabled", 0) == 1) {
                linked = SelfAdb.connect(c);
                if (linked) {
                    if (linkFails >= 3) G.log(c, "✅ الربط مع الجوال رجع");
                    linkFails = 0;
                    Jobs.done(c, Jobs.PAIR);
                } else if (++linkFails == 3) {
                    G.log(c, "الربط مع الجوال ما بيتصل 3 مرات (" + G.store(c).getString("adb_err", "") + ")" + (SelfAdb.paired(c) ? " — بعيد الإقران لحالي" : " — بعمل الإقران لحالي"));
                    Jobs.want(c, Jobs.PAIR);
                }
                if (!SelfAdb.paired(c) && !linked) Jobs.want(c, Jobs.PAIR);
            }
            st.put("paired", SelfAdb.paired(c));
            st.put("linked", linked);
            // Owner 20/12 (installed on the phone itself, without the computer): once its own link works it gives itself
            // what the computer would have given — the right to change settings, its accessibility, its battery exemption.
            if (linked) selfRights(c);
            // Owner 21/12 («انا سمحت سابقا وهلا التصحيح متصل» — allowed while the network's name was hidden, so it was
            // never learnt): linked over wireless debugging on a network = the owner allowed it there → known from now on.
            if (linked) {
                String ssidNow = G.ssid(c);
                if (!ssidNow.isEmpty() && !G.list(c, "trusted_ssid").contains(ssidNow)) {
                    G.listAdd(c, "trusted_ssid", ssidNow);
                    G.log(c, "حفظت شبكة " + ssidNow + " كشبكة معروفة للتصحيح اللاسلكي — الربط شغّال عليها، يعني سمحت عليها قبل");
                }
            }

            // 2b) Owner 21/12 («توصيل الجوال عبر usb اله علاقه بمشكلة الاتصال»): the computer over Wi-Fi, not the cable.
            if (linked) pcPort(c, st);

            // 3) the protected apps
            Apps.restoreAll(c, linked);
            JSONArray apps = new JSONArray();
            for (String p : G.list(c, Apps.LIST)) apps.put(new JSONObject().put("pkg", p).put("label", Apps.label(c, p)).put("installed", G.installed(c, p)));
            st.put("apps", apps);

            // 4) the guard itself never put to sleep; Samsung's checks
            // Owner 21/12 (Xiaomi: the guard kept opening the screen for «إطفاء الحظر التلقائي», a Samsung-only setting,
            // and failed 3 times): Samsung's checks only on a Samsung phone; on any other the job is dropped (logged once).
            boolean samsung = "samsung".equalsIgnoreCase(Build.MANUFACTURER);
            if (!samsung && Jobs.pending(c).contains(Jobs.AUTO_BLOCKER)) {
                G.listRemove(c, "jobs", Jobs.AUTO_BLOCKER);
                G.log(c, "شلت مهمة «إطفاء الحظر التلقائي» — هالإعداد بجوالات سامسونج بس، وهاد " + Build.MANUFACTURER);
            }
            if (linked) {
                selfBattery(c);
                if (samsung) Samsung.check(c);
            }
            Updater.check(c, linked);
            st.put("autoBlocker", samsung ? Samsung.state(c) : "مش سامسونج");
            st.put("advancedProtection", samsung ? Samsung.advancedProtection(c) : "مش سامسونج");
            st.put("playProtect", G.global(c, "package_verifier_enable", 1) == 1);
            st.put("trustedComputers", new JSONArray(G.list(c, "trusted_fp")));
            st.put("trustedNetworks", new JSONArray(G.list(c, "trusted_ssid")));
            st.put("a11y", Apps.services(c, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, G.PKG).size() > 0);

            // 5) what needs the screen: asks «شاشة جوالي» to unlock while locked
            JSONArray jobs = new JSONArray(Jobs.pending(c));
            st.put("jobs", jobs);
            // After a restart nothing of the apps (Sahab, WhatsApp, the banks) runs before the first unlock: the
            // computer is asked to unlock it too (and the owner told once).
            boolean beforeFirstUnlock = !G.userUnlocked(c);
            if (beforeFirstUnlock && !G.store(c).getBoolean("told_boot", false)) {
                G.store(c).edit().putBoolean("told_boot", true).apply();
                G.alert(c, 103, "🔒 الجوال انعاد تشغيله", "البرامج ما بتشتغل قبل أول فتح للقفل — طلبت من شاشة جوالي على الحاسوب تفتحه؛ إذا الحاسوب مطفي افتحه انت مرة.");
            } else if (!beforeFirstUnlock && G.store(c).getBoolean("told_boot", false)) {
                G.store(c).edit().remove("told_boot").apply();
                G.cancel(c, 103);
                G.log(c, "✅ انفتح القفل بعد إعادة التشغيل");
            }
            if ((jobs.length() > 0 && locked) || beforeFirstUnlock) {
                if (lockedSince == 0) lockedSince = System.currentTimeMillis();
                if (secure) Settings.Global.putString(getContentResolver(), G.UNLOCK_KEY, String.valueOf(System.currentTimeMillis()));
                if (System.currentTimeMillis() - lockedSince > 10 * 60_000L && !G.store(c).getBoolean("told_locked", false)) {
                    G.store(c).edit().putBoolean("told_locked", true).apply();
                    G.alert(c, 102, "🔒 الحارس بدّه الجوال مفتوح", (beforeFirstUnlock ? "بعد إعادة التشغيل" : "عنده شغل (" + Jobs.labels(c) + ")") + " — شاشة جوالي على الحاسوب ما فتحته خلال 10 دقائق. افتح القفل مرة.");
                }
            } else {
                lockedSince = 0;
                if (G.store(c).getBoolean("told_locked", false)) { G.store(c).edit().remove("told_locked").apply(); G.cancel(c, 102); }
                if (secure && Settings.Global.getString(getContentResolver(), G.UNLOCK_KEY) != null) Settings.Global.putString(getContentResolver(), G.UNLOCK_KEY, null);
                if (jobs.length() > 0 && !locked) GuardA11y.kick(c);
            }
        } catch (Throwable t) {
            G.log(c, "خطأ بالفحص: " + SelfAdb.why(t));
        }
        status = st.toString();
        G.store(c).edit().putString("status", status).apply();
        // The state on the server too: when something in it changed (not the time / reason), or once an hour.
        try {
            JSONObject cmp = new JSONObject(status); cmp.remove("at"); cmp.remove("why");
            String sig = cmp.toString();
            long last = G.store(c).getLong("state_sent_at", 0);
            if (!sig.equals(G.store(c).getString("state_sent", "")) || System.currentTimeMillis() - last > 3600_000L) {
                G.store(c).edit().putString("state_sent", sig).putLong("state_sent_at", System.currentTimeMillis()).apply();
                G.send(c, "guard-state", "حالة الحارس (" + why + ")", status);
            }
        } catch (Throwable ignored) {}
    }

    /** ADB port 5555 for «شاشة جوالي» on the computer: only on a known network, never during the guard's own update,
     *  at most once per boot (it restarts the phone's adb — Sahab's link drops a few seconds). Every decision logged. */
    private void pcPort(Context c, JSONObject st) {
        try {
            String prop = SelfAdb.run(c, "getprop service.adb.tcp.port").trim();
            st.put("pcPort", prop);
            if ("5555".equals(prop)) {
                if (!G.store(c).getBoolean("pc_port_ok", false)) { G.store(c).edit().putBoolean("pc_port_ok", true).apply(); G.log(c, "📶 منفذ الحاسوب (5555) مفتوح — شاشة جوالي بتتصل بالواي فاي بدون كابل"); }
                return;
            }
            if (G.store(c).getBoolean("pc_port_ok", false)) { G.store(c).edit().putBoolean("pc_port_ok", false).apply(); G.log(c, "📶 منفذ الحاسوب انسكّر (غالباً إعادة تشغيل أو تصحيح USB انطفى)"); }
            String ssid = G.ssid(c);
            long boot = System.currentTimeMillis() - android.os.SystemClock.elapsedRealtime();
            boolean triedThisBoot = Math.abs(G.store(c).getLong("pc_port_boot", 0) - boot) < 120_000L;
            String skip = ssid.isEmpty() || !G.list(c, "trusted_ssid").contains(ssid) ? "الشبكة " + (ssid.isEmpty() ? "(اسمها مخفي)" : ssid) + " مش معروفة"
                    : Updater.busy(c) ? "الحارس عم يتحدّث — بستنى لحد ما يخلص"
                    : triedThisBoot ? "انفتح مرة من وقت آخر تشغيل للجوال وما ضل — ما بفتحه تاني لحد إعادة التشغيل (حتى ما يقطع ربط سحاب كل شوي)"
                    : "";
            if (!skip.isEmpty()) {
                if (!skip.equals(G.store(c).getString("pc_port_skip", ""))) { G.store(c).edit().putString("pc_port_skip", skip).apply(); G.log(c, "📶 منفذ الحاسوب ما فتحته: " + skip); }
                return;
            }
            G.store(c).edit().putLong("pc_port_boot", boot).remove("pc_port_skip").apply();
            G.log(c, "📶 بفتح منفذ الحاسوب (5555) على شبكة " + ssid + " — ربط سحاب والحارس بينقطع ثواني وبيرجع لحاله");
            String out = SelfAdb.openPcPort(c);
            G.log(c, "📶 منفذ الحاسوب: " + (out.isEmpty() ? "انبعت الأمر" : out));
        } catch (Throwable t) {
            String w = SelfAdb.why(t);
            if (!w.equals(G.store(c).getString("pc_port_err", ""))) { G.store(c).edit().putString("pc_port_err", w).apply(); G.log(c, "📶 منفذ الحاسوب: " + w); }
        }
    }

    private static void putIf(Context c, String key, int v, String label, StringBuilder on) {
        try {
            if (G.global(c, key, -1) == v) return;
            Settings.Global.putInt(c.getContentResolver(), key, v);
            on.append(label).append("، ");
        } catch (Throwable t) { G.log(c, "ما قدرت أشغّل " + label + ": " + SelfAdb.why(t)); }
    }

    private void selfRights(Context c) {
        try {
            if (!G.canWriteSecure(c)) {
                String r = SelfAdb.run(c, "pm grant " + G.PKG + " android.permission.WRITE_SECURE_SETTINGS 2>&1").trim();
                G.log(c, G.canWriteSecure(c) ? "✅ أعطيت حالي إذن تعديل الإعدادات (عن طريق ربطي)" : "ما قدرت آخد إذن تعديل الإعدادات: " + r);
                if (G.canWriteSecure(c)) G.store(c).edit().remove("told_secure").apply();
            }
            String comp = G.PKG + "/" + G.PKG + ".GuardA11y";
            String cur = android.provider.Settings.Secure.getString(c.getContentResolver(), android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (cur == null || !cur.contains(comp)) {
                SelfAdb.run(c, "appops set " + G.PKG + " ACCESS_RESTRICTED_SETTINGS allow 2>&1");
                String next = (cur == null || cur.isEmpty() || "null".equals(cur) ? "" : cur + ":") + comp;
                SelfAdb.run(c, "settings put secure enabled_accessibility_services '" + next + "'; settings put secure accessibility_enabled 1");
                G.log(c, "🔧 شغّلت إمكانية الوصول للحارس (عن طريق ربطي)");
            }
        } catch (Throwable t) { G.log(c, "صلاحيات الحارس لحاله: " + SelfAdb.why(t)); }
    }

    private void selfBattery(Context c) {
        try {
            if (SelfAdb.run(c, "cmd deviceidle whitelist 2>/dev/null").contains("," + G.PKG + ",")) return;
            String r = SelfAdb.run(c, "cmd deviceidle whitelist +" + G.PKG + " 2>&1; am set-standby-bucket " + G.PKG + " active 2>&1").trim();
            G.log(c, "استثنيت الحارس من توفير البطارية: " + r);
        } catch (Throwable t) { G.log(c, "استثناء الحارس من البطارية: " + SelfAdb.why(t)); }
    }

    private String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Throwable t) { return "?"; }
    }

    /** What «شاشة جوالي» and Sahab read: `dumpsys activity service net.sahabpos.jawali.guard/.GuardService`. */
    @Override protected void dump(FileDescriptor fd, PrintWriter w, String[] args) {
        w.println("GUARD-STATUS " + G.store(this).getString("status", status));
        w.println("GUARD-LOG-BEGIN");
        w.print(G.logText(this));
        w.println("GUARD-LOG-END");
    }
}
