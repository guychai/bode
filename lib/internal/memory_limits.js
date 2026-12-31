'use strict';
// How much memory and how many processors this process may use: what its control group (a container, a systemd unit) allows, as libuv finds it.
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
/** The same if it is less than the machine has, else 0. */
function groupLimit() { const limit = constrainedMemory(); return limit < sys.sysinfo()[4] ? limit : 0; }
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
/** Processors that the quota of a folder is worth: its time in each period. */
function quotaIn(quota, period) { return quota > 0 && period > 0 ? quota / period : Infinity; }
/** Processors that the control group allows, with a fraction. In version 2 the groups around it count too. */
function constrainedProcessors() {
  const list = text('/proc/self/cgroup');
  let least = Infinity;
  if (list.startsWith('0::/')) {
    for (let path = list.slice(3).split('\n', 1)[0]; path !== ''; path = path.slice(0, path.lastIndexOf('/'))) {
      const [quota, period] = text(`/sys/fs/cgroup${path}/cpu.max`).split(' ');
      least = Math.min(least, quotaIn(+quota, +period)); // ("max" is no number)
    }
    return least;
  }
  const own = /^\d+:((?:[^:\n]*,)?cpu(?:,[^:\n]*)?):(.*)$/m.exec(list);
  if (own === null) return least;
  const quota = (dir) => quotaIn(+text(`${dir}/cpu.cfs_quota_us`), +text(`${dir}/cpu.cfs_period_us`));
  const dir = `/sys/fs/cgroup/${own[1]}`;
  return Math.min(quota(dir + own[2]), quota(dir)); // in a container the path is that of the host
}
/** os.availableParallelism(): the processors that the system gives to this process (taskset, a container), as whole ones. */
function processors() {
  let allowed = 0;
  for (const digit of /^Cpus_allowed:\s*(\S+)/m.exec(text('/proc/self/status'))?.[1] ?? '') for (let bits = parseInt(digit, 16) || 0; bits > 0; bits >>= 1) allowed += bits & 1;
  return Math.max(1, Math.floor(Math.min(allowed || require('os').cpus().length, constrainedProcessors())));
}
module.exports = { constrainedMemory, groupLimit, availableMemory, memory, processors };
