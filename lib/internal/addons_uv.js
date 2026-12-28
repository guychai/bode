'use strict';
// Functions of libuv that addons call less often than those of internal/addons: about the system, addresses, signals,
// and turns of the event loop. Numbers are as C has them, texts go to and from memory of the addon.
const loop = require('internal/loop');
const os = require('os');

const ENOBUFS = -105, EINVAL = -22, ENOENT = -2, EBUSY = -16;

const byte = (at, value) => sys.addonMemory(at, 1, value);
const word = (at, value) => sys.addonMemory(at, 4, value);
const long = (at, value) => sys.addonMemory(at, 8, value);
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
/** uv_ip4_name() and the like cut nothing: what does not fit is an error. */
function name(text, at, size) { if (text.length >= size) return -28; cut(text, at, size); return 0; }

module.exports = ({ init, setActive, callBare, handles, runAtEnd }) => {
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
    loop_size: () => 848,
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
    gettimeofday(at) { const ms = Date.now(); long(at, Math.floor(ms / 1000)); word(at + 8, ms % 1000 * 1000); return 0; },
    /** (loop, request, buffer, length, flags, callback): without a callback the bytes are there at once. */
    random(l, request, at, length, flags, callback) {
      const { randomFillSync } = require('crypto');
      const fill = () => write(at, randomFillSync(new Uint8Array(length)));
      if (callback === 0) { fill(); return 0; }
      loop.addActive(1);
      setImmediate(() => { loop.addActive(-1); fill(); callBare(callback, request, 0, at); });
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
  };
};
