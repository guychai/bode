'use strict';
// Files that the runtime reads for itself, and not for the program: the system's certificates, and what the command line or the environment names for it. As
// in Node, --permission is not asked for them. **Whoever calls this must know that the name does not come from the program**, which could
// read any file with it otherwise.
const { uvException } = require('internal/errors');
const C = require('internal/constants').fs;

/** The bytes of a file. For what cannot be read at once, such as a pipe, node:fs does it, which asks. */
function read(path) {
  const r = sys.readFile(path, C.O_RDONLY | C.O_CLOEXEC, false);
  if (typeof r === 'number') return require('fs').readFileSync(path);
  if (Array.isArray(r)) throw r[0] === 3 ? new RangeError(`${path} is too large`) : uvException(r[1], ['open', 'fstat', 'read'][r[0]], path);
  return Buffer.from(r);
}
/** The names in a folder. */
function list(path) {
  const r = sys.readdir(path, false);
  if (typeof r === 'number') throw uvException(r, 'scandir', path);
  return r.filter((_, i) => i % 2 === 0);
}
/** Writes a whole file. */
function write(path, bytes) {
  const r = sys.writeFile(path, bytes, C.O_WRONLY | C.O_CREAT | C.O_TRUNC | C.O_CLOEXEC, 0o666, 0);
  if (typeof r === 'number' && r !== 0) return require('fs').writeFileSync(path, bytes);
  if (r !== 0) throw uvException(r[1], ['open', 'write', 'fsync'][r[0]], path);
}
/** Whether a variable has the value with which the process began, which the program cannot have chosen. If that cannot be found out it counts as chosen. */
function isFromStart(name, value) {
  const all = sys.readFileText('/proc/self/environ');
  if (typeof all !== 'string' || typeof value !== 'string') return false;
  for (let at = 0, end; at < all.length; at = end + 1) {
    if ((end = all.indexOf('\0', at)) < 0) end = all.length;
    if (all.slice(at, end) === `${name}=${value}`) return true;
  }
  return false;
}
module.exports = { read, list, write, isFromStart };
