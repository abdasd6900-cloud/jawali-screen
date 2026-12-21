package net.sahabpos.jawali.guard;

import android.content.Context;
import android.os.Build;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.math.BigInteger;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Date;

import io.github.muntashirakon.adb.AbsAdbConnectionManager;
import io.github.muntashirakon.adb.AdbStream;

/**
 * The guard's own link to the phone's wireless debugging (as Sahab's «الاتصال المتقدم», its own key): paired once
 * (the guard reads the code from the pairing window itself), then it runs the shell's commands (pm grant, appops,
 * deviceidle…). The key lives in device-protected storage: the link works before the first unlock after a restart.
 */
final class SelfAdb extends AbsAdbConnectionManager {
    private static SelfAdb instance;
    private final PrivateKey key;
    private final Certificate cert;

    private SelfAdb(Context c) throws Exception {
        setApi(Build.VERSION.SDK_INT);
        File dir = G.dps(c).getFilesDir();
        File kf = new File(dir, "adb.key"), cf = new File(dir, "adb.crt");
        if (kf.exists() && cf.exists()) {
            key = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(read(kf)));
            cert = CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(read(cf)));
        } else {
            KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
            g.initialize(2048);
            KeyPair kp = g.generateKeyPair();
            Certificate made = CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(selfSigned(kp, "JawaliGuard")));
            write(kf, kp.getPrivate().getEncoded());
            write(cf, made.getEncoded());
            key = kp.getPrivate();
            cert = made;
        }
    }

    static synchronized SelfAdb get(Context c) throws Exception {
        if (instance == null) instance = new SelfAdb(c.getApplicationContext());
        return instance;
    }

    @Override protected PrivateKey getPrivateKey() { return key; }
    @Override protected Certificate getCertificate() { return cert; }
    @Override protected String getDeviceName() { return "JawaliGuard"; }

    static boolean paired(Context c) { return G.store(c).getBoolean("paired", false); }

    static boolean connected(Context c) {
        try { return instance != null && instance.isConnected(); } catch (Throwable t) { return false; }
    }

    /** Connected now, or connects (wireless debugging must be on, on Wi-Fi). */
    static boolean connect(Context c) {
        try {
            SelfAdb l = get(c);
            if (l.isConnected()) return true;
            // 1) the port that worked last time, or the one read from the wireless-debugging page
            for (String k : new String[] { "tls_port", "tls_port_seen" }) {
                int last = G.store(c).getInt(k, 0);
                if (last > 0 && PortScan.first(java.util.Collections.singletonList(last), p -> l.connect("127.0.0.1", p), 8000) > 0) {
                    found(c, last, k.equals("tls_port") ? "المنفذ المحفوظ" : "المنفذ اللي قريته من صفحة التصحيح اللاسلكي");
                    return true;
                }
            }
            // 2) Android's announcement (mDNS)
            String mdnsErr = "";
            try { if (l.autoConnect(c.getApplicationContext(), 6000)) { G.store(c).edit().remove("adb_err").apply(); return true; } }
            catch (Throwable t) { mdnsErr = why(t); if (l.isConnected()) return true; }
            // 3) Owner 20/12 (Xiaomi: «Timed out while trying to find a valid host address and port» — never announced):
            //    the phone's own open ports, tried one by one.
            long scanAgo = System.currentTimeMillis() - G.store(c).getLong("scan_at", 0);
                java.util.List<Integer> open = scanAgo < 180_000L ? null : PortScan.open(PortScan.FROM, PortScan.TO, 12);
                if (open != null) G.store(c).edit().putLong("scan_at", System.currentTimeMillis()).apply();
                else open = new java.util.ArrayList<>();
            java.util.List<String> errs = new java.util.ArrayList<>();
            int p = PortScan.first(open, q -> l.connect("127.0.0.1", q), 8000, errs);
            if (p > 0) { found(c, p, "فحص المنافذ"); return true; }
            String err = "الإعلان (mDNS): " + (mdnsErr.isEmpty() ? "ما جاوب خلال 6 ثواني" : mdnsErr) + " — فحص المنافذ: " + (scanAgo < 180_000L ? "انعمل قبل أقل من 3 دقايق، بستنى" : open.isEmpty() ? "ولا منفذ مفتوح" : "مفتوحة " + open + " وولا وحدة قبلت: " + errs) + (PortScan.notPaired(errs) ? " — الجوال رفض مفتاح الحارس: لازم إقران جديد" : "");
            G.store(c).edit().putString("adb_err", err).apply();
            return false;
        } catch (Throwable t) {
            G.store(c).edit().putString("adb_err", why(t)).apply();
            return false;
        }
    }

    private static void found(Context c, int port, String how) {
        boolean again = G.store(c).getInt("tls_port", 0) == port;
        G.store(c).edit().putInt("tls_port", port).remove("adb_err").apply();
        if (!again || !how.equals("المنفذ المحفوظ")) G.log(c, "✅ الربط اتصل على المنفذ " + port + " (" + how + ")");
    }

    /** Pairs with the code and port of Android's «Pair device with pairing code» window. */
    static boolean pair(Context c, int port, String code) {
        try {
            boolean ok = get(c).pair("127.0.0.1", port, code.trim());
            if (ok) G.store(c).edit().putBoolean("paired", true).apply();
            return ok;
        } catch (Throwable t) {
            G.log(c, "الإقران فشل: " + why(t));
            return false;
        }
    }

    /** A shell command's whole output (throws when the link is down). */
    static String run(Context c, String cmd) throws Exception {
        SelfAdb l = get(c);
        if (!l.isConnected() && !connect(c)) throw new IllegalStateException("الربط مع الجوال (التصحيح اللاسلكي) مش متصل");
        byte[] b = drain(l.openStream("shell:" + cmd), 20000);
        return new String(b, "UTF-8");
    }

    /** 21/12: ADB on port 5555 as well, so «شاشة جوالي» on the computer reaches the phone over Wi-Fi without the
     *  cable. The phone's adb restarts once: every link drops for a few seconds and comes back. */
    static String openPcPort(Context c) throws Exception {
        SelfAdb l = get(c);
        if (!l.isConnected() && !connect(c)) throw new IllegalStateException("الربط مع الجوال (التصحيح اللاسلكي) مش متصل");
        byte[] b = drain(l.openStream("tcpip:5555"), 5000);
        return new String(b, "UTF-8").trim();
    }

    static String why(Throwable t) {
        Throwable r = t;
        while (r.getCause() != null && r.getCause() != r) r = r.getCause();
        return r.getClass().getSimpleName() + (r.getMessage() != null ? ": " + r.getMessage() : "");
    }

    /** The stream ends with «Stream closed» when the command ends: that is the end of the output. A watchdog stops it. */
    private static byte[] drain(final AdbStream s, long timeoutMs) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Thread wd = new Thread(() -> { try { Thread.sleep(timeoutMs); s.close(); } catch (Throwable ignored) {} });
        wd.setDaemon(true);
        wd.start();
        try {
            InputStream in = s.openInputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } catch (Throwable ignored) {
            // closed: the command ended
        } finally {
            wd.interrupt();
            try { s.close(); } catch (Throwable ignored) {}
        }
        return out.toByteArray();
    }

    // ---------------- a self-signed certificate, built by hand ----------------

    private static byte[] tlv(int tag, byte[] v) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write(tag);
        int n = v.length;
        if (n < 128) o.write(n);
        else if (n < 256) { o.write(0x81); o.write(n); }
        else if (n < 65536) { o.write(0x82); o.write(n >> 8); o.write(n & 0xff); }
        else { o.write(0x83); o.write(n >> 16); o.write((n >> 8) & 0xff); o.write(n & 0xff); }
        o.write(v, 0, v.length);
        return o.toByteArray();
    }
    private static byte[] cat(byte[]... parts) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (byte[] p : parts) o.write(p, 0, p.length);
        return o.toByteArray();
    }
    private static byte[] seq(byte[]... parts) { return tlv(0x30, cat(parts)); }
    private static byte[] utc(long ms) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyMMddHHmmss'Z'", java.util.Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return tlv(0x17, f.format(new Date(ms)).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
    }
    static byte[] selfSigned(KeyPair kp, String cn) throws Exception {
        byte[] sha256Rsa = seq(new byte[]{0x06, 0x09, 0x2A, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xF7, 0x0D, 0x01, 0x01, 0x0B}, new byte[]{0x05, 0x00});
        byte[] name = seq(tlv(0x31, seq(new byte[]{0x06, 0x03, 0x55, 0x04, 0x03}, tlv(0x0C, cn.getBytes(java.nio.charset.StandardCharsets.UTF_8)))));
        long now = System.currentTimeMillis();
        byte[] tbs = seq(
            tlv(0xA0, tlv(0x02, new byte[]{0x02})),
            tlv(0x02, BigInteger.valueOf(now).toByteArray()),
            sha256Rsa, name,
            seq(utc(now - 86400000L), utc(now + 3650L * 86400000L)),
            name, kp.getPublic().getEncoded());
        java.security.Signature sg = java.security.Signature.getInstance("SHA256withRSA");
        sg.initSign(kp.getPrivate());
        sg.update(tbs);
        return seq(tbs, sha256Rsa, tlv(0x03, cat(new byte[]{0x00}, sg.sign())));
    }

    private static byte[] read(File f) throws java.io.IOException {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[4096]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        }
    }
    private static void write(File f, byte[] data) throws java.io.IOException {
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(data); }
    }
}
