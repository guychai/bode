'use strict';
// Starts worker threads (src/thread.blood). The directory, the user and the title are those of the process, so that nothing has to follow them.

/** Starts a thread that takes over `fd`, with the variables of `env`, or with this one's if that is undefined. Returns its number, for sys.threadJoin(), and a descriptor that is readable once it has ended; or an errno for both. */
function start(args, env, fd) {
  const made = sys.threadStart(args, env && Object.entries(env).flat(), fd);
  if (typeof made !== 'number') return made;
  sys.close(fd);
  return [made, made];
}
/** Asking the system for it sets it for a moment, which the other threads would notice. */
const umask = () => parseInt(/^Umask:\s*(\d+)/m.exec(String(sys.readFileText('/proc/self/status')))[1], 8);

module.exports = { start, umask };
