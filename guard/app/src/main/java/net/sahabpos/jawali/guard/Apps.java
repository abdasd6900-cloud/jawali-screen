package net.sahabpos.jawali.guard;

import android.content.Context;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Owner 20/12 «صلاحيات البرامج اللي بتختارها»: an app the owner protects is photographed once, as it is when it
 * works (its granted permissions, its allowed special accesses, its accessibility / notification services, its
 * battery exemption); afterwards whatever of it went off is put back — after an update, a reinstall, or Android /
 * a cleaner taking it away. Each thing put back (or that could not be) → the log.
 */
final class Apps {
    private Apps() {}

    static final String LIST = "protected";

    /** The photo of an app now: what it holds. Needs the guard's link (the shell reads and grants). */
    static JSONObject snapshot(Context c, String pkg) throws Exception {
        JSONObject s = new JSONObject();
        s.put("at", System.currentTimeMillis());
        // permissions (runtime and development) granted now
        String d = SelfAdb.run(c, "dumpsys package " + pkg + " 2>/dev/null");
        JSONArray perms = new JSONArray();
        for (String p : granted(d)) perms.put(p);
        s.put("perms", perms);
        // special accesses («appops»): those allowed now
        JSONArray ops = new JSONArray();
        for (String o : allowedOps(SelfAdb.run(c, "appops get " + pkg + " 2>/dev/null"))) ops.put(o);
        s.put("ops", ops);
        // its accessibility / notification services that are on
        s.put("a11y", new JSONArray(services(c, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, pkg)));
        s.put("notif", new JSONArray(services(c, "enabled_notification_listeners", pkg)));
        // battery: never put to sleep
        s.put("battery", SelfAdb.run(c, "cmd deviceidle whitelist 2>/dev/null").contains("," + pkg + ","));
        return s;
    }

    static void protect(Context c, String pkg) {
        try {
            if (!G.installed(c, pkg)) { G.log(c, "حماية " + pkg + ": البرنامج مش مثبّت"); return; }
            JSONObject s = snapshot(c, pkg);
            G.store(c).edit().putString("snap_" + pkg, s.toString()).apply();
            G.listAdd(c, LIST, pkg);
            G.log(c, "صرت أحمي " + label(c, pkg) + ": " + s.getJSONArray("perms").length() + " صلاحية، " + s.getJSONArray("ops").length() + " وصول خاص، "
                + s.getJSONArray("a11y").length() + " إمكانية وصول، " + s.getJSONArray("notif").length() + " إشعارات" + (s.getBoolean("battery") ? "، مستثنى من توفير البطارية" : ""));
        } catch (Throwable t) {
            G.log(c, "ما قدرت أصوّر صلاحيات " + pkg + " (" + SelfAdb.why(t) + ") — بجرّب لما يرجع الربط");
            G.listAdd(c, "pending_protect", pkg);
        }
    }

    static void unprotect(Context c, String pkg) {
        G.listRemove(c, LIST, pkg);
        G.listRemove(c, "pending_protect", pkg);
        G.store(c).edit().remove("snap_" + pkg).apply();
        G.log(c, "وقفت حماية " + pkg);
    }

    /**
     * Puts back what each protected app lost. Without the link only what the guard may write itself (its services)
     * is put back; the rest waits for the link (said once).
     */
    static void restoreAll(Context c, boolean linked) {
        for (String pkg : new ArrayList<>(G.list(c, "pending_protect"))) {
            if (!linked) break;
            G.listRemove(c, "pending_protect", pkg);
            protect(c, pkg);
        }
        for (String pkg : G.list(c, LIST)) {
            try { restore(c, pkg, linked); }
            catch (Throwable t) { G.log(c, "ما قدرت أرجّع صلاحيات " + label(c, pkg) + ": " + SelfAdb.why(t)); }
        }
    }

    private static void restore(Context c, String pkg, boolean linked) throws Exception {
        String raw = G.store(c).getString("snap_" + pkg, null);
        if (raw == null) return;
        if (!G.installed(c, pkg)) {
            if (!G.store(c).getBoolean("missing_" + pkg, false)) {
                G.store(c).edit().putBoolean("missing_" + pkg, true).apply();
                G.alert(c, 200 + Math.abs(pkg.hashCode() % 100), "📦 " + pkg + " انحذف", "لما ينثبت من جديد بيرجّعله الحارس كل صلاحياته لحاله.");
            }
            return;
        }
        if (G.store(c).getBoolean("missing_" + pkg, false)) {
            G.store(c).edit().remove("missing_" + pkg).apply();
            G.log(c, label(c, pkg) + " انثبت من جديد — برجّعله صلاحياته");
        }
        JSONObject s = new JSONObject(raw);
        List<String> done = new ArrayList<>(), failed = new ArrayList<>();
        // 1) services (the guard may write these itself)
        fixServices(c, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, s.optJSONArray("a11y"), "إمكانية الوصول", linked, done, failed);
        fixServices(c, "enabled_notification_listeners", s.optJSONArray("notif"), "الوصول للإشعارات", linked, done, failed);
        if (linked) {
            // 2) permissions
            String d = SelfAdb.run(c, "dumpsys package " + pkg + " 2>/dev/null");
            Set<String> now = granted(d);
            JSONArray perms = s.optJSONArray("perms");
            for (int i = 0; perms != null && i < perms.length(); i++) {
                String p = perms.getString(i);
                if (now.contains(p) || !d.contains(p + ":")) continue;
                String r = SelfAdb.run(c, "pm grant " + pkg + " " + p + " 2>&1").trim();
                if (r.isEmpty()) done.add(short_(p)); else if (!r.contains("not a changeable permission") && !r.contains("has not requested")) failed.add(short_(p) + " (" + r + ")");
            }
            // 3) special accesses
            Set<String> allowed = allowedOps(SelfAdb.run(c, "appops get " + pkg + " 2>/dev/null"));
            JSONArray ops = s.optJSONArray("ops");
            for (int i = 0; ops != null && i < ops.length(); i++) {
                String o = ops.getString(i);
                if (allowed.contains(o)) continue;
                String r = SelfAdb.run(c, "appops set " + pkg + " " + o + " allow 2>&1").trim();
                if (r.isEmpty()) done.add(o); else failed.add(o + " (" + r + ")");
            }
            // 4) battery
            if (s.optBoolean("battery") && !SelfAdb.run(c, "cmd deviceidle whitelist 2>/dev/null").contains("," + pkg + ",")) {
                String r = SelfAdb.run(c, "cmd deviceidle whitelist +" + pkg + " 2>&1").trim();
                if (r.startsWith("Added") || r.isEmpty()) done.add("الاستثناء من توفير البطارية"); else failed.add("البطارية (" + r + ")");
            }
        }
        if (!done.isEmpty()) G.log(c, "✅ رجّعت لـ" + label(c, pkg) + ": " + String.join("، ", done));
        if (!failed.isEmpty()) G.alert(c, 300 + Math.abs(pkg.hashCode() % 100), "⚠️ صلاحيات " + label(c, pkg), "ما قدرت أرجّع: " + String.join("، ", failed));
    }

    /** One of the app's services (accessibility / notifications) that went off: back on. */
    private static void fixServices(Context c, String key, JSONArray want, String what, boolean linked, List<String> done, List<String> failed) throws Exception {
        if (want == null || want.length() == 0) return;
        String cur = Settings.Secure.getString(c.getContentResolver(), key);
        LinkedHashSet<String> on = new LinkedHashSet<>();
        if (cur != null) for (String x : cur.split(":")) if (!x.isEmpty()) on.add(x);
        boolean changed = false;
        for (int i = 0; i < want.length(); i++) {
            String comp = want.getString(i);
            if (on.contains(comp)) continue;
            String pkg = comp.substring(0, comp.indexOf('/'));
            // Android 13+ «الإعدادات المقيدة»: a sideloaded app's services are refused until this is allowed.
            if (linked) { try { SelfAdb.run(c, "appops set " + pkg + " ACCESS_RESTRICTED_SETTINGS allow 2>&1"); } catch (Throwable ignored) {} }
            if (linked && key.equals("enabled_notification_listeners")) {
                String r = SelfAdb.run(c, "cmd notification allow_listener " + comp + " 2>&1").trim();
                if (r.isEmpty()) { done.add(what); continue; }
            }
            on.add(comp);
            changed = true;
        }
        if (!changed) return;
        if (!G.canWriteSecure(c)) { failed.add(what + " (الحارس ما معه إذن تعديل الإعدادات)"); return; }
        Settings.Secure.putString(c.getContentResolver(), key, String.join(":", on));
        if (key.equals(Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)) Settings.Secure.putInt(c.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 1);
        done.add(what);
    }

    static List<String> services(Context c, String key, String pkg) {
        List<String> out = new ArrayList<>();
        String cur = Settings.Secure.getString(c.getContentResolver(), key);
        if (cur == null) return out;
        for (String x : cur.split(":")) if (x.startsWith(pkg + "/")) out.add(x);
        return out;
    }

    private static final Pattern PERM = Pattern.compile("([a-zA-Z0-9_.]+\\.permission\\.[A-Z0-9_]+): granted=(true|false)");

    static Set<String> granted(String dumpsys) {
        Set<String> out = new LinkedHashSet<>();
        Matcher m = PERM.matcher(dumpsys);
        while (m.find()) if ("true".equals(m.group(2))) out.add(m.group(1)); else out.remove(m.group(1));
        return out;
    }

    private static final Pattern OP = Pattern.compile("(?m)^\\s*([A-Z_]+): allow");

    static Set<String> allowedOps(String appops) {
        Set<String> out = new LinkedHashSet<>();
        Matcher m = OP.matcher(appops);
        while (m.find()) out.add(m.group(1));
        return out;
    }

    static String label(Context c, String pkg) {
        try { return String.valueOf(c.getPackageManager().getApplicationLabel(c.getPackageManager().getApplicationInfo(pkg, 0))); }
        catch (Throwable t) { return pkg; }
    }

    private static String short_(String perm) { return perm.substring(perm.lastIndexOf('.') + 1); }
}
