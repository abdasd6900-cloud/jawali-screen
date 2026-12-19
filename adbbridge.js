// (19/12) «المحاكي يعرض بنفس شاشة جوالي»: شاشة جوالي بتحكي مع الجوال ببروتوكول ADB نفسه (CNXN/OPEN/WRTE…).
// المحاكي موصول بأداة adb الرسمية على هالحاسوب (هي اللي بيثق فيها). هاد الجسر بيعمل «جوال» محلي على 127.0.0.1:
// الصفحة بتتصل فيه متل ما بتتصل بالجوال عبر الواي فاي، وكل قناة (shell / sync / localabstract…) بتنفتح عبر adb
// للمحاكي. محلي بس (127.0.0.1)، وكل خطوة مهمة بالسجل.
const net = require('net');

const A = { CNXN: 0x4e584e43, OPEN: 0x4e45504f, OKAY: 0x59414b4f, CLSE: 0x45534c43, WRTE: 0x45545257, AUTH: 0x48545541 };
const VERSION = 0x01000001, MAXDATA = 256 * 1024;

function packet(cmd, a0, a1, data) {
  const d = data ? Buffer.from(data) : Buffer.alloc(0);
  const h = Buffer.alloc(24);
  let sum = 0; for (const b of d) sum = (sum + b) >>> 0;
  h.writeUInt32LE(cmd, 0); h.writeUInt32LE(a0 >>> 0, 4); h.writeUInt32LE(a1 >>> 0, 8);
  h.writeUInt32LE(d.length, 12); h.writeUInt32LE(sum, 16); h.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([h, d]);
}

/** One service on the emulator through the adb server (smart socket): host:transport:<serial>, then the service. */
function openService(adbPort, serial, service) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: adbPort });
    let buf = Buffer.alloc(0), stage = 0, done = false;
    const fail = (why) => { if (done) return; done = true; try { s.destroy(); } catch (e) {} resolve({ ok: false, why }); };
    const req = (t) => { const b = Buffer.from(t); s.write(Buffer.concat([Buffer.from(b.length.toString(16).padStart(4, '0')), b])); };
    s.setNoDelay(true);
    s.on('connect', () => req('host:transport:' + serial));
    s.on('error', (e) => fail(e.message));
    s.on('close', () => fail('انسكّر'));
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      while (!done && buf.length >= 4) {
        const st = buf.slice(0, 4).toString();
        if (st === 'FAIL') {
          if (buf.length < 8) return;
          const n = parseInt(buf.slice(4, 8).toString(), 16) || 0;
          return fail(buf.slice(8, 8 + n).toString() || 'FAIL');
        }
        if (st !== 'OKAY') return fail('رد غريب من adb');
        buf = buf.slice(4);
        if (stage === 0) { stage = 1; req(service); continue; }
        done = true;
        s.removeListener('data', onData);
        s.removeAllListeners('close'); s.removeAllListeners('error');
        return resolve({ ok: true, sock: s, rest: buf });
      }
    };
    s.on('data', onData);
    setTimeout(() => fail('ما رد adb خلال 10 ثواني'), 10000);
  });
}

/**
 * Starts the bridge. `ensure()` makes sure the adb server runs and the emulator is up (true/false).
 * Returns { port } once listening.
 */
function start({ log, serial = 'emulator-5554', adbPort = 5037, ensure }) {
  return new Promise((resolve) => {
    const server = net.createServer((page) => {
      page.setNoDelay(true);
      let inBuf = Buffer.alloc(0);
      const streams = new Map();   // my id (the page's «remote») → { local, my, sock, queue:[], waiting }
      let nextMy = 1;
      const send = (cmd, a0, a1, d) => { try { page.write(packet(cmd, a0, a1, d)); } catch (e) {} };
      const pump = (st) => {
        if (st.waiting || !st.queue.length) return;
        const chunk = st.queue.shift();
        st.waiting = true;
        send(A.WRTE, st.my, st.local, chunk);
        if (!st.queue.length && st.paused) { st.paused = false; st.sock.resume(); }
      };
      const closeStream = (st, tellPage) => {
        if (st.closed) return; st.closed = true;
        try { st.sock.destroy(); } catch (e) {}
        streams.delete(st.my);
        if (tellPage) send(A.CLSE, st.my, st.local);
      };
      const handle = async (cmd, a0, a1, data) => {
        if (cmd === A.CNXN) {
          const ok = await ensure().catch(() => false);
          if (!ok) { log('جسر المحاكي: المحاكي مش شغّال — رفضت الاتصال'); try { page.destroy(); } catch (e) {} return; }
          send(A.CNXN, VERSION, MAXDATA, Buffer.from('device::ro.product.name=sahab;ro.product.model=محاكي سحاب;ro.product.device=emu;features=shell_v2,cmd,stat_v2,ls_v2,fixed_push_mkdir,apex,abb,fixed_push_symlink_timestamp,abb_exec,remount_shell,track_app,sendrecv_v2,sendrecv_v2_brotli,sendrecv_v2_lz4,sendrecv_v2_zstd,sendrecv_v2_dry_run_send,openscreen_mdns,delayed_ack\0'.replace(',delayed_ack', '')));
          log('جسر المحاكي: شاشة جوالي اتصلت بالمحاكي');
          return;
        }
        if (cmd === A.AUTH) return;   // محلي: ما في توقيع
        if (cmd === A.OPEN) {
          const service = data.toString().replace(/\0+$/, '');
          const r = await openService(adbPort, serial, service);
          if (!r.ok) { send(A.CLSE, 0, a0); if (!/^shell:.*(getprop|dumpsys)/.test(service)) log(`جسر المحاكي: «${service.slice(0, 60)}» ما انفتح — ${r.why}`); return; }
          const st = { local: a0, my: nextMy++, sock: r.sock, queue: [], waiting: false, paused: false, closed: false };
          streams.set(st.my, st);
          send(A.OKAY, st.my, st.local);
          const feed = (d) => {
            for (let i = 0; i < d.length; i += MAXDATA) st.queue.push(d.slice(i, i + MAXDATA));
            if (st.queue.length > 8 && !st.paused) { st.paused = true; st.sock.pause(); }
            pump(st);
          };
          if (r.rest && r.rest.length) feed(r.rest);
          r.sock.on('data', feed);
          r.sock.on('close', () => { const wait = () => { if (st.queue.length || st.waiting) return setTimeout(wait, 30); closeStream(st, true); }; wait(); });
          r.sock.on('error', () => {});
          return;
        }
        // the page's packets for a stream: arg0 = its id, arg1 = ours
        const st = streams.get(a1);
        if (!st) { if (cmd === A.WRTE) send(A.CLSE, 0, a0); return; }
        if (cmd === A.WRTE) { st.sock.write(data); send(A.OKAY, st.my, st.local); return; }
        if (cmd === A.OKAY) { st.waiting = false; pump(st); return; }
        if (cmd === A.CLSE) { closeStream(st, false); return; }
      };
      let chain = Promise.resolve();
      page.on('data', (d) => {
        inBuf = Buffer.concat([inBuf, d]);
        while (inBuf.length >= 24) {
          const len = inBuf.readUInt32LE(12);
          if (inBuf.length < 24 + len) break;
          const cmd = inBuf.readUInt32LE(0), a0 = inBuf.readUInt32LE(4), a1 = inBuf.readUInt32LE(8);
          const data = inBuf.slice(24, 24 + len);
          inBuf = inBuf.slice(24 + len);
          // OPEN waits for adb; the rest keeps the order of the page's packets
          chain = chain.then(() => handle(cmd, a0, a1, data)).catch((e) => log('جسر المحاكي: خطأ ' + (e && e.message || e)));
        }
      });
      const end = () => { for (const st of [...streams.values()]) closeStream(st, false); };
      page.on('close', () => { end(); log('جسر المحاكي: انقطع عرض المحاكي'); });
      page.on('error', () => {});
    });
    server.on('error', (e) => { log('جسر المحاكي ما اشتغل: ' + e.message); resolve({ port: 0 }); });
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port }));
  });
}

module.exports = { start, packet, openService };
