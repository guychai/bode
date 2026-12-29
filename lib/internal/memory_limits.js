'use strict';
// How much memory this process may use: what its control group (a container, a systemd unit) allows, as libuv finds it.
const kUnlimited = 2 ** 64;
const text = (file) => { const t = sys.readFileText(file); return typeof t === 'string' ? t : ''; }; // (a number says why not)

/** The bytes in `file`; 0 when it cannot be read, `kUnlimited` for "max". */
function bytes(file) {
  const t = text(file).trim();
  return t === 'max' ? kUnlimited : Number(t) || 0;
}
/** Folder of the group and the names of its files: version 2 has one line, 0::/path; version 1 one for each controller. */
function group() {
  const list = text('/proc/self/cgroup');
  if (list.startsWith('0::/')) return { dir: `/sys/fs/cgroup${list.slice(3).split('\n', 1)[0]}`, limits: ['memory.high', 'memory.max'], used: 'memory.current' };
  const own = /^\d+:(?:[^:\n]*,)?memory(?:,[^:\n]*)?:(.*)$/m.exec(list)?.[1];
  if (own === undefined) return undefined;
  const files = { limits: ['memory.soft_limit_in_bytes', 'memory.limit_in_bytes'], used: 'memory.usage_in_bytes' };
  const dir = `/sys/fs/cgroup/memory${own}`;
  // in a container the path is that of the host
  return { dir: bytes(`${dir}/${files.limits[1]}`) ? dir : '/sys/fs/cgroup/memory', ...files };
}
function limitOf(g) {
  if (g === undefined) return 0;
  const [a, b] = g.limits.map((name) => bytes(`${g.dir}/${name}`));
  if (a === 0 || b === 0) return 0;
  const least = Math.min(a, b);
  return least >= 2 ** 63 - 65536 ? kUnlimited : least; // version 1 has no word for it
}

/** process.constrainedMemory(): 0 when not known. */
const constrainedMemory = () => limitOf(group());
/** process.availableMemory() */
function availableMemory() {
  const g = group(), limit = limitOf(g);
  if (limit === 0 || limit > sys.sysinfo()[4]) return require('os').freemem();
  return Math.max(0, limit - bytes(`${g.dir}/${g.used}`));
}
/** Bytes that there are for this process at most. */
function memory() {
  const limit = constrainedMemory(), total = sys.sysinfo()[4];
  return limit > 0 ? Math.min(limit, total) : total;
}
module.exports = { constrainedMemory, availableMemory, memory };
