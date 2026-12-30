'use strict';
// What the machine has for this program: processors, and addresses of its networks. As libuv finds them, for node:os and for addons.
const read = (file) => { const t = sys.readFileText(file); return typeof t === 'string' ? t : ''; };

/** How many processors this program may use at once: those that it is not kept from, and no more than the quota of its control group, as in libuv. */
function processors() {
  const list = /^Cpus_allowed_list:\s*(\S+)$/m.exec(read('/proc/self/status'))?.[1] ?? '0', group = read('/proc/self/cgroup');
  const n = list.split(',').reduce((sum, part) => { const [a, b = a] = part.split('-'); return sum + (b - a) + 1; }, 0);
  let quota = 0;
  if (group.startsWith('0::/')) {
    // (from the innermost group outwards; the outermost that has one counts)
    for (let at = `/sys/fs/cgroup/${/^0::\/(.*)/.exec(group)[1]}`.replace(/\/$/, ''); at.length >= 14; at = at.slice(0, at.lastIndexOf('/'))) {
      const [most, period] = read(`${at}/cpu.max`).split(' ').map(Number);
      if (period > 0 && most >= 0) quota = Math.max(1, Math.floor(most / period));
    }
  } else {
    const at = /:cpu,([^\n]*)/.exec(group)?.[1];
    if (at !== undefined) quota = Math.trunc(read(`/sys/fs/cgroup/${at}/cpu.cfs_quota_us`) / read(`/sys/fs/cgroup/${at}/cpu.cfs_period_us`)) || 0;
  }
  return Math.max(1, quota > 0 ? Math.min(n, quota) : n);
}

const UP_AND_RUNNING = 0x41, LOOPBACK = 8, AF_INET = 2, AF_INET6 = 10, AF_PACKET = 17;
/** The addresses of interfaces that are up, as libuv finds them: [{ name, internal, address, netmask, mac }], the last three as the bytes of C's structures. */
function interfaceAddresses() {
  const all = sys.interfaces(), out = [];
  for (let i = 0; i < all.length; i += 4) {
    const flags = +all[i + 1], [address, netmask] = [all[i + 2], all[i + 3]].map((t) => t.split(',').map(Number));
    if ((flags & UP_AND_RUNNING) !== UP_AND_RUNNING || all[i + 2] === '') continue;
    if (address[0] !== AF_PACKET) out.push({ name: all[i], internal: (flags & LOOPBACK) !== 0, address, netmask, mac: [0, 0, 0, 0, 0, 0] });
  }
  // (an alias, as in eth0:1, has the card's address too)
  for (let i = 0; i < all.length; i += 4) {
    const card = all[i + 2].split(',').map(Number);
    if ((all[i + 1] & UP_AND_RUNNING) === UP_AND_RUNNING && card[0] === AF_PACKET) for (const a of out) if (a.name === all[i] || a.name.startsWith(`${all[i]}:`)) a.mac = card.slice(12, 18);
  }
  return out;
}
/** The text of an address in a struct sockaddr. */
function addressText(b) {
  if (b[0] === AF_INET) return b.slice(4, 8).join('.');
  if (b[0] !== AF_INET6) return '<unknown sa family>';
  const words = Array.from({ length: 8 }, (_, i) => (b[8 + 2 * i] * 256 + b[9 + 2 * i]).toString(16));
  return require('internal/url').parseHost(`[${words.join(':')}]`, true).slice(1, -1);
}

module.exports = { processors, interfaceAddresses, addressText, AF_INET6 };
