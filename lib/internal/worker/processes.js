'use strict';
// Worker threads as processes, one each, with BODE_THREADS=0. internal/worker/nursery starts them. internal/worker/threads has the same functions.
// Everything that only processes need is here, in the nursery, in `setup.forked` of internal/process and in the natives
// fork, dieWithParent, ignoreSignal, followIds and endWithData. (`internal/worker/followers`: how they change their user and groups with the main thread.)
const nursery = require('internal/worker/nursery'), followers = require('internal/worker/followers');

/** The descriptor of the socket to the parent. */
const control = 3;

/** Starts a thread that takes over `fd`. `done` gets its number, for reap(), and a descriptor that is readable once it has ended; or an errno for both. */
const start = (args, env, fd, follower, done) => nursery.start(args, env, fd, (pid) => {
  if (pid > 0) followers.started(follower, pid);
  done(pid, pid < 0 ? pid : sys.pidfd(pid));
});
/** The same at once, the long way, for the thread of the module hooks: [number, descriptor]. Without a descriptor nobody has to wait for its end: it dies with its parent. */
function startNow(args, env, fd, follower) {
  const pid = sys.spawn(followers.program(), [process.execPath, '--bode-worker', ...args], env, '', [0, 1, 2, fd], false);
  sys.close(fd);
  if (pid > 0) followers.started(follower, pid);
  return [pid, undefined];
}
/** Its exit code or signal, as [code, signal]. */
const reap = sys.waitpid;

/** The first thing a thread does. The nursery stays in it, and returns in the processes that it becomes. */
function enter() {
  if (sys.argv()[0] === '--bode-nursery') nursery.serve(control);
  sys.dieWithParent();
  for (const s of [1, 2, 3, 10, 12, 15]) sys.ignoreSignal(s); // signals are the main thread's business
}
function setTitle(text) { process.title = text; }
const umask = () => { const mask = sys.umask(0); sys.umask(mask); return mask; };
/** process.chdir() of the main thread moves all: here to where the process `pid` is now, */
function follow(pid) { const target = followers.directory() ?? sys.readlink(`/proc/${pid}/cwd`); if (typeof target !== 'number') sys.pathop(7, new Uint8Array(target), 0, 0); }
/** or to a directory it told. */
function moveTo(directory) { sys.pathop(7, directory, 0, 0); }

// What several processes have to agree on that one process knows by itself: where callbacks of node:ffi may lie, so that a call of one from
// another thread is noticed, and which addons can be used only once.
const passAddons = () => ({ callbacks: sys.ffiRegion(), single: require.loaded['internal/addons']?.exports.usedUp() });
function takeAddons({ callbacks, single }, threadId) { sys.ffiRegion(callbacks, threadId * 1021); return single; }

module.exports = { control, start, startNow, reap, settleAll: nursery.settleAll, end: nursery.end, enter, setTitle, umask, follow, moveTo,
  expect: followers.expect, join: (it) => followers.join(it, nursery.beside()), left: followers.left, release: followers.release, moved: followers.moved,
  passAddons, takeAddons, endAddons: require('internal/loop').endAddons,
  /** The main thread changes its user or groups. */
  change: (act) => followers.change(act, nursery.halt) };
