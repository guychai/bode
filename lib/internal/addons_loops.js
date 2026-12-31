'use strict';
// libuv for addons: loops, those that an addon makes for itself among them, and processes. A loop of its own goes on only within uv_run(), on the thread that
// made it: see turn() in internal/addons.js. There work of the pool, files and UDP are told in the loop of the thread all the same.
const loop = require('internal/loop');

const EINVAL = -22, EBUSY = -16, ESRCH = -3, ENOTSUP = -95, kLoopSize = 848, kEvent = 800; // UV_EVENT in src/napi_threads.blood
const word = (at, ...value) => sys.addonMemory(at, 4, ...value);
const long = (at, ...value) => sys.addonMemory(at, 8, ...value);
const signed = (n) => n % 0x100000000 | 0;
function text(at) {
  const bytes = [];
  for (let c; (c = sys.addonMemory(at, 1)) !== 0; at++) bytes.push(c);
  return Buffer.from(bytes).toString();
}
/** Texts whose addresses are in a row, up to NULL. */
function texts(at) {
  const all = [];
  if (at !== 0) for (let p; (p = long(at)) !== 0; at += 8) all.push(text(p));
  return all;
}

module.exports = ({ init, setActive, callBare, handles, loops, isAlive, turn, turnTimers, runAtEnd, kProcess }) => {
  let stopped = false; // of the loop of the thread

  // ---- processes

  function over(a, h) {
    const r = sys.waitpid(h.pid, true);
    if (r === undefined) return;
    leave(h);
    setActive(h, false);
    if (h.callback !== 0) callBare(h.callback, a, ...(typeof r === 'number' ? [r, 0] : r));
  }
  /** Looks no longer when the process ends. */
  function leave(h) {
    if (h.fd < 0) return;
    if (h.own === undefined) loop.unwatchFd(h.fd);
    sys.close(h.fd);
    h.fd = -1;
    h.events = 0;
  }
  /**
   * uv_process_options_t: the function for its end, file, arguments, environment, folder; flags and the number of descriptors; those; user and group.
   * Of a uv_stdio_container_t the flags say what it is: UV_IGNORE 0, UV_INHERIT_FD 2; pipes and streams need uv_stream_t, which there is not.
   */
  function spawn(l, a, options) {
    init(l, a, kProcess, { fd: -1, pid: 0, events: 0 });
    word(a + 104, 0);
    const h = handles.get(a), file = long(options + 8), flags = word(options + 40), count = signed(word(options + 44)), list = long(options + 48);
    if (file === 0 || flags & ~0xff) return EINVAL;
    const fds = [];
    for (let i = 0; i < Math.max(count, 3); i++) {
      const at = list + 16 * i, kind = i < count ? word(at) : 0;
      if (kind !== 0 && kind !== 2) return ENOTSUP;
      fds.push(kind === 2 ? signed(word(at + 8)) : -1);
    }
    let none = -1; // standard input, output and errors that nobody wants
    for (let i = 0; i < 3; i++) if (fds[i] < 0) fds[i] = none < 0 ? none = sys.open('/dev/null', 2, 0) : none;
    const env = long(options + 24), folder = long(options + 32), id = (bit, at) => (flags & bit ? word(options + at) : undefined);
    const pid = require('internal/child_process').start({
      file: text(file), envPairs: env === 0 ? Object.entries(process.env).map(([k, v]) => `${k}=${v}`) : texts(env), cwd: folder === 0 ? undefined : text(folder),
      detached: (flags & 8) !== 0, uid: id(1, 56), gid: id(2, 60),
    }, texts(long(options + 16)), fds);
    if (none >= 0) sys.close(none);
    if (pid < 0) return pid;
    h.callback = long(options);
    h.pid = pid;
    word(a + 104, pid);
    h.fd = sys.pidfd(pid);
    h.events = 1;
    h.ready = () => over(a, h);
    h.release = () => leave(h);
    setActive(h, true);
    if (h.own === undefined) loop.watchFd(h.fd, 1, h.ready, false);
    return 0;
  }

  // ---- loops

  function begin(l) {
    loop.updateTime(); // its timers count from here
    // what belongs to the addon stays; uv_async_send() finds the thread's event there
    long(l + kEvent, long(sys.addonLoop() + kEvent));
    loops.set(l, { closings: [], woken: new Set(), stopped: false });
    return 0;
  }
  function end(l) {
    const own = loops.get(l);
    if (own === undefined || [...handles.values()].some((h) => h.own === own)) return EBUSY;
    loops.delete(l);
    return 0;
  }
  return {
    loop_init: begin,
    loop_new() { const l = sys.addonAlloc(kLoopSize); long(l, 0); begin(l); return l; },
    loop_close: end,
    loop_delete(l) { if (end(l) === 0) sys.addonAlloc(0, l); },
    loop_size: () => kLoopSize,
    // UV_RUN_DEFAULT, UV_RUN_ONCE, UV_RUN_NOWAIT
    run(l, mode) {
      const own = loops.get(l);
      if (own !== undefined) {
        if (mode !== 0) { if (isAlive(own)) turn(mode === 1, own); } else for (turnTimers(own); isAlive(own) && !own.stopped;) turn(true, own);
        own.stopped = false;
        return Number(isAlive(own));
      }
      stopped = false;
      const left = runAtEnd(mode, () => stopped);
      if (left !== undefined) return left;
      if (mode === 2) loop.queueClose(() => {}); // with something to do it does not wait
      if (mode !== 0) loop.runLoopOnce(); else for (stopped = false; !stopped && loop.loopAlive();) loop.runLoopOnce();
      stopped = false;
      return Number(loop.loopAlive());
    },
    stop(l) { if (loops.has(l)) loops.get(l).stopped = true; else stopped = true; },
    walk(l, callback, arg) { for (const [a, h] of [...handles]) if (h.own === loops.get(l)) callBare(callback, a, arg); },

    spawn,
    process_kill(a, signal) { const h = handles.get(a); return h === undefined || h.pid === 0 || h.fd < 0 ? ESRCH : sys.kill(h.pid, signed(signal)); },
    process_get_pid: (a) => handles.get(a)?.pid ?? 0,
  };
};
