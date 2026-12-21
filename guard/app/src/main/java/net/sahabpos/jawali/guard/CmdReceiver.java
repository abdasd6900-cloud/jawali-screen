package net.sahabpos.jawali.guard;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Commands from «شاشة جوالي» on the computer and from Sahab's link — only the shell may send them (the receiver
 * needs WRITE_SECURE_SETTINGS):
 *   am broadcast -a net.sahabpos.jawali.guard.CMD -n net.sahabpos.jawali.guard/.CmdReceiver --es do fix
 *   … --es do protect --es pkg com.sahab.pos      (also: unprotect, pair, autoblocker, trust_ssid --es ssid X,
 *   trust_fp --es fp AA:BB:…, untrust)
 */
public class CmdReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String what = i.getStringExtra("do");
        String pkg = i.getStringExtra("pkg");
        if (what == null) what = "fix";
        G.log(c, "أمر من " + (i.getStringExtra("from") == null ? "الحاسوب" : i.getStringExtra("from")) + ": " + what + (pkg == null ? "" : " " + pkg));
        final String w = what;
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                switch (w) {
                    case "protect": if (pkg != null) for (String p : pkg.split(",")) Apps.protect(c, p.trim()); break;
                    case "unprotect": if (pkg != null) for (String p : pkg.split(",")) Apps.unprotect(c, p.trim()); break;
                    case "pair": Jobs.want(c, Jobs.PAIR); break;
                    case "autoblocker": if ("samsung".equalsIgnoreCase(android.os.Build.MANUFACTURER)) Jobs.want(c, Jobs.AUTO_BLOCKER); else G.log(c, "الحظر التلقائي بجوالات سامسونج بس — ما في إشي أطفيه هون"); break;
                    case "trust_ssid": {
                        String s = i.getStringExtra("ssid");
                        if (s == null || s.isEmpty()) s = G.ssid(c);
                        if (!s.isEmpty()) { G.listAdd(c, "trusted_ssid", s); G.log(c, "شبكة " + s + " صارت معروفة للتصحيح اللاسلكي"); }
                        else G.log(c, "ما عرفت اسم الشبكة (Android مخفيه) — بتنحفظ لما تسمح انت مرة");
                        break;
                    }
                    case "trust_fp": {
                        String fp = i.getStringExtra("fp");
                        if (fp != null && fp.matches("(?:[0-9A-Fa-f]{2}:){15}[0-9A-Fa-f]{2}")) { G.listAdd(c, "trusted_fp", fp.toUpperCase()); G.log(c, "حاسوب صار معروف (" + fp.substring(0, 11) + "…) — نافذة «السماح بتصحيح USB» إله بتنقبل لحالها"); }
                        else G.log(c, "بصمة حاسوب مش صالحة — ما حفظتها");
                        break;
                    }
                    case "untrust": G.store(c).edit().remove("trusted_fp").remove("trusted_ssid").apply(); G.log(c, "مسحت الحواسيب والشبكات المعروفة"); break;
                    default: break;
                }
            } catch (Throwable t) { G.log(c, "الأمر " + w + ": " + SelfAdb.why(t)); }
            GuardService.start(c, "أمر: " + w);
            pr.finish();
        }, "guard-cmd").start();
    }
}
