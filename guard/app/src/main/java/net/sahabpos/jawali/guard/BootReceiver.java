package net.sahabpos.jawali.guard;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** On a restart (even before the first unlock), after its own update, and when the owner unlocks: the guard runs. */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String a = i == null ? "" : String.valueOf(i.getAction());
        String why = a.endsWith("LOCKED_BOOT_COMPLETED") ? "الجوال قلع (قبل فتح القفل)"
            : a.endsWith("BOOT_COMPLETED") ? "الجوال قلع"
            : a.endsWith("MY_PACKAGE_REPLACED") ? "الحارس تحدّث"
            : a.endsWith("USER_PRESENT") ? "انفتح القفل" : a;
        if (!a.endsWith("USER_PRESENT")) G.log(c, why);
        GuardService.start(c, why);
        if (a.endsWith("USER_PRESENT")) GuardA11y.kick(c);
    }
}
