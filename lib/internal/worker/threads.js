'use strict';
// Worker threads as threads of this process (src/thread.blood), with BODE_THREADS=1. internal/worker/processes has the same functions.
// The directory is that of the process, so that nothing has to follow it.
const fresh = require('internal/worker/fresh');
const nothing = () => {};

/** Starts a thread that takes over `fd`. Returns its number, for reap(), and a descriptor that is readable once it has ended; or an errno for both. */
function startNow(args, env, fd) { return begin(args, env, fd, ''); }
/** One of those with the same options and surroundings leaves a template behind, from which later ones are made (src/template.blood). */
const start = (args, env, fd, follower, done) => done(...begin(args, env, fd, fresh.keyOf(args, env)));
function begin(args, env, fd, key) {
  const made = sys.threadStart(['--bode-worker', ...args], env, fd, Buffer.from(key));
  if (typeof made !== 'number') return made;
  sys.close(fd);
  return [made, made];
}
/** The first thing a thread does. */
function enter() {
  if (!sys.makesTemplate()) return;
  fresh.load();
  fresh.loadMore();
  sys.compileLibrary(require('internal/worker/warm').map((text) => Buffer.from(text)));
  sys.leaveTemplate(startCopy);
}
/** The first function that runs in an engine made from the template. */
function startCopy() {
  fresh.begin(sys.envKeys().map((k) => `${k}=${sys.getenv(k)}`));
  require('internal/main/run_main_module').goOn();
}
/** It starts with the title of the process, and does not change that. */
function setTitle(text) { require('internal/process').titled(text); }
/** Asking the system for it sets it for a moment, which the other threads would notice. */
const umask = () => parseInt(/^Umask:\s*(\d+)/m.exec(String(sys.readFileText('/proc/self/status')))[1], 8);

module.exports = { get control() { return sys.threadControl(); }, start, startNow, reap: sys.threadJoin, settleAll: nothing, end: nothing, enter, setTitle, umask, follow: nothing, moveTo: nothing,
  expect: nothing, join: nothing, left: nothing, release: nothing, moved: nothing, passAddons: nothing, takeAddons: nothing,
  /** Not here: src/thread.blood calls it when nothing of the thread is left on the stack. */
  endAddons: nothing };
