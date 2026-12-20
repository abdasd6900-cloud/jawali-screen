package net.sahabpos.jawali.guard;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The guard's hands on the screen — only in the phone's Settings and system dialogs (never another app):
 *  · «السماح بتصحيح USB؟»: a computer the owner allowed once (its key's fingerprint learned when he tapped «سماح»)
 *    is allowed again by itself (with «السماح دائماً»); an unknown computer is never allowed — only told.
 *  · «السماح بالتصحيح اللاسلكي على هذه الشبكة؟»: the same, by the network's name.
 *  · its jobs (Jobs): pairing its link again (it reads the pairing code and port from Android's window — the code is
 *    never written anywhere), and turning Samsung's Auto Blocker off (permanently), only while the phone is unlocked.
 * If Samsung asks for the PIN, it stops and tells the owner (the PIN is never typed here).
 */
public class GuardA11y extends AccessibilityService {
    private static GuardA11y self;
    private final Handler h = new Handler(Looper.getMainLooper());
    private String job;          // the job running now
    private int step;
    private long stepAt, jobAt;
    private String pendingFp, pendingSsid;
    /** The pairing itself is running (off the screen thread). */
    private boolean waiting;

    private static final Pattern FP = Pattern.compile("((?:[0-9A-Fa-f]{2}:){15}[0-9A-Fa-f]{2})");
    private static final Pattern CODE = Pattern.compile("^\\s*(\\d{6})\\s*$");
    private static final Pattern IP_PORT = Pattern.compile("(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{2,5})");

    static void kick(Context c) {
        GuardA11y s = self;
        if (s != null) s.h.post(s::maybeStart);
    }

    @Override protected void onServiceConnected() {
        self = this;
        G.log(this, "إمكانية الوصول للحارس شغّالة");
        h.postDelayed(this::maybeStart, 3000);
    }

    @Override public boolean onUnbind(Intent intent) {
        self = null;
        G.log(this, "إمكانية الوصول للحارس انطفت — سحاب / شاشة جوالي بيرجّعوها");
        return super.onUnbind(intent);
    }

    @Override public void onInterrupt() {}

    private static boolean ours(CharSequence pkg) {
        if (pkg == null) return false;
        String p = pkg.toString();
        return p.equals("com.android.settings") || p.equals("com.android.systemui") || p.startsWith("com.samsung.android.")
            || p.equals("com.google.android.permissioncontroller") || p.equals("com.android.permissioncontroller");
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e == null || !ours(e.getPackageName())) return;
        try {
            if (e.getEventType() == AccessibilityEvent.TYPE_VIEW_CLICKED) { learnFromClick(e); return; }
            for (AccessibilityNodeInfo root : roots()) {
                if (root == null) continue;
                String all = text(root);
                if (handleUsbDialog(root, all)) return;
                if (handleNetworkDialog(root, all)) return;
            }
        } catch (Throwable t) { G.log(this, "الحارس على الشاشة: " + SelfAdb.why(t)); }
    }

    // ---------------- «السماح بتصحيح USB؟» ----------------

    private boolean handleUsbDialog(AccessibilityNodeInfo root, String all) {
        Matcher m = FP.matcher(all);
        if (!m.find() || !(all.contains("USB") || all.toLowerCase().contains("debugging") || all.contains("تصحيح"))) return false;
        String fp = m.group(1).toUpperCase();
        if (G.list(this, "trusted_fp").contains(fp)) {
            AccessibilityNodeInfo always = find(root, "السماح دائماً", "السماح دائمًا", "دائماً", "Always allow");
            if (always != null && always.isCheckable() && !always.isChecked()) click(always);
            AccessibilityNodeInfo allow = button(root, "سماح", "السماح", "Allow", "OK", "موافق");
            if (allow != null && click(allow)) { G.log(this, "✅ سمحت لحاسوب معروف بتصحيح USB (" + fp.substring(0, 11) + "…)"); return true; }
            G.log(this, "نافذة السماح بتصحيح USB لحاسوب معروف — ما لقيت زر السماح");
        } else if (!fp.equals(pendingFp)) {
            pendingFp = fp;
            G.log(this, "حاسوب جديد بيطلب تصحيح USB (" + fp.substring(0, 11) + "…) — ما بسمحله لحالي؛ إذا سمحتله انت بحفظه كحاسوب معروف");
        }
        return true;
    }

    // ---------------- «السماح بالتصحيح اللاسلكي على هذه الشبكة؟» ----------------

    private boolean handleNetworkDialog(AccessibilityNodeInfo root, String all) {
        String low = all.toLowerCase();
        boolean isIt = (low.contains("wireless debugging") && low.contains("network")) || (all.contains("التصحيح اللاسلكي") && all.contains("الشبكة"));
        if (!isIt || button(root, "سماح", "السماح", "Allow") == null) return false;
        String ssid = G.ssid(this);
        if (!ssid.isEmpty() && G.list(this, "trusted_ssid").contains(ssid)) {
            AccessibilityNodeInfo always = find(root, "السماح دائماً على هذه الشبكة", "السماح دائمًا على هذه الشبكة", "Always allow on this network");
            if (always != null && always.isCheckable() && !always.isChecked()) click(always);
            if (click(button(root, "سماح", "السماح", "Allow"))) { G.log(this, "✅ سمحت بالتصحيح اللاسلكي على شبكة البيت (" + ssid + ")"); return true; }
        } else if (!ssid.equals(pendingSsid)) {
            pendingSsid = ssid;
            G.log(this, "التصحيح اللاسلكي بيطلب السماح على شبكة " + (ssid.isEmpty() ? "ما عرفت اسمها" : ssid) + " — مش شبكة معروفة، ما بسمح لحالي");
        }
        return true;
    }

    /** The owner tapped «سماح» himself: that computer / network is known from now on. */
    private void learnFromClick(AccessibilityEvent e) {
        String t = String.valueOf(e.getText()).replace("[", "").replace("]", "").trim();
        if (!(t.equals("سماح") || t.equals("السماح") || t.equalsIgnoreCase("Allow"))) return;
        if (pendingFp != null) {
            G.listAdd(this, "trusted_fp", pendingFp);
            G.log(this, "حفظت الحاسوب اللي سمحتله كحاسوب معروف (" + pendingFp.substring(0, 11) + "…)");
            pendingFp = null;
        }
        if (pendingSsid != null && !pendingSsid.isEmpty()) {
            G.listAdd(this, "trusted_ssid", pendingSsid);
            G.log(this, "حفظت شبكة " + pendingSsid + " كشبكة معروفة للتصحيح اللاسلكي");
            pendingSsid = null;
        }
    }

    // ---------------- jobs ----------------

    private void maybeStart() {
        if (job != null) return;
        List<String> jobs = Jobs.pending(this);
        if (jobs.isEmpty()) return;
        PowerManager pm = getSystemService(PowerManager.class);
        if ((pm != null && !pm.isInteractive()) || G.locked(this) || !G.userUnlocked(this)) return;
        for (String j : jobs) {
            long next = G.store(this).getLong("job_next_" + j, 0);
            if (System.currentTimeMillis() < next) continue;
            job = j;
            step = 0;
            jobAt = stepAt = System.currentTimeMillis();
            G.log(this, "بلّشت: " + Jobs.label(j));
            h.post(this::run);
            return;
        }
    }

    private void run() {
        if (job == null) return;
        if (waiting) {
            if (System.currentTimeMillis() - stepAt > 45_000) { waiting = false; fail("الإقران علّق أكتر من 45 ثانية"); return; }
            h.postDelayed(this::run, 800);
            return;
        }
        try {
            if (G.locked(this)) { fail("انقفل الجوال بالنص"); return; }
            if (pinAsked()) { fail("سامسونج طلب رمز القفل — ما بكتبه أبداً، اعملها انت مرة"); alertPin(); return; }
            if (System.currentTimeMillis() - stepAt > 25_000) { fail("علّقت بالخطوة " + step + " — اللي على الشاشة: " + seen()); return; }
            boolean next = Jobs.PAIR.equals(job) ? pairStep() : autoBlockerStep();
            if (job == null) return;
            if (next) { step++; stepAt = System.currentTimeMillis(); }
        } catch (Throwable t) { fail("خطأ: " + SelfAdb.why(t)); return; }
        h.postDelayed(this::run, 800);
    }

    private void finish(String note) {
        G.log(this, "✅ " + Jobs.label(job) + ": " + note);
        Jobs.done(this, job);
        G.store(this).edit().putInt("job_tries_" + job, 0).apply();
        job = null;
        home();
        h.postDelayed(this::maybeStart, 2000);
    }

    private void fail(String why) {
        String j = job;
        job = null;
        int tries = G.store(this).getInt("job_tries_" + j, 0) + 1;
        long wait = tries >= 3 ? 3600_000L : 120_000L;
        G.store(this).edit().putInt("job_tries_" + j, tries).putLong("job_next_" + j, System.currentTimeMillis() + wait).apply();
        G.log(this, "❌ " + Jobs.label(j) + " ما زبط (المحاولة " + tries + "): " + why + " — بعيدها بعد " + (wait / 60000) + " دقيقة");
        if (tries == 3) G.alert(this, 120, "⚠️ الحارس ما قدر: " + Jobs.label(j), why + " — بيضل يحاول كل ساعة. التفاصيل بشاشة جوالي ← الحارس.");
        home();
    }

    /** Pairing the guard's link again: Developer options → Wireless debugging → Pair with code → read code + port. */
    private boolean pairStep() {
        AccessibilityNodeInfo r = settingsRoot();
        switch (step) {
            case 0:
                startActivity(new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                return true;
            case 1: {
                if (r == null) return false;
                // Owner 20/12 (Redmi Note 8): Xiaomi calls it «تصحيح أخطاء اللاسلكي» — any label with «تصحيح» + «لاسلكي»
                // (never «شهادة العرض اللاسلكي»), or «wireless debugging».
                AccessibilityNodeInfo n = findScrollingWords(r, new String[][] { { "تصحيح", "لاسلكي" }, { "wireless debugging" } }, null);
                return n != null && click(n);
            }
            case 2: {
                if (r == null) return false;
                // The page shows «عنوان IP والمنفذ 192.168.x.x:PORT» — the port the link connects to, kept for it.
                for (AccessibilityNodeInfo x : all(r)) {
                    CharSequence t = x.getText();
                    Matcher pm = t == null ? null : IP_PORT.matcher(t);
                    if (pm != null && pm.find()) {
                        int seenPort = Integer.parseInt(pm.group(2));
                        if (G.store(this).getInt("tls_port_seen", 0) != seenPort) { G.store(this).edit().putInt("tls_port_seen", seenPort).apply(); G.log(this, "قريت منفذ التصحيح اللاسلكي من الصفحة: " + seenPort); }
                        break;
                    }
                }
                // Xiaomi: «قم بإقران الجهاز بإستخدام الرمز» — «إقران» + «رمز», never the QR one.
                AccessibilityNodeInfo n = findScrollingWords(r, new String[][] { { "اقران", "رمز" }, { "pair", "code" } }, new String[] { "qr" });
                return n != null && click(n);
            }
            case 3: {
                // The code and the port from the same window (the pairing window) — the page behind it shows the
                // connect port (another number).
                String code = null, port = null;
                for (AccessibilityNodeInfo root : roots()) {
                    if (root == null) continue;
                    String c1 = null, p1 = null;
                    for (AccessibilityNodeInfo n : all(root)) {
                        CharSequence t = n.getText();
                        if (t == null) continue;
                        Matcher cm = CODE.matcher(t);
                        if (cm.find()) c1 = cm.group(1);
                        Matcher pm = IP_PORT.matcher(t);
                        if (pm.find()) p1 = pm.group(2);
                    }
                    if (c1 != null && p1 != null) { code = c1; port = p1; }
                }
                if (code == null || port == null) return false;
                final String fc = code; final int fp = Integer.parseInt(port);
                G.log(this, "قرأت رمز الإقران ومنفذه من الشاشة (الرمز ما بينكتب بأي مكان)");
                waiting = true;
                stepAt = System.currentTimeMillis();
                new Thread(() -> {
                    boolean ok = SelfAdb.pair(this, fp, fc) && SelfAdb.connect(this);
                    h.post(() -> {
                        waiting = false;
                        if (job == null) return;
                        if (ok) finish("الإقران زبط والربط رجع");
                        else fail("الإقران ما زبط (" + G.store(this).getString("adb_err", "") + ")");
                    });
                }, "guard-pair").start();
                return true;
            }
            default:
                return false;
        }
    }

    /** Auto Blocker off (permanently): Settings → Security and privacy → Auto Blocker → its switch → confirm. */
    private boolean autoBlockerStep() {
        AccessibilityNodeInfo r = settingsRoot();
        switch (step) {
            case 0:
                startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                return true;
            case 1: {
                if (r == null) return false;
                AccessibilityNodeInfo n = findScrolling(r, "الأمان والخصوصية", "الحماية والخصوصية", "Security and privacy");
                return n != null && click(n);
            }
            case 2: {
                if (r == null) return false;
                AccessibilityNodeInfo n = findScrolling(r, "الحظر التلقائي", "المانع التلقائي", "Auto Blocker");
                return n != null && click(n);
            }
            case 3: {
                if (r == null) return false;
                AccessibilityNodeInfo sw = firstSwitch(r);
                if (sw == null) return false;
                G.store(this).edit().putString("ab_ui", sw.isChecked() ? "on" : "off").putLong("ab_ui_at", System.currentTimeMillis()).apply();
                if (!sw.isChecked()) { finish("مطفي (شفته من شاشة الإعدادات)"); return false; }
                G.log(this, "الحظر التلقائي مشغّل — بطفيه");
                return click(sw);
            }
            case 4: {
                // a confirmation (One UI 8.5: off for 30 minutes / permanently) — permanently
                for (AccessibilityNodeInfo root : roots()) {
                    if (root == null) continue;
                    AccessibilityNodeInfo perm = find(root, "إيقاف دائم", "بشكل دائم", "دائماً", "Turn off permanently", "Permanently");
                    if (perm != null) { click(perm); return false; }
                    AccessibilityNodeInfo off = button(root, "إيقاف التشغيل", "إيقاف", "Turn off", "OK", "موافق");
                    if (off != null && click(off)) return true;
                }
                // no confirmation: check the switch
                AccessibilityNodeInfo sw = r == null ? null : firstSwitch(r);
                if (sw != null && !sw.isChecked()) return true;
                return false;
            }
            case 5: {
                AccessibilityNodeInfo sw = r == null ? null : firstSwitch(r);
                if (sw == null) return false;
                G.store(this).edit().putString("ab_ui", sw.isChecked() ? "on" : "off").putLong("ab_ui_at", System.currentTimeMillis()).apply();
                if (sw.isChecked()) { fail("كبست الزر بس ضل مشغّل"); return false; }
                G.alert(this, 110, "🛡️ الحظر التلقائي انطفى", "رجع اشتغل وطفّيته من شاشة الإعدادات (إطفاء دائم).");
                finish("انطفى (من شاشة الإعدادات)");
                return false;
            }
            default:
                return false;
        }
    }

    private boolean pinAsked() {
        for (AccessibilityWindowInfo w : getWindows()) {
            AccessibilityNodeInfo r = w.getRoot();
            if (r == null || r.getPackageName() == null) continue;
            String p = r.getPackageName().toString();
            if (!p.equals("com.android.systemui") && !p.contains("biometric")) continue;
            String t = text(r);
            if (t.contains("أدخل رمز PIN") || t.contains("رمز PIN") || t.contains("Enter PIN") || t.contains("Confirm PIN") || t.contains("كلمة المرور") || t.contains("النمط")) return true;
        }
        return false;
    }

    private void alertPin() {
        G.alert(this, 121, "🔒 سامسونج طلب رمز القفل", "الحارس وقف (ما بيكتب الرمز أبداً). كمّل انت مرة من الإعدادات.");
    }

    private void home() { try { performGlobalAction(GLOBAL_ACTION_HOME); } catch (Throwable ignored) {} }

    // ---------------- reading the screen ----------------

    private List<AccessibilityNodeInfo> roots() {
        List<AccessibilityNodeInfo> out = new ArrayList<>();
        try {
            for (AccessibilityWindowInfo w : getWindows()) {
                AccessibilityNodeInfo r = w.getRoot();
                if (r != null && ours(r.getPackageName())) out.add(r);
            }
        } catch (Throwable ignored) {}
        if (out.isEmpty()) { AccessibilityNodeInfo r = getRootInActiveWindow(); if (r != null && ours(r.getPackageName())) out.add(r); }
        return out;
    }

    private AccessibilityNodeInfo settingsRoot() {
        for (AccessibilityNodeInfo r : roots()) if (r != null && r.getPackageName() != null && r.getPackageName().toString().equals("com.android.settings")) return r;
        AccessibilityNodeInfo a = getRootInActiveWindow();
        return a != null && ours(a.getPackageName()) ? a : null;
    }

    private static List<AccessibilityNodeInfo> all(AccessibilityNodeInfo root) {
        List<AccessibilityNodeInfo> out = new ArrayList<>();
        List<AccessibilityNodeInfo> q = new ArrayList<>();
        q.add(root);
        while (!q.isEmpty() && out.size() < 3000) {
            AccessibilityNodeInfo n = q.remove(0);
            if (n == null) continue;
            out.add(n);
            for (int i = 0; i < n.getChildCount(); i++) q.add(n.getChild(i));
        }
        return out;
    }

    private static String text(AccessibilityNodeInfo root) {
        StringBuilder b = new StringBuilder();
        for (AccessibilityNodeInfo n : all(root)) {
            if (n.getText() != null) b.append(n.getText()).append('\n');
            if (n.getContentDescription() != null) b.append(n.getContentDescription()).append('\n');
        }
        return b.toString();
    }

    private static String label(AccessibilityNodeInfo n) {
        CharSequence t = n.getText() != null ? n.getText() : n.getContentDescription();
        return t == null ? "" : t.toString().trim();
    }

    /** The first node whose text is (or starts with) one of the labels — exact first, then contains. */
    /** Arabic letters folded (أ إ آ → ا، ة → ه، ى → ي, no tashkeel) and lower case — for matching labels by words. */
    static String fold(String t) {
        if (t == null) return "";
        return t.replaceAll("[\\u064B-\\u0652\\u0640]", "").replaceAll("[أإآ]", "ا").replace('ة', 'ه').replace('ى', 'ي').toLowerCase(java.util.Locale.ROOT);
    }

    /** A label holding every word of one of the groups (folded), and none of the excluded words. */
    static boolean matchesWords(String label, String[][] groups, String[] not) {
        String l = fold(label);
        if (l.isEmpty()) return false;
        if (not != null) for (String x : not) if (l.contains(fold(x))) return false;
        for (String[] g : groups) {
            boolean all = true;
            for (String w : g) if (!l.contains(fold(w))) { all = false; break; }
            if (all) return true;
        }
        return false;
    }

    private AccessibilityNodeInfo findScrollingWords(AccessibilityNodeInfo root, String[][] groups, String[] not) {
        for (AccessibilityNodeInfo n : all(root)) if (matchesWords(label(n), groups, not)) return n;
        for (AccessibilityNodeInfo s : all(root)) if (s.isScrollable()) { s.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD); break; }
        return null;
    }

    /** What is on the screen now (labels, up to 40) — written to the log when a step got stuck, so the real names are known. */
    private String seen() {
        StringBuilder b = new StringBuilder();
        int k = 0;
        try {
            for (AccessibilityNodeInfo root : roots()) {
                if (root == null) continue;
                b.append('[').append(root.getPackageName()).append("] ");
                for (AccessibilityNodeInfo n : all(root)) {
                    String l = label(n);
                    if (l.isEmpty() || l.length() > 60) continue;
                    if (CODE.matcher(l).find()) l = "••••••";   // a pairing code never written
                    b.append(l).append(" / ");
                    if (++k >= 40) return b.toString();
                }
            }
        } catch (Throwable t) { b.append("(ما قدرت أقرا الشاشة: ").append(t.getClass().getSimpleName()).append(')'); }
        return k == 0 && b.length() == 0 ? "(ولا إشي)" : b.toString();
    }

    private static AccessibilityNodeInfo find(AccessibilityNodeInfo root, String... labels) {
        List<AccessibilityNodeInfo> nodes = all(root);
        for (String l : labels) for (AccessibilityNodeInfo n : nodes) if (label(n).equalsIgnoreCase(l)) return n;
        for (String l : labels) for (AccessibilityNodeInfo n : nodes) if (label(n).toLowerCase().contains(l.toLowerCase())) return n;
        return null;
    }

    private static AccessibilityNodeInfo button(AccessibilityNodeInfo root, String... labels) {
        List<AccessibilityNodeInfo> nodes = all(root);
        for (String l : labels) for (AccessibilityNodeInfo n : nodes) {
            String cls = String.valueOf(n.getClassName());
            if (label(n).equalsIgnoreCase(l) && (cls.contains("Button") || n.isClickable())) return n;
        }
        return null;
    }

    private AccessibilityNodeInfo findScrolling(AccessibilityNodeInfo root, String... labels) {
        AccessibilityNodeInfo n = find(root, labels);
        if (n != null) return n;
        for (AccessibilityNodeInfo s : all(root)) if (s.isScrollable()) { s.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD); break; }
        return null;
    }

    private static AccessibilityNodeInfo firstSwitch(AccessibilityNodeInfo root) {
        for (AccessibilityNodeInfo n : all(root)) {
            String cls = String.valueOf(n.getClassName());
            if (n.isCheckable() && (cls.contains("Switch") || cls.contains("CompoundButton"))) return n;
        }
        return null;
    }

    /** Taps a node (or its nearest tappable parent). */
    private static boolean click(AccessibilityNodeInfo n) {
        for (AccessibilityNodeInfo x = n; x != null; x = x.getParent()) {
            if (x.isClickable()) return x.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        }
        return false;
    }
}
