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
    static int first(List<Integer> ports, Try t, long ms) {
        for (int p : ports) {
            final int port = p;
            ExecutorService one = Executors.newSingleThreadExecutor();
            try {
                Future<Boolean> f = one.submit(() -> t.at(port));
                if (Boolean.TRUE.equals(f.get(ms, TimeUnit.MILLISECONDS))) return port;
            } catch (Throwable ignored) { /* not this one */ }
            finally { one.shutdownNow(); }
        }
        return -1;
    }
}
