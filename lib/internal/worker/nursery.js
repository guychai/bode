'use strict';
// A process that is kept ready for worker threads: it has started bode and loaded what every thread needs, and has seen
// nothing of the program. Each new thread is a fork of it, which takes a small part of the time and memory of a start.
//
// It comes about beside the first thread: that process forks it before it hears what it is to run. From then on it waits
// for requests, each over a connection of its own, and answers with process ids. The forks are children of the program, not
// of it (CLONE_PARENT), so that it may end at any time. docs/ARCHITECTURE.md, "Workers", has the rest.
const loop = require('internal/loop');

const NURSERY_FD = 4;
const kIdle = 10000; // ms without a request after which it ends
// Compiling the library makes each thread cheaper, but takes the nursery some 30 ms and 12 MB. So it is for programs that go on starting threads, not for those that
// start one pool: when a second time no request came for so many ms after others, or after so many forks.
const kQuiet = 20, kForks = 16;
const HEAD = 16;
const POLLIN = 1, EINTR = -4, EAGAIN = -11;
// Operations of sys.sock().
const SOCKET = 0, BIND = 1, LISTEN = 2, ACCEPT = 3, CONNECT = 4, SOCKNAME = 5, GETOPT = 8;
const AF_UNIX = 1, SOCK_STREAM = 1, SOL_SOCKET = 1, SO_PEERCRED = 17;
/** Id of the process at the other end of a connection; for the end that connected, of the one that called listen(). */
const peerOf = (fd) => sys.sock(GETOPT, fd, SOL_SOCKET, SO_PEERCRED);
const ownId = () => sys.ids()[0];
const now = () => sys.hrtime() / 1e6;
const { program } = require('internal/worker/followers');

// ---- the program's side

/** Variables that matter while bode starts, and to the C library: a thread with others needs a start of its own. */
const early = /^(?:NODE_|BODE_|LC_|LD_|MALLOC_|GLIBC_|(?:LANG|LANGUAGE|TZ|HOME)=)/;
/** What a process inherits and may change later: ids, limits, directories, standard streams. */
function surroundings() {
  const status = String(sys.readFileText('/proc/self/status')), kept = status.match(/^(?:Umask|Uid|Gid|Groups|Cap\w+|NoNewPrivs|Seccomp|Cpus_allowed|Mems_allowed):.*$/gm);
  const files = [0, 1, 2].map((fd) => { const s = sys.stat(2, fd); return typeof s === 'number' ? s : `${s[0]}:${s[7]}`; });
  return [kept?.join(), sys.readFileText('/proc/self/limits'), String(sys.cwd()), sys.priority(0), ...files];
}

let current; // the one in use
const waiting = new Map(); // descriptor of a connection -> the request made over it
/** Listens under a name that the system makes up. Returns [descriptor, address], or undefined. */
function listen() {
  const fd = sys.sock(SOCKET, AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return undefined;
  if (sys.sock(BIND, fd, new Uint8Array(new Uint16Array([AF_UNIX]).buffer)) === 0 && sys.sock(LISTEN, fd, 1024) === 0) return [fd, sys.sock(SOCKNAME, fd)];
  sys.close(fd);
  return undefined;
}
/** The program keeps no descriptor of it open, as programs count theirs. */
class Nursery {
  pid = 0;
  constructor(key, address) { this.key = key; this.address = address; }
  /** Asks for a thread, or without a request for the id of the nursery. False when it has ended. */
  ask(request) {
    const fd = sys.sock(SOCKET, AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return false;
    if (sys.sock(CONNECT, fd, this.address) === 0 && peerOf(fd) === ownId() && this.send(fd, request)) {
      waiting.set(fd, { nursery: this, request });
      loop.watchFd(fd, POLLIN, () => hear(fd), false);
      return true;
    }
    sys.close(fd);
    return false;
  }
  send(fd, request) {
    const frame = new Uint8Array(sys.serialize(request?.env, HEAD));
    for (let at = 0; at < frame.length;) {
      const n = at === 0 && request ? sys.sendmsg(fd, frame, 0, request.fd) : sys.sendmsg(fd, frame, at);
      if (n >= 0) at += n; else if (n === EAGAIN) sys.poll([fd, 4], -1); else if (n !== EINTR) return false;
    }
    return true;
  }
  /** Another takes its place: it ends when it has answered what it was asked. */
  retire() {
    current = undefined;
    if (!this.busy()) this.end();
  }
  busy() {
    for (const { nursery } of waiting.values()) if (nursery === this) return true;
    return false;
  }
  end() {
    if (current === this) current = undefined;
    if (this.pid > 0) { sys.kill(this.pid, 9); sys.waitpid(this.pid, false); }
    this.pid = 0;
  }
}
/**
 * Reads the process id that comes as the answer. A thread answers for itself, so that an end without one means that there
 * is none, whenever the nursery may have been killed: two processes on the socket of one thread would share its orders.
 */
function hear(fd) {
  const answer = new Int32Array(1), n = sys.read(fd, new Uint8Array(answer.buffer), 0, 4, -1);
  if (n === EINTR || n === EAGAIN) return;
  loop.unwatchFd(fd);
  sys.close(fd);
  const { nursery, request } = waiting.get(fd), pid = n === 4 ? answer[0] : -1;
  waiting.delete(fd);
  if (request === undefined) { if (pid > 0) nursery.pid = pid; } else if (pid > 0) settle(request, pid); else spawn(request);
  if (n !== 4 || (nursery !== current && !nursery.busy())) nursery.end();
}
function settle(request, pid) { sys.close(request.fd); request.done(pid); }
/** Starts a thread the long way. */
function spawn(request, more = [], flag = '--bode-worker') {
  settle(request, sys.spawn(program(), [process.execPath, flag, ...request.args], request.env, '', [0, 1, 2, request.fd, ...more], false));
}

/**
 * Starts a process for a thread that reads its orders from `fd`, which is taken over. `args` are its options and `env` its
 * environment, as NAME=value. `done` gets the process id or a negated errno, at once or from the event loop.
 */
function start(args, env, fd, done) {
  const request = { args, env, fd, done }, key = JSON.stringify([args, env.filter((v) => early.test(v)).sort(), surroundings()]);
  if (current?.key === key && current.ask(request)) return;
  current?.retire();
  const door = listen();
  if (door === undefined) { spawn(request); return; }
  current = new Nursery(key, door[1]);
  current.ask(undefined);
  spawn(request, [door[0]], '--bode-nursery');
  sys.close(door[0]);
}
/** Waits until all threads that were asked for have process ids. */
function settleAll() {
  for (const [fd, { request }] of waiting) while (request !== undefined && waiting.has(fd)) { sys.poll([fd, POLLIN], -1); hear(fd); }
}
/** The program ends. */
function end() { current?.end(); }
/** Waits until nothing is asked for any more, but no longer than `ms`, and ends the nursery. False if there still is something. */
function halt(ms) {
  const until = now() + ms;
  for (const [fd] of waiting) {
    while (waiting.has(fd)) {
      if (now() > until) return false;
      sys.poll([fd, POLLIN], 100);
      hear(fd);
    }
  }
  end();
  return true;
}

// ---- the process itself

let beside = 0; // in the first thread: the process id of the nursery

/** Called where a thread would begin. Returns in each process that is to be a thread, with that thread's socket as descriptor `control`. */
function serve(control) {
  const parent = sys.ids()[1];
  if (sys.readdir('/proc/self/task').length !== 2 || (beside = sys.fork(-1, -1)) !== 0) { sys.close(NURSERY_FD); return; } // this process is the first thread
  sys.close(control);
  if (sys.open('/dev/null', 0, 0) !== control) sys.exit(0); // keeps the number, which each fork gives to its thread's socket
  sys.dieWithParent();
  for (const s of [1, 2, 3, 10, 12, 15]) sys.ignoreSignal(s);
  if (sys.ids()[1] !== parent) sys.exit(0);
  // What a thread with a file loads. Only modules that look at nothing of a thread while they load: `settledState` of
  // internal/worker.js keeps the worst of the others out, and tests/smoke/worker_state.js tries what a thread knows of itself.
  for (const id of ['stream', 'internal/process/execution', 'internal/modules/run_main', 'module']) require(id);
  sys.gc();
  let forks = 0, waves = 0, rested = true, more = false, compiled = false; // rested: nothing came for a while
  /** What most threads load, but not all. */
  const loadMore = () => {
    more = true;
    for (const id of ['internal/modules/helpers', 'internal/inspector/start', 'internal/alarm', 'fs', 'internal/fs_utils', 'internal/pool', 'internal/compile_cache', 'internal/modules/esm/loader']) require(id);
    require('internal/process').findArguments();
    sys.gc();
  };
  /** Functions of the library are compiled when they are first called, which each thread would do for itself. Once for all it takes some 30 ms. */
  const compile = () => { if (!more) loadMore(); compiled = true; sys.compileLibrary(); sys.gc(); };
  for (;;) {
    const time = forks === 0 && !more ? 0 : rested || compiled ? kIdle : kQuiet, ready = sys.poll([NURSERY_FD, POLLIN], time);
    if (typeof ready === 'number') continue;
    if (ready[0] === 0) {
      if (time === kIdle) sys.exit(0);
      if (time === 0) loadMore(); else { rested = true; if (waves > 1) compile(); }
      continue;
    }
    const came = sys.sock(ACCEPT, NURSERY_FD);
    if (typeof came === 'number') continue;
    const [connection] = came, request = peerOf(connection) === parent ? receive(connection) : undefined;
    if (request !== undefined) {
      const answer = (pid) => sys.write(connection, new Uint8Array(new Int32Array([pid]).buffer), 0, 4, -1);
      if (request.fd >= 0) {
        if (rested) { rested = false; waves++; }
        if (++forks > kForks && !compiled) compile();
      }
      const pid = request.fd < 0 ? ownId() : sys.fork(request.fd, control);
      if (pid === 0) {
        answer(ownId());
        sys.close(connection);
        sys.close(NURSERY_FD);
        begin(request.env);
        return;
      }
      if (request.fd >= 0) sys.close(request.fd);
      if (request.fd < 0 || pid < 0) answer(pid);
    }
    sys.close(connection);
  }
}
/** A request, whole: { env, fd }, with a negative fd when only the id of this process is asked for. */
function receive(connection) {
  const chunk = new Uint8Array(65536);
  let input = new Uint8Array(0), fd = -1;
  for (;;) {
    const [n, ...fds] = sys.recvmsg(connection, chunk);
    if (n === EAGAIN) { sys.poll([connection, POLLIN], -1); continue; }
    if (n === EINTR) continue;
    if (fds.length > 0) [fd] = fds;
    if (n <= 0) { if (fd >= 0) sys.close(fd); return undefined; }
    const all = new Uint8Array(input.length + n);
    all.set(input); all.set(chunk.subarray(0, n), input.length);
    input = all;
    if (input.length >= HEAD && input.length >= HEAD + new Uint32Array(input.buffer, 0, 1)[0]) return { env: sys.deserialize(input, HEAD), fd };
  }
}
/** The first steps of a thread that was forked: nothing that is of a process may be that of the nursery. */
function begin(env) {
  require('internal/process').forked(env);
  const { kSnapshot } = require('internal/options');
  require.loaded['internal/crypto/random']?.exports[kSnapshot].forget();
  loop[kSnapshot].renew();
}

module.exports = { start, settleAll, end, halt, serve, beside: () => beside };
