package net.sahabpos.jawali.guard;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** The guard's page on the phone: its state and its log (the full page is in «شاشة جوالي» on the computer). */
public class MainActivity extends Activity {
    private TextView tv;
    private final Handler h = new Handler(Looper.getMainLooper());

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(32, 48, 32, 32);
        Button fix = new Button(this);
        fix.setText("افحص وصلّح هلا");
        fix.setOnClickListener(v -> GuardService.start(this, "من شاشة الحارس"));
        l.addView(fix);
        tv = new TextView(this);
        tv.setGravity(Gravity.END);
        tv.setTextIsSelectable(true);
        ScrollView sv = new ScrollView(this);
        sv.addView(tv);
        l.addView(sv);
        setContentView(l);
        GuardService.start(this, "انفتحت شاشة الحارس");
    }

    @Override protected void onResume() { super.onResume(); h.post(refresh); }
    @Override protected void onPause() { super.onPause(); h.removeCallbacks(refresh); }

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            StringBuilder s = new StringBuilder();
            try {
                JSONObject st = new JSONObject(G.store(MainActivity.this).getString("status", "{}"));
                s.append(line("خيارات المطور", st.optBoolean("devOptions")));
                s.append(line("تصحيح USB", st.optBoolean("usbDebug")));
                s.append(line("التصحيح اللاسلكي", st.optBoolean("wifiDebug")));
                s.append(line("بدون انتهاء مهلة التراخيص", st.optBoolean("noTimeout")));
                s.append(line("إذن تعديل الإعدادات", st.optBoolean("writeSecure")));
                s.append(line("الربط مع الجوال", st.optBoolean("linked")));
                s.append(line("إمكانية الوصول للحارس", st.optBoolean("a11y")));
                s.append("الحظر التلقائي: ").append(st.optString("autoBlocker")).append('\n');
                s.append("شغل على الشاشة: ").append(Jobs.labels(MainActivity.this).isEmpty() ? "ما في" : Jobs.labels(MainActivity.this)).append("\n\n");
            } catch (Throwable ignored) {}
            s.append(G.logText(MainActivity.this));
            tv.setText(s);
            h.postDelayed(this, 3000);
        }
    };

    private static String line(String what, boolean ok) { return (ok ? "✅ " : "❌ ") + what + "\n"; }
}
