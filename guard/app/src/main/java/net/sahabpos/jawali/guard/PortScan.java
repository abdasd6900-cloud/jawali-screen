package net.sahabpos.jawali.guard;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Owner 20/12 (Redmi Note 8: «Timed out while trying to find a valid host address and port» — the phone's
 * wireless-debugging port is not announced on the network (mDNS), so the link never found it although it was open):
 * the port is found from inside the phone itself — the open TCP ports of 127.0.0.1 in Android's range for such
 * servers (32768–60999). A closed port on the phone itself answers at once, so the whole range takes a few seconds.
 */
final class PortScan {
    private PortScan() {}

    static final int FROM = 32768, TO = 60999;

    /** The open ports of 127.0.0.1 between from and to (sorted), at most max of them. */
    static List<Integer> open(int from, int to, int max) {
        final List<Integer> out = Collections.synchronizedList(new ArrayList<>());
        final AtomicInteger next = new AtomicInteger(from);
        ExecutorService ex = Executors.newFixedThreadPool(24);
        try {
            List<Future<?>> fs = new ArrayList<>();
            for (int t = 0; t < 24; t++) fs.add(ex.submit(() -> {
                int p;
                while ((p = next.getAndIncrement()) <= to && out.size() < max) {
                    try (Socket s = new Socket()) {
                        s.connect(new InetSocketAddress("127.0.0.1", p), 150);
                        out.add(p);
                    } catch (Throwable ignored) { /* closed */ }
                }
            }));
            for (Future<?> f : fs) try { f.get(60, TimeUnit.SECONDS); } catch (Throwable ignored) {}
        } finally { ex.shutdownNow(); }
        List<Integer> r = new ArrayList<>(out);
        Collections.sort(r);
        return r;
    }

    interface Try { boolean at(int port) throws Exception; }

    /** Tries a connection on each port (each at most ms milliseconds); the first that works, or -1. */
    static int first(List<Integer> ports, Try t, long ms) { return first(ports, t, ms, null); }

    /** Like first(), and each port's refusal written to errs as «port: reason» (21/12: «وولا وحدة قبلت» said no why). */
    static int first(List<Integer> ports, Try t, long ms, List<String> errs) {
        for (int p : ports) {
            final int port = p;
            ExecutorService one = Executors.newSingleThreadExecutor();
            try {
                Future<Boolean> f = one.submit(() -> t.at(port));
                if (Boolean.TRUE.equals(f.get(ms, TimeUnit.MILLISECONDS))) return port;
                if (errs != null) errs.add(port + ": ما قبل");
            } catch (java.util.concurrent.TimeoutException te) {
                if (errs != null) errs.add(port + ": ما جاوب خلال " + (ms / 1000) + "ث");
            } catch (Throwable e) {
                Throwable c = e instanceof java.util.concurrent.ExecutionException && e.getCause() != null ? e.getCause() : e;
                String m = c.getClass().getSimpleName() + (c.getMessage() != null ? " " + c.getMessage() : "");
                if (errs != null) errs.add(port + ": " + (m.length() > 160 ? m.substring(0, 160) : m));
            }
            finally { one.shutdownNow(); }
        }
        return -1;
    }

    /** A refusal that means «this phone does not know our key» (the pairing was deleted / never made). */
    static boolean notPaired(List<String> errs) {
        for (String e : errs) if (e.contains("CERTIFICATE_UNKNOWN") || e.contains("certificate_unknown") || e.contains("CERTIFICATE_REQUIRED")) return true;
        return false;
    }
}
