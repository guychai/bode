'use strict';
// Functions of libuv that addons call less often than those of internal/addons: about the system, addresses, signals,
// and turns of the event loop. Numbers are as C has them, texts go to and from memory of the addon.
const loop = require('internal/loop');
const os = require('os');

const ENOBUFS = -105, EINVAL = -22, EFAULT = -14, ENOENT = -2, EBUSY = -16;

// (with a value they write, without one they read)
const byte = (at, ...value) => sys.addonMemory(at, 1, ...value);
const word = (at, ...value) => sys.addonMemory(at, 4, ...value);
const long = (at, ...value) => sys.addonMemory(at, 8, ...value);
function double(at, value) { const [a, b] = new Uint32Array(new Float64Array([value]).buffer); word(at, a); word(at + 4, b); }
const signed = (n) => n % 0x100000000 | 0;

function write(at, bytes) { for (let i = 0; i < bytes.length; i++) byte(at + i, bytes[i]); }
function read(at) {
  const bytes = [];
  for (let c; (c = sys.addonMemory(at, 1)) !== 0; at++) bytes.push(c);
  return Buffer.from(bytes).toString();
}
/** Puts a text where there is room for `size` bytes; it is cut if need be. */
function cut(text, at, size) {
  if (size === 0) return at;
  const bytes = Buffer.from(text).subarray(0, size - 1);
  write(at, bytes);
  byte(at + bytes.length, 0);
  return at;
}
/** The usual (buffer, size): the size becomes the length, or what is needed if there is not enough room. */
function give(text, at, size) {
  if (at === 0 || size === 0) return EINVAL;
  const bytes = Buffer.from(text), room = long(size);
  if (room <= bytes.length) { long(size, bytes.length + 1); return ENOBUFS; }
  write(at, bytes);
  byte(at + bytes.length, 0);
  long(size, bytes.length);
  return 0;
}
/** Memory that the addon gives back in one piece: `size` bytes for structures, and then texts, with their addresses. */
function texts(size, all) {
  const bytes = all.map((t) => Buffer.from(t)), at = sys.addonAlloc(bytes.reduce((n, b) => n + b.length + 1, size + 1)), of = [];
  let next = at + size;
  for (const b of bytes) { of.push(next); write(next, b); next += b.length + 1; }
  return { at, of };
}
const free = (at) => { if (at !== 0) sys.addonAlloc(0, at); };
/** The user, two numbers, the shell and the home directory. The memory of the texts begins with the first. */
function passwd(at, uid) {
  const [name, , gid, home, shell] = sys.userEntry(uid);
  if (name === undefined) return ENOENT;
  const { of } = texts(0, [name, shell, home]);
  long(at, of[0]); long(at + 8, uid); long(at + 16, Number(gid)); long(at + 24, of[1]); long(at + 32, of[2]);
  return 0;
}
function usage(at, who) { const u = sys.rusage(who); for (let i = 0; i < 18; i++) long(at + 8 * i, u[i]); return 0; }
/** Runs what fails with an error of the system; gives its number. */
function tried(fn) { try { fn(); return 0; } catch (err) { return typeof err.errno === 'number' ? err.errno : EINVAL; } }

const errorText = (n, i) => require('util').getSystemErrorMap().get(signed(n))?.[i] ?? `Unknown system error ${signed(n)}`;

/** The 4 or 16 bytes of an address, undefined for what is none. */
function parseAddress(text, family) {
  if (require('net').isIP(text) !== family) return undefined;
  if (family === 4) return text.split('.').map(Number);
  const [head, tail] = text.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (all, a, b, c, d) => `${(a * 256 + +b).toString(16)}:${(c * 256 + +d).toString(16)}`).split('::').map((p) => (p === '' ? [] : p.split(':')));
  const words = tail === undefined ? head : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  return words.flatMap((w) => { const n = parseInt(w, 16); return [n >> 8, n & 255]; });
}
function addressText(at, family) {
  if (family === 4) return [0, 1, 2, 3].map((i) => byte(at + i)).join('.');
  const words = Array.from({ length: 8 }, (_, i) => (byte(at + 2 * i) * 256 + byte(at + 2 * i + 1)).toString(16));
  return new URL(`http://[${words.join(':')}]`).hostname.slice(1, -1);
}
const putPort = (at, port) => { byte(at, port >> 8 & 255); byte(at + 1, port & 255); };
const AF_INET = 2, AF_INET6 = 10;
function ip4(text, port, at) {
  const bytes = parseAddress(read(text), 4);
  if (bytes === undefined) return EINVAL;
  long(at, AF_INET); long(at + 8, 0);
  putPort(at + 2, port);
  write(at + 4, bytes);
  return 0;
}
function ip6(text, port, at) {
  const [name, zone] = read(text).split('%'), bytes = parseAddress(name, 6);
  if (bytes === undefined) return EINVAL;
  long(at, AF_INET6); long(at + 8, 0); long(at + 16, 0); word(at + 24, 0);
  putPort(at + 2, port);
  write(at + 8, bytes);
  if (zone !== undefined) word(at + 24, Object.values(os.networkInterfaces()[zone] ?? {}).find((a) => a.scopeid)?.scopeid ?? (Number(zone) || 0));
  return 0;
}
/** The address in the text at `text`, for calls of the system: whether it is one of IPv6, its bytes as numbers of 32 bits, and the zone's interface. */
function parse(text) {
  const room = sys.addonAlloc(28), v4 = ip4(text, 0, room) === 0;
  const found = v4 || ip6(text, 0, room) === 0 ? { v6: !v4, words: (v4 ? [4] : [8, 12, 16, 20]).map((i) => word(room + i)), scope: v4 ? 0 : word(room + 24) } : undefined;
  free(room);
  return found;
}
/** uv_ip4_name() and the like cut nothing: what does not fit is an error. */
function name(text, at, size) { if (text.length >= size) return -28; cut(text, at, size); return 0; }

const kUdp = ['recv_buffer_size', 'send_buffer_size', ...['init', 'init_ex', 'bind', 'connect', 'getsockname', 'getpeername', 'recv_start', 'recv_stop', 'send', 'try_send',
  'set_membership', 'set_source_membership', 'set_multicast_loop', 'set_multicast_ttl', 'set_multicast_interface', 'set_broadcast', 'set_ttl',
  'get_send_queue_size', 'get_send_queue_count', 'using_recvmmsg'].map((name) => `udp_${name}`)];

module.exports = ({ init, setActive, callBare, callLater, handles, runAtEnd }) => {
  let udp;
  const ofUdp = (name) => (...args) => (udp ??= require('internal/addons_udp')({ init, setActive, callBare, handles, parse }))[name](...args);
  const kSignal = 16;
  let stopped = false;
  function stopSignal(a) {
    const h = handles.get(a);
    if (h?.listener !== undefined) { process.removeListener(h.signal, h.listener); h.listener = undefined; }
    if (h !== undefined) setActive(h, false);
    return 0;
  }
  function startSignal(a, callback, number, once) {
    const h = handles.get(a);
    const signal = Object.entries(os.constants.signals).find(([, n]) => n === number)?.[0];
    if (signal === undefined) return EINVAL;
    stopSignal(a);
    word(a + 104, number);
    h.signal = signal;
    h.stop = stopSignal;
    h.listener = () => { if (once) stopSignal(a); callBare(callback, a, number); };
    const failed = tried(() => process.on(signal, h.listener));
    if (failed === 0) setActive(h, true); else h.listener = undefined;
    return failed;
  }
  return {
    __proto__: null,
    // UV_RUN_DEFAULT, UV_RUN_ONCE, UV_RUN_NOWAIT
    run(l, mode) {
      stopped = false;
      const left = runAtEnd(mode, () => stopped);
      if (left !== undefined) return left;
      if (mode === 2) loop.queueClose(() => {}); // with something to do it does not wait
      if (mode !== 0) loop.runLoopOnce(); else for (stopped = false; !stopped && loop.loopAlive();) loop.runLoopOnce();
      stopped = false;
      return Number(loop.loopAlive());
    },
    stop() { stopped = true; },
    walk(l, callback, arg) { for (const a of [...handles.keys()]) callBare(callback, a, arg); },
    loop_configure: () => 0,
    loop_size: () => (process.arch === 'arm64' ? 856 : 848), // (it has a mutex in it)
    loop_close: () => EBUSY,
    backend_timeout: () => 0,
    metrics_idle_time: () => loop.metrics.idle,

    strerror_r: (n, at, size) => cut(errorText(n, 1), at, size),
    err_name_r: (n, at, size) => cut(errorText(n, 0), at, size),
    translate_sys_error: (n) => (signed(n) <= 0 ? signed(n) : -signed(n)),

    cwd: (at, size) => { let dir; return tried(() => { dir = process.cwd(); }) || give(dir, at, size); },
    chdir: (at) => tried(() => { process.chdir(read(at)); }),
    exepath: (at, size) => {
      if (at === 0 || size === 0 || long(size) === 0) return EINVAL;
      const bytes = Buffer.from(process.execPath).subarray(0, long(size) - 1);
      write(at, bytes); byte(at + bytes.length, 0); long(size, bytes.length);
      return 0;
    },
    os_homedir: (at, size) => give(os.homedir(), at, size),
    os_tmpdir: (at, size) => give(os.tmpdir(), at, size),
    os_gethostname: (at, size) => give(os.hostname(), at, size),
    os_getenv(key, at, size) { const value = process.env[read(key)]; return value === undefined ? ENOENT : give(value, at, size); },
    os_setenv(key, value) { process.env[read(key)] = read(value); return 0; },
    os_unsetenv(key) { delete process.env[read(key)]; return 0; },
    os_getppid: () => process.ppid,
    os_getpriority(pid, at) { let n; return tried(() => { n = os.getPriority(signed(pid)); }) || (word(at, n >>> 0), 0); },
    os_setpriority: (pid, n) => tried(() => os.setPriority(signed(pid), signed(n))),
    /** Four texts of 256 bytes: sysname, release, version, machine. */
    os_uname(at) { [os.type(), os.release(), os.version(), os.machine()].forEach((text, i) => cut(text, at + 256 * i, 256)); return 0; },
    get_process_title(at, size) {
      if (at === 0 || size === 0) return EINVAL;
      if (size <= Buffer.byteLength(process.title)) return ENOBUFS;
      cut(process.title, at, size);
      return 0;
    },
    set_process_title(at) { process.title = read(at); return 0; },
    kill: (pid, signal) => tried(() => process.kill(signed(pid), signed(signal))),
    available_parallelism: () => os.availableParallelism(),
    get_total_memory: () => os.totalmem(),
    get_free_memory: () => os.freemem(),
    get_available_memory: () => process.availableMemory(),
    get_constrained_memory: () => process.constrainedMemory(),
    resident_set_memory(at) { long(at, process.memoryUsage.rss()); return 0; },
    uptime(at) { double(at, os.uptime()); return 0; },
    loadavg(at) { os.loadavg().forEach((n, i) => double(at + 8 * i, n)); },
    /** Times in seconds and microseconds, then 14 numbers. */
    getrusage: (at) => usage(at, 0), getrusage_thread: (at) => usage(at, 1),
    clock_gettime(clock, at) {
      if (at === 0) return EFAULT;
      const [s, ns] = clock === 0 ? process.hrtime() : clock === 1 ? [Math.floor(Date.now() / 1000), Date.now() % 1000 * 1e6] : [];
      if (s === undefined) return EINVAL;
      long(at, s); word(at + 8, ns);
      return 0;
    },
    /** For each processor: the model's name, MHz, and five times. */
    cpu_info(list, count) {
      const all = os.cpus(), t = texts(56 * all.length, all.map((c) => c.model));
      all.forEach(({ speed, times }, i) => {
        const at = t.at + 56 * i;
        long(at, t.of[i]); word(at + 8, speed);
        [times.user, times.nice, times.sys, times.idle, times.irq].forEach((n, k) => long(at + 16 + 8 * k, n));
      });
      long(list, t.at); word(count, all.length);
      return 0;
    },
    free_cpu_info: free,
    cpumask_size: () => 1024,
    /** For each address: the interface, the card's address, whether it is internal, the address and the mask. */
    interface_addresses(list, count) {
      const all = sys.netAddresses().map((l) => l.split(' ')), t = texts(80 * all.length, all.map((a) => a[0]));
      all.forEach(([name, internal, family, scope, address, netmask], i) => {
        const at = t.at + 80 * i, from = Number(family) === AF_INET ? 4 : 8, card = String(sys.readFileText(`/sys/class/net/${name}/address`)).trim().replaceAll(':', '');
        long(at, t.of[i]); write(at + 8, Buffer.from(card, 'hex').subarray(0, 6)); word(at + 16, Number(internal));
        for (const [to, hex] of [[at + 20, address], [at + 48, netmask]]) { byte(to, Number(family)); write(to + from, Buffer.from(hex, 'hex')); }
        word(at + 44, Number(scope));
      });
      long(list, all.length === 0 ? 0 : t.at); word(count, all.length);
      return 0;
    },
    free_interface_addresses: free,
    os_get_passwd: (at) => (at === 0 ? EINVAL : passwd(at, process.getuid())),
    os_get_passwd2: (at, uid) => (at === 0 ? EINVAL : passwd(at, uid)),
    os_free_passwd(at) { if (at !== 0) { free(long(at)); long(at, 0); } },
    os_get_group(at, gid) {
      if (at === 0) return EINVAL;
      const g = String(sys.readFileText('/etc/group')).split('\n').map((l) => l.split(':')).find((f) => f.length >= 4 && Number(f[2]) === gid);
      if (g === undefined) return ENOENT;
      const members = g[3].split(',').filter(Boolean), t = texts(8 * (members.length + 1), [...members, g[0]]);
      members.forEach((m, i) => long(t.at + 8 * i, t.of[i]));
      long(at, t.of[members.length]); long(at + 8, gid); long(at + 16, t.at);
      return 0;
    },
    os_free_group(at) { if (at !== 0) { free(long(at + 16)); long(at, 0); long(at + 16, 0); } },
    os_environ(list, count) {
      const all = Object.entries(process.env), t = texts(16 * all.length, all.flat());
      t.of.forEach((text, i) => long(t.at + 8 * i, text));
      long(list, t.at); word(count, all.length);
      return 0;
    },
    os_free_environ: free,
    /** UV_TTY, UV_FILE, UV_NAMED_PIPE, UV_TCP, UV_UDP or UV_UNKNOWN_HANDLE. */
    guess_handle: (fd) => ({ __proto__: null, TTY: 14, FILE: 17, PIPE: 7, TCP: 12, UDP: 15 })[require('internal/udp_handle').handleType(signed(fd))] ?? 0,
    metrics_info(l, at) { const { loopCount, events, eventsWaiting } = require('perf_hooks').performance.nodeTiming.uvMetricsInfo; [loopCount, events, eventsWaiting].forEach((n, i) => long(at + 8 * i, n)); return 0; },
    library_shutdown() {},
    gettimeofday(at) { const ms = Date.now(); long(at, Math.floor(ms / 1000)); word(at + 8, ms % 1000 * 1000); return 0; },
    /** (loop, request, buffer, length, flags, callback): without a callback the bytes are there at once. */
    random(l, request, at, length, flags, callback) {
      const { randomFillSync } = require('crypto');
      const fill = () => write(at, randomFillSync(new Uint8Array(length)));
      if (callback === 0) { fill(); return 0; }
      fill();
      callLater(request, callback, 0, at);
      return 0;
    },

    ip4_addr: ip4,
    ip6_addr: ip6,
    ip4_name: (from, at, size) => name(addressText(from + 4, 4), at, size),
    ip6_name: (from, at, size) => name(addressText(from + 8, 6), at, size),
    ip_name: (from, at, size) => (byte(from) === AF_INET ? name(addressText(from + 4, 4), at, size) : byte(from) === AF_INET6 ? name(addressText(from + 8, 6), at, size) : -97),
    inet_ntop: (family, from, at, size) => (family === AF_INET || family === AF_INET6 ? name(addressText(from, family === AF_INET ? 4 : 6), at, size) : -97),
    inet_pton(family, text, at) {
      if (family !== AF_INET && family !== AF_INET6) return -97;
      const bytes = parseAddress(read(text), family === AF_INET ? 4 : 6);
      if (bytes === undefined) return EINVAL;
      write(at, bytes);
      return 0;
    },

    signal_init: (l, a) => init(a, kSignal),
    signal_start: (a, callback, number) => startSignal(a, callback, number, false),
    signal_start_oneshot: (a, callback, number) => startSignal(a, callback, number, true),
    signal_stop: stopSignal,

    get_osfhandle: (fd) => fd, open_osfhandle: (fd) => fd,
    ...Object.fromEntries(kUdp.map((name) => [name, ofUdp(name)])),
  };
};
