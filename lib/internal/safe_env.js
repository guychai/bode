'use strict';
// Variables of the environment that say what is loaded, whom to trust or where to write. A program can have more rights than whoever starts it: by a
// set-user-ID or set-group-ID bit, or by capabilities of its file. Then these are not theirs to say, and are as if they were not set, as in Node.
const BIND_ONLY = '0000000000000400'; // CAP_NET_BIND_SERVICE: whoever gives a file only that wants it to listen on port 80, and nothing else changes

function isElevated() {
  const [, , uid, euid, gid, egid, secure] = sys.ids();
  if (uid !== euid || gid !== egid) return true;
  if (secure === 0) return false;
  const status = sys.readFileText('/proc/self/status');
  return typeof status !== 'string' || /^CapPrm:\s*(\w+)$/m.exec(status)?.[1] !== BIND_ONLY;
}
/** The value of such a variable. */
const safeEnv = (name) => (isElevated() ? undefined : process.env[name]);

module.exports = { isElevated, safeEnv };
