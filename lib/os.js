'use strict';
const { codes: { ERR_SYSTEM_ERROR }, hideStackFrames } = require('internal/errors');
const systemError = hideStackFrames((errno, syscall) => { const [code, message] = require('util').getSystemErrorMap().get(errno); return new ERR_SYSTEM_ERROR({ code, message, errno, syscall }); });
const { validateInt32 } = require('internal/validators');
const kConstants = require('internal/constants').os;
const { fixedValues } = require('internal/util');
const uname = () => sys.uname(); // [sysname, nodename, release, version, machine, libc version]
const prim = (fn) => { fn[Symbol.toPrimitive] = () => fn(); return fn; };
const read = (p) => { const t = sys.readFileText(p); return typeof t === 'string' ? t : ''; };

// Linux tells the number of a part on arm64, and libuv knows these names.
const parts = { __proto__: null, 0x811: 'ARM810', 0x920: 'ARM920', 0x922: 'ARM922', 0x926: 'ARM926', 0x940: 'ARM940', 0x946: 'ARM946', 0x966: 'ARM966', 0xa20: 'ARM1020', 0xa22: 'ARM1022', 0xa26: 'ARM1026',
  0xb02: 'ARM11 MPCore', 0xb36: 'ARM1136', 0xb56: 'ARM1156', 0xb76: 'ARM1176', 0xc05: 'Cortex-A5', 0xc07: 'Cortex-A7', 0xc08: 'Cortex-A8', 0xc09: 'Cortex-A9', 0xc0d: 'Cortex-A17', 0xc0f: 'Cortex-A15',
  0xc0e: 'Cortex-A17', 0xc14: 'Cortex-R4', 0xc15: 'Cortex-R5', 0xc17: 'Cortex-R7', 0xc18: 'Cortex-R8', 0xc20: 'Cortex-M0', 0xc21: 'Cortex-M1', 0xc23: 'Cortex-M3', 0xc24: 'Cortex-M4', 0xc27: 'Cortex-M7',
  0xc60: 'Cortex-M0+', 0xd01: 'Cortex-A32', 0xd03: 'Cortex-A53', 0xd04: 'Cortex-A35', 0xd05: 'Cortex-A55', 0xd06: 'Cortex-A65', 0xd07: 'Cortex-A57', 0xd08: 'Cortex-A72', 0xd09: 'Cortex-A73', 0xd0a: 'Cortex-A75',
  0xd0b: 'Cortex-A76', 0xd0c: 'Neoverse-N1', 0xd0d: 'Cortex-A77', 0xd0e: 'Cortex-A76AE', 0xd13: 'Cortex-R52', 0xd20: 'Cortex-M23', 0xd21: 'Cortex-M33', 0xd41: 'Cortex-A78', 0xd42: 'Cortex-A78AE',
  0xd4a: 'Neoverse-E1', 0xd4b: 'Cortex-A78C', 0xd4f: 'Neoverse-V2' };
function models() {
  const info = read('/proc/cpuinfo');
  return sys.target()[0] === 'arm64' ? [...info.matchAll(/^CPU part\t: (.*)$/gm)].map((m) => parts[Number(m[1])] ?? 'unknown') : [...info.matchAll(/^model name\s*:\s*(.*)$/gm)].map((m) => m[1]);
}
function cpus() {
  const out = [], names = models();
  for (const m of read('/proc/stat').matchAll(/^cpu(\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)/gm)) {
    const i = +m[1];
    out.push({ model: names[i] ?? 'unknown', speed: Math.floor(read(`/sys/devices/system/cpu/cpu${i}/cpufreq/scaling_cur_freq`) / 1000), times: { user: +m[2] * 10, nice: +m[3] * 10, sys: +m[4] * 10, idle: +m[5] * 10, irq: +m[7] * 10 } });
  }
  return out;
}
function networkInterfaces() {
  const out = {};
  const { parseHost } = require('internal/url');
  const bytes = (hex) => hex.match(/../g).map((h) => parseInt(h, 16));
  const written = (hex, v6) => (v6 ? parseHost(`[${hex.match(/.{4}/g).join(':')}]`, true).slice(1, -1) : bytes(hex).join('.'));
  for (const line of sys.netAddresses()) {
    const [name, internal, family, scope, hex, given] = line.split(' '), v6 = family === '10';
    const mask = given || '0'.repeat(hex.length), address = written(hex, v6), bits = bytes(mask).reduce((n, b) => n + b.toString(2).replaceAll('0', '').length, 0);
    const info = {
      address, netmask: written(mask, v6), family: v6 ? 'IPv6' : 'IPv4', mac: read(`/sys/class/net/${name}/address`).trim() || '00:00:00:00:00:00',
      internal: internal === '1', cidr: `${address}/${bits}`,
    };
    if (v6) info.scopeid = +scope;
    (out[name] ??= []).push(info);
  }
  return out;
}
function passwd(uid) {
  for (const line of read('/etc/passwd').split('\n')) { const f = line.split(':'); if (f.length >= 7 && +f[2] === uid) return f; }
  const [name, id, group, home, shell] = sys.userEntry(uid); // (users that a directory service knows)
  return name === undefined ? undefined : [name, 'x', id, group, '', home, shell];
}
function userInfo(options) {
  const encoding = typeof options === 'object' ? options?.encoding : undefined;
  const uid = sys.ids()[2];
  const f = passwd(uid);
  if (!f) { const e = systemError(-2, 'uv_os_get_passwd'); throw e; }
  const enc = (s) => (encoding === 'buffer' ? Buffer.from(s) : typeof encoding === 'string' && Buffer.isEncoding(encoding) ? Buffer.from(s).toString(encoding) : s);
  return { __proto__: null, uid: +f[2], gid: +f[3], username: enc(f[0]), homedir: enc(f[5]), shell: enc(f[6]) };
}
// functions have the names that Node's have
module.exports = {
  arch: prim(function arch() { return process.arch; }),
  availableParallelism: prim(() => { return require('internal/memory_limits').processors(); }),
  cpus,
  endianness: prim(function endianness() { return 'LE'; }),
  freemem: prim(() => { const m = /^MemAvailable:\s*(\d+)/m.exec(read('/proc/meminfo')); return m ? m[1] * 1024 : sys.sysinfo()[5]; }),
  getPriority(pid) { if (pid === undefined) pid = 0; else validateInt32(pid, 'pid'); const f = read(`/proc/${pid === 0 ? 'self' : pid}/stat`).replace(/^.*\) /, '').split(' '); if (f.length < 17) throw systemError(-3, 'uv_os_getpriority'); return +f[16]; },
  homedir: prim(function wrappedFn() { return process.env.HOME ?? (passwd(sys.ids()[2])?.[5] || '/'); }),
  hostname: prim(function wrappedFn() { return uname()[1]; }),
  loadavg() { const t = read('/proc/loadavg'); return t === '' ? sys.sysinfo().slice(1, 4) : t.split(' ', 3).map(Number); },
  networkInterfaces,
  platform: prim(function platform() { return process.platform; }),
  release: prim(function getOSRelease() { return uname()[2]; }),
  setPriority(pid, priority) {
    if (priority === undefined) { priority = pid; pid = 0; }
    validateInt32(pid, 'pid');
    validateInt32(priority, 'priority', -20, 19);
    { const r = sys.priority(pid, priority); if (r < 0) throw systemError(r, 'uv_os_setpriority'); }
  },
  tmpdir: prim(function tmpdir() { const { env } = process; let p = env.TMPDIR || env.TMP || env.TEMP || '/tmp'; if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1); return p; }),
  totalmem: prim(() => { return sys.sysinfo()[4]; }),
  type: prim(function getOSType() { return uname()[0]; }),
  userInfo,
  uptime: prim(function wrappedFn() { return Number(read('/proc/uptime').split(' ')[0]) || sys.sysinfo()[0]; }),
  version: prim(function getOSVersion() { return uname()[3]; }),
  machine: prim(function getMachine() { return uname()[4]; }),
};
const constants = fixedValues({ UV_UDP_REUSEADDR: kConstants.UV_UDP_REUSEADDR });
for (const kind of ['dlopen', 'errno', 'signals', 'priority']) constants[kind] = fixedValues(kConstants[kind]);
Object.freeze(constants.signals);
Object.defineProperties(module.exports, {
  constants: { __proto__: null, configurable: false, enumerable: true, value: constants },
  EOL: { __proto__: null, configurable: true, enumerable: true, writable: false, value: '\n' },
  devNull: { __proto__: null, configurable: true, enumerable: true, writable: false, value: '/dev/null' },
});
