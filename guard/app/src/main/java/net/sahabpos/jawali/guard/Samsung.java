package net.sahabpos.jawali.guard;

import android.content.Context;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Samsung's «الحظر التلقائي» (Auto Blocker): blocks apps from outside the stores and commands over the USB cable, and
 * from One UI 8.5 may turn itself back on. Owner 20/12: the guard turns it off whenever it is on.
 * Where Samsung keeps it is not documented: the guard looks for its setting in the phone's settings lists (each key it
 * finds → the log); found → read / switched there; not found → the Settings screen itself (every 6 hours, and at once
 * when an install or a cable command is refused), through the accessibility service.
 * Also «الحماية المتقدمة» (Android 16): told when on (it may stop accessibility tools like this guard and Sahab).
 */
final class Samsung {
    private Samsung() {}

    private static final Pattern KEY = Pattern.compile("(?im)^([A-Za-z0-9_.]*auto_?blocker[A-Za-z0-9_.]*)=(.*)$");

    /** "on" / "off" / "unknown" (+ how it is known). */
    static String state(Context c) {
        String ui = G.store(c).getString("ab_ui", "");
        long at = G.store(c).getLong("ab_ui_at", 0);
        String keyState = G.store(c).getString("ab_key_state", "");
        if (!keyState.isEmpty()) return keyState;
        if (!ui.isEmpty()) return ui + " (من شاشة الإعدادات، " + ((System.currentTimeMillis() - at) / 60000) + " دقيقة)";
        return "unknown";
    }

    static void check(Context c) {
        try {
            long now = System.currentTimeMillis();
            if (now - G.store(c).getLong("ab_scan_at", 0) > 12 * 3600_000L) scan(c);
            List<String> keys = G.list(c, "ab_keys");
            if (!keys.isEmpty()) {
                List<String> onKeys = new ArrayList<>();
                for (String k : keys) {
                    String[] p = k.split(" ", 2);
                    String v = SelfAdb.run(c, "settings get " + p[0] + " " + p[1] + " 2>/dev/null").trim();
                    if ("1".equals(v) || "true".equalsIgnoreCase(v)) onKeys.add(k);
                }
                boolean on = !onKeys.isEmpty();
                G.store(c).edit().putString("ab_key_state", on ? "on" : "off").apply();
                if (on) {
                    G.log(c, "الحظر التلقائي مشغّل (" + String.join("، ", onKeys) + ") — بطفيه");
                    // only the keys that are «on» (1 / true) are switched to 0
                    for (String k : onKeys) { String[] p = k.split(" ", 2); SelfAdb.run(c, "settings put " + p[0] + " " + p[1] + " 0 2>&1"); }
                    boolean still = false;
                    for (String k : onKeys) { String[] p = k.split(" ", 2); String v = SelfAdb.run(c, "settings get " + p[0] + " " + p[1]).trim(); if ("1".equals(v) || "true".equalsIgnoreCase(v)) still = true; }
                    if (still) { G.log(c, "إعداده ما قبل الإطفاء من الأوامر — بطفيه من شاشة الإعدادات"); Jobs.want(c, Jobs.AUTO_BLOCKER); }
                    else {
                        G.alert(c, 110, "🛡️ الحظر التلقائي رجع اشتغل", "وطفّيته من إعداده — وبتأكد من شاشة الإعدادات إنه انطفى فعلاً.");
                        // the setting changed; Samsung's own screen is the proof it is really off
                        Jobs.want(c, Jobs.AUTO_BLOCKER);
                    }
                }
                return;
            }
            // Its setting is not known: the Settings screen, every 6 hours.
            if (now - G.store(c).getLong("ab_ui_at", 0) > 6 * 3600_000L && !Jobs.pending(c).contains(Jobs.AUTO_BLOCKER)) {
                G.store(c).edit().putLong("ab_ui_at", now).apply();
                Jobs.want(c, Jobs.AUTO_BLOCKER);
            }
        } catch (Throwable t) { G.log(c, "فحص الحظر التلقائي: " + SelfAdb.why(t)); }
    }

    /** Looks for Auto Blocker's setting in the three settings lists; each key found → the log. */
    static void scan(Context c) throws Exception {
        G.store(c).edit().putLong("ab_scan_at", System.currentTimeMillis()).apply();
        List<String> found = new ArrayList<>();
        StringBuilder seen = new StringBuilder();
        for (String ns : new String[] {"global", "secure", "system"}) {
            String all = SelfAdb.run(c, "settings list " + ns + " 2>/dev/null");
            Matcher m = KEY.matcher(all);
            while (m.find()) { found.add(ns + " " + m.group(1)); seen.append(ns).append(":").append(m.group(1)).append("=").append(m.group(2).trim()).append(" "); }
        }
        G.store(c).edit().putString("ab_keys", String.join("\n", found)).apply();
        G.log(c, found.isEmpty() ? "ما لقيت إعداد الحظر التلقائي بين إعدادات الجوال — بفحصه من شاشة الإعدادات" : "إعدادات الحظر التلقائي: " + seen.toString().trim());
    }

    /** Android 16 «الحماية المتقدمة»: "on" / "off" / "unknown"; told when it turns on. */
    static String advancedProtection(Context c) {
        String v = "unknown";
        try {
            Object m = c.getSystemService("advanced_protection");
            if (m != null) v = Boolean.TRUE.equals(m.getClass().getMethod("isAdvancedProtectionEnabled").invoke(m)) ? "on" : "off";
        } catch (Throwable ignored) {}
        String last = G.store(c).getString("ap_last", "");
        if (!v.equals(last)) {
            G.store(c).edit().putString("ap_last", v).apply();
            if ("on".equals(v)) G.alert(c, 111, "⚠️ «الحماية المتقدمة» مشغّلة", "ممكن توقف إمكانية الوصول للحارس وسحاب. طفّيها من الإعدادات ← الأمان والخصوصية.");
            else if (!last.isEmpty()) G.log(c, "الحماية المتقدمة: " + v);
        }
        return v;
    }
}
