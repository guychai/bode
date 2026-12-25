'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_SYSTEM_ERROR } } = require('internal/errors');
const systemError = (errno, syscall) => { const [code, message] = require('util').getSystemErrorMap().get(errno); return new ERR_SYSTEM_ERROR({ code, message, errno, syscall }); };
const { validateInt32 } = require('internal/validators');
const { constants } = { constants: require('internal/constants').os };
void ERR_INVALID_ARG_TYPE;
const uname = () => sys.uname(); // [sysname, nodename, release, version, machine, libc version]
const prim = (fn) => { fn[Symbol.toPrimitive] = () => fn(); return fn; };
const read = (p) => { const t = sys.readFileText(p); return typeof t === 'string' ? t : ''; };

function cpus() {
  const out = [];
  const models = [...read('/proc/cpuinfo').matchAll(/^model name\s*:\s*(.*)$/gm)].map((m) => m[1]);
  const mhz = [...read('/proc/cpuinfo').matchAll(/^cpu MHz\s*:\s*(.*)$/gm)].map((m) => Math.floor(+m[1]));
  for (const m of read('/proc/stat').matchAll(/^cpu(\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)/gm)) {
    const i = +m[1];
    out.push({ model: models[i] ?? 'unknown', speed: mhz[i] ?? 0, times: { user: +m[2] * 10, nice: +m[3] * 10, sys: +m[4] * 10, idle: +m[5] * 10, irq: +m[7] * 10 } });
  }
  return out;
}
function networkInterfaces() {
  const out = {};
  const mac = (name) => read(`/sys/class/net/${name}/address`).trim() || '00:00:00:00:00:00';
  const add = (name, info) => { (out[name] ??= []).push(info); };
  const locals = new Map();
  for (const line of read('/proc/net/route').split('\n').slice(1)) { const f = line.split('\t'); if (f.length > 7 && f[7] !== '00000000') locals.set(f[0], [f[1], f[7]]); }
  const dotted = (hex) => hex.match(/../g).reverse().map((h) => parseInt(h, 16)).join('.');
  // addresses of the local table, matched to interfaces through the route table
  const trie = [...new Set([...read('/proc/net/fib_trie').matchAll(/-- ([\d.]+)\n\s+\/32 host LOCAL/g)].map((m) => m[1]))];
  const num = (ip) => ip.split('.').reduce((a, b) => a * 256 + +b, 0);
  for (const ip of trie) {
    if (ip.startsWith('127.')) { add('lo', { address: ip, netmask: '255.0.0.0', family: 'IPv4', mac: mac('lo'), internal: true, cidr: `${ip}/8` }); continue; }
    for (const [name, [dest, mask]] of locals) {
      const m = num(dotted(mask));
      if ((num(ip) & m) >>> 0 === num(dotted(dest))) { const bits = m.toString(2).replace(/0/g, '').length; add(name, { address: ip, netmask: dotted(mask), family: 'IPv4', mac: mac(name), internal: false, cidr: `${ip}/${bits}` }); break; }
    }
  }
  for (const line of read('/proc/net/if_inet6').split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const { parseHost } = require('internal/url');
    const address = parseHost(`[${f[0].match(/.{4}/g).join(':')}]`, true).slice(1, -1);
    const bits = parseInt(f[2], 16);
    const netmask = parseHost(`[${Array.from({ length: 8 }, (_, i) => { const b = Math.max(0, Math.min(16, bits - i * 16)); return ((0xffff << (16 - b)) & 0xffff).toString(16); }).join(':')}]`, true).slice(1, -1);
    add(f[5], { address, netmask, family: 'IPv6', mac: mac(f[5]), internal: f[5] === 'lo', cidr: `${address}/${bits}`, scopeid: f[3] === '20' ? parseInt(f[1], 16) : 0 });
  }
  return out;
}
function passwd(uid) {
  for (const line of read('/etc/passwd').split('\n')) { const f = line.split(':'); if (f.length >= 7 && +f[2] === uid) return f; }
  return undefined;
}
function userInfo(options) {
  if (options?.encoding === undefined) void 0;
  const uid = sys.ids()[2];
  const f = passwd(uid);
  if (!f) { const e = systemError(-2, 'uv_os_get_passwd'); throw e; }
  const enc = (s) => (options?.encoding === 'buffer' ? Buffer.from(s) : s);
  return { __proto__: null, uid: +f[2], gid: +f[3], username: enc(f[0]), homedir: enc(f[5]), shell: enc(f[6]) };
}
module.exports = {
  arch: prim(function arch() { return process.arch; }),
  availableParallelism: prim(function availableParallelism() { return cpus().length || 1; }),
  cpus,
  endianness: prim(function endianness() { return 'LE'; }),
  freemem: prim(function freemem() { const m = /^MemAvailable:\s*(\d+)/m.exec(read('/proc/meminfo')); return m ? m[1] * 1024 : sys.sysinfo()[5]; }),
  getPriority(pid) { if (pid === undefined) pid = 0; else validateInt32(pid, 'pid'); const f = read(`/proc/${pid === 0 ? 'self' : pid}/stat`).replace(/^.*\) /, '').split(' '); if (f.length < 17) throw systemError(-3, 'uv_os_getpriority'); return +f[16]; },
  homedir: prim(function homedir() { return process.env.HOME || passwd(sys.ids()[2])?.[5] || '/'; }),
  hostname: prim(function hostname() { return uname()[1]; }),
  loadavg() { return sys.sysinfo().slice(1, 4); },
  networkInterfaces,
  platform: prim(function platform() { return process.platform; }),
  release: prim(function release() { return uname()[2]; }),
  setPriority(pid, priority) {
    if (priority === undefined) { priority = pid; pid = 0; }
    validateInt32(pid, 'pid');
    validateInt32(priority, 'priority', -20, 19);
    { const r = sys.priority(pid, priority); if (r < 0) throw systemError(r, 'uv_os_setpriority'); }
  },
  tmpdir: prim(function tmpdir() { const { env } = process; let p = env.TMPDIR || env.TMP || env.TEMP || '/tmp'; if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1); return p; }),
  totalmem: prim(function totalmem() { return sys.sysinfo()[4]; }),
  type: prim(function type() { return uname()[0]; }),
  userInfo,
  uptime: prim(function uptime() { return Number(read('/proc/uptime').split(' ')[0]) || sys.sysinfo()[0]; }),
  version: prim(function version() { return uname()[3]; }),
  machine: prim(function machine() { return uname()[4]; }),
};
const nullProto = (o) => { const c = Object.create(null); for (const k of Object.keys(o)) Object.defineProperty(c, k, { __proto__: null, value: o[k], enumerable: true }); return c; };
const frozen = nullProto(Object.fromEntries(Object.entries(constants).map(([k, v]) => [k, typeof v === 'object' ? nullProto(v) : v])));
Object.freeze(frozen.signals);
Object.defineProperties(module.exports, {
  constants: { __proto__: null, configurable: false, enumerable: true, value: frozen },
  EOL: { __proto__: null, configurable: true, enumerable: true, writable: false, value: '\n' },
  devNull: { __proto__: null, configurable: true, enumerable: true, writable: false, value: '/dev/null' },
});
