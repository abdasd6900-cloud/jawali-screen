package net.sahabpos.jawali.guard;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * The guard's shared helpers: its store (device-protected: readable before the first unlock after a restart), its
 * log (the last 400 lines — «شاشة جوالي» and Sahab read it through `dumpsys`), notices, and the phone's state.
 */
final class G {
    static final String TAG = "JawaliGuard";
    static final String PKG = "net.sahabpos.jawali.guard";
    /** What «شاشة جوالي» on the computer watches: the guard needs the phone unlocked (it unlocks it with its saved PIN). */
    static final String UNLOCK_KEY = "jawali_guard_unlock";
    private static final String CH = "guard";
    private static final String CH_ALERT = "guard_alert";

    private G() {}

    static Context dps(Context c) {
        Context a = c.getApplicationContext();
        return a.isDeviceProtectedStorage() ? a : a.createDeviceProtectedStorageContext();
    }

    static SharedPreferences store(Context c) { return dps(c).getSharedPreferences("guard", Context.MODE_PRIVATE); }

    // ---------------- the log ----------------

    private static final Object LOCK = new Object();

    /** One line in the guard's log (and Android's): what it found, did, or could not do — and why. */
    static void log(Context c, String text) {
        String line = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date()) + " | " + text.replace('\n', ' ');
        Log.i(TAG, line);
        synchronized (LOCK) {
            SharedPreferences p = store(c);
            long seq = p.getLong("log_seq", 0) + 1;
            String all = p.getString("log", "");
            String next = seq + " " + line + "\n" + all;
            // the newest first, the last 400 lines
            int n = 0, cut = -1;
            for (int i = 0; i < next.length(); i++) if (next.charAt(i) == '\n' && ++n == 400) { cut = i + 1; break; }
            if (cut > 0) next = next.substring(0, cut);
            p.edit().putString("log", next).putLong("log_seq", seq).apply();
        }
        send(c, "guard", text, null);
    }

    // ---------------- the log on the server ----------------
    // Owner 20/12 («ما عمل اقتران لوحده» — its log was only readable on the computer's screen): every line, and its
    // state when it changes, also go to the server's log (jawali_logs, session «guard-<model>»), the same place as
    // «شاشة جوالي»'s own lines. Never a code or PIN (the guard never writes them anywhere). No internet → kept (≤ 200)
    // and sent with the next line.
    private static final String SB = "https://nguksqxmoaborxorbquw.supabase.co";
    private static final String ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ndWtzcXhtb2Fib3J4b3JicXV3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyNzUwNzUsImV4cCI6MjExMDg1MTA3NX0.B-Ky-8QIW5hmYY309YojZ4cbca_dqc-hgnzTjCPCnBM";
    private static final java.util.ArrayDeque<org.json.JSONObject> OUT = new java.util.ArrayDeque<>();
    private static boolean sending = false;

    static void send(Context c, String kind, String message, String details) {
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("session", "guard-" + Build.MODEL);
            o.put("kind", kind);
            o.put("message", message.length() > 1500 ? message.substring(0, 1500) : message);
            o.put("details", details != null ? details : sdk());
            synchronized (OUT) {
                OUT.add(o);
                while (OUT.size() > 200) OUT.poll();
                if (sending) return;
                sending = true;
            }
            new Thread(G::flush, "guard-send").start();
        } catch (Throwable ignored) {}
    }

    private static void flush() {
        try {
            while (true) {
                org.json.JSONArray batch = new org.json.JSONArray();
                synchronized (OUT) {
                    if (OUT.isEmpty()) { sending = false; return; }
                    for (org.json.JSONObject o : OUT) { batch.put(o); if (batch.length() >= 50) break; }
                }
                java.net.HttpURLConnection h = (java.net.HttpURLConnection) new java.net.URL(SB + "/rest/v1/jawali_logs").openConnection();
                h.setConnectTimeout(15000); h.setReadTimeout(20000);
                h.setRequestMethod("POST"); h.setDoOutput(true);
                h.setRequestProperty("apikey", ANON);
                h.setRequestProperty("Authorization", "Bearer " + ANON);
                h.setRequestProperty("Content-Type", "application/json");
                h.setRequestProperty("Prefer", "return=minimal");
                h.getOutputStream().write(batch.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                int code = h.getResponseCode();
                h.disconnect();
                if (code < 200 || code >= 300) { Log.w(TAG, "log upload: HTTP " + code); synchronized (OUT) { sending = false; } return; }
                synchronized (OUT) { for (int i = 0; i < batch.length() && !OUT.isEmpty(); i++) OUT.poll(); }
            }
        } catch (Throwable t) {
            Log.w(TAG, "log upload: " + t);   // no internet: kept for the next line
            synchronized (OUT) { sending = false; }
        }
    }

    static String logText(Context c) { return store(c).getString("log", ""); }

    // ---------------- notices ----------------

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CH, "الحارس شغّال", NotificationManager.IMPORTANCE_MIN));
        nm.createNotificationChannel(new NotificationChannel(CH_ALERT, "تنبيهات الحارس", NotificationManager.IMPORTANCE_HIGH));
    }

    static Notification ongoing(Context c, String text) {
        channels(c);
        PendingIntent pi = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(c, CH)
            .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
            .setContentTitle("🛡️ حارس شاشة جوالي")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
    }

    /** A notice the owner should see (also in the log). Same id = replaces the last one of its kind. */
    static void alert(Context c, int id, String title, String text) {
        log(c, title + " — " + text);
        try {
            channels(c);
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm == null) return;
            PendingIntent pi = PendingIntent.getActivity(c, id, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
            nm.notify(id, new Notification.Builder(c, CH_ALERT)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build());
        } catch (Throwable t) { Log.w(TAG, "alert: " + t); }
    }

    static void cancel(Context c, int id) {
        try { NotificationManager nm = c.getSystemService(NotificationManager.class); if (nm != null) nm.cancel(id); } catch (Throwable ignored) {}
    }

    // ---------------- the phone ----------------

    static boolean canWriteSecure(Context c) {
        return c.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") == PackageManager.PERMISSION_GRANTED;
    }

    static int global(Context c, String key, int def) {
        try { return Settings.Global.getInt(c.getContentResolver(), key, def); } catch (Throwable t) { return def; }
    }

    static boolean onWifi(Context c) {
        try {
            ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
            if (cm == null || cm.getActiveNetwork() == null) return false;
            NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
            return nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
        } catch (Throwable t) { return false; }
    }

    /** The Wi-Fi's name, when Android tells it (it may hide it: then ""). */
    @SuppressWarnings("deprecation")
    static String ssid(Context c) {
        try {
            WifiManager wm = c.getApplicationContext().getSystemService(WifiManager.class);
            WifiInfo wi = wm == null ? null : wm.getConnectionInfo();
            String s = wi == null ? "" : wi.getSSID();
            if (s == null || "<unknown ssid>".equals(s)) return "";
            return s.replace("\"", "");
        } catch (Throwable t) { return ""; }
    }

    static boolean locked(Context c) {
        try {
            android.app.KeyguardManager km = c.getSystemService(android.app.KeyguardManager.class);
            return km != null && km.isKeyguardLocked();
        } catch (Throwable t) { return false; }
    }

    static boolean userUnlocked(Context c) {
        try {
            android.os.UserManager um = c.getSystemService(android.os.UserManager.class);
            return um == null || um.isUserUnlocked();
        } catch (Throwable t) { return true; }
    }

    static boolean installed(Context c, String pkg) {
        try { c.getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Throwable t) { return false; }
    }

    /** Lines of a set kept as one string (protected apps, trusted computers, trusted networks). */
    static List<String> list(Context c, String key) {
        List<String> out = new ArrayList<>();
        for (String s : store(c).getString(key, "").split("\n")) if (!s.trim().isEmpty()) out.add(s.trim());
        return out;
    }

    static void listAdd(Context c, String key, String v) {
        List<String> l = list(c, key);
        if (l.contains(v)) return;
        l.add(v);
        store(c).edit().putString(key, String.join("\n", l)).apply();
    }

    static void listRemove(Context c, String key, String v) {
        List<String> l = list(c, key);
        if (!l.remove(v)) return;
        store(c).edit().putString(key, String.join("\n", l)).apply();
    }

    static String sdk() { return "Android " + Build.VERSION.SDK_INT + ", " + Build.MANUFACTURER + " " + Build.MODEL; }
}
