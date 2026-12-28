'use strict';
// Worker threads as threads of this process (src/thread.blood), with BODE_THREADS=1. internal/worker/processes has the same functions.
// The directory is that of the process, so that nothing has to follow it.
const nothing = () => {};

/** Starts a thread that takes over `fd`. Returns its number, for reap(), and a descriptor that is readable once it has ended; or an errno for both. */
function startNow(args, env, fd) {
  const made = sys.threadStart(['--bode-worker', ...args], env, fd);
  if (typeof made !== 'number') return made;
  sys.close(fd);
  return [made, made];
}
/** It starts with the title of the process, and does not change that. */
function setTitle(text) { require('internal/process').titled(text); }
/** Asking the system for it sets it for a moment, which the other threads would notice. */
const umask = () => parseInt(/^Umask:\s*(\d+)/m.exec(String(sys.readFileText('/proc/self/status')))[1], 8);

module.exports = { control: sys.threadControl(), start: (args, env, fd, follower, done) => done(...startNow(args, env, fd)), startNow, reap: sys.threadJoin, settleAll: nothing, end: nothing, enter: nothing, setTitle, umask, follow: nothing, moveTo: nothing,
  expect: nothing, join: nothing, left: nothing, release: nothing, moved: nothing };
