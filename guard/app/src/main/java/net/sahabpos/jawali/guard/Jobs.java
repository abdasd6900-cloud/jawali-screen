package net.sahabpos.jawali.guard;

import android.content.Context;

import java.util.ArrayList;
import java.util.List;

/** What the guard must do on the screen (needs the phone unlocked): pair again, turn Auto Blocker off. */
final class Jobs {
    private Jobs() {}

    static final String PAIR = "pair";
    static final String AUTO_BLOCKER = "autoblocker";

    static void want(Context c, String job) {
        if (!G.list(c, "jobs").contains(job)) {
            G.listAdd(c, "jobs", job);
            G.store(c).edit().putLong("job_at_" + job, System.currentTimeMillis()).putInt("job_tries_" + job, 0).apply();
            G.log(c, "بدّي أعمل على الشاشة: " + label(job) + (G.locked(c) ? " — الجوال مقفول، طلبت من شاشة جوالي تفتحه" : ""));
        }
    }

    static void done(Context c, String job) {
        if (!G.list(c, "jobs").contains(job)) return;
        G.listRemove(c, "jobs", job);
        G.log(c, "✅ خلص: " + label(job));
    }

    static List<String> pending(Context c) { return G.list(c, "jobs"); }

    static String labels(Context c) {
        List<String> out = new ArrayList<>();
        for (String j : pending(c)) out.add(label(j));
        return String.join("، ", out);
    }

    static String label(String job) {
        return PAIR.equals(job) ? "إقران الربط مع الجوال" : AUTO_BLOCKER.equals(job) ? "إطفاء الحظر التلقائي" : job;
    }
}
