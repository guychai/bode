'use strict';
// Starts worker threads (src/thread.blood). The directory, the user and the title are those of the process, so that nothing has to follow them.
const fresh = require('internal/worker/fresh');

/** Starts a thread that takes over `fd`. Returns its number, for sys.threadJoin(), and a descriptor that is readable once it has ended; or an errno for both. */
function startNow(args, env, fd) { return begin(args, env, fd, ''); }
/** One of those with the same options and surroundings leaves a template behind, from which later ones are made (src/template.blood). */
function start(args, env, fd) { return begin(args, env, fd, fresh.keyOf(args, env)); }
function begin(args, env, fd, key) {
  const made = sys.threadStart(args, env, fd, Buffer.from(key));
  if (typeof made !== 'number') return made;
  sys.close(fd);
  return [made, made];
}
/** The first thing a thread does. */
function enter() {
  if (!sys.makesTemplate()) return;
  fresh.load();
  sys.compileLibrary(require('internal/worker/warm').map((text) => Buffer.from(text)));
  sys.leaveTemplate(startCopy);
}
/** The first function that runs in an engine made from the template. */
function startCopy() {
  fresh.begin(sys.envKeys().map((k) => `${k}=${sys.getenv(k)}`));
  require('internal/main/run_main_module').goOn();
}
/** Asking the system for it sets it for a moment, which the other threads would notice. */
const umask = () => parseInt(/^Umask:\s*(\d+)/m.exec(String(sys.readFileText('/proc/self/status')))[1], 8);

module.exports = { start, startNow, enter, umask };
