'use strict';
const { codes: { ERR_SYSTEM_ERROR } } = require('internal/errors');
const systemError = (errno, syscall) => { const [code, message] = require('util').getSystemErrorMap().get(errno); return new ERR_SYSTEM_ERROR({ code, message, errno, syscall }); };
const { validateInt32 } = require('internal/validators');
const kConstants = require('internal/constants').os;
const { fixedValues } = require('internal/util');
const uname = () => sys.uname(); // [sysname, nodename, release, version, machine, libc version]
const prim = (fn) => { fn[Symbol.toPrimitive] = () => fn(); return fn; };
const read = (p) => { const t = sys.readFileText(p); return typeof t === 'string' ? t : ''; };

function cpus() {
  const out = [];
  const models = [...read('/proc/cpuinfo').matchAll(/^model name\s*:\s*(.*)$/gm)].map((m) => m[1]);
  for (const m of read('/proc/stat').matchAll(/^cpu(\d+) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)/gm)) {
    const i = +m[1];
    out.push({ model: models[i] ?? 'unknown', speed: Math.floor(read(`/sys/devices/system/cpu/cpu${i}/cpufreq/scaling_cur_freq`) / 1000), times: { user: +m[2] * 10, nice: +m[3] * 10, sys: +m[4] * 10, idle: +m[5] * 10, irq: +m[7] * 10 } });
  }
  return out;
}
function networkInterfaces() {
  const { interfaceAddresses, addressText, AF_INET6 } = require('internal/machine'), out = {};
  for (const { name, internal, address: a, netmask: m, mac } of interfaceAddresses()) {
    const address = addressText(a), v6 = a[0] === AF_INET6;
    const bits = (v6 ? m.slice(8, 24) : m.slice(4, 8)).map((b) => b.toString(2).padStart(8, '0')).join('');
    const info = { address, netmask: addressText(m), family: v6 ? 'IPv6' : 'IPv4', mac: mac.map((b) => b.toString(16).padStart(2, '0')).join(':'), internal, cidr: bits.includes('01') ? null : `${address}/${bits.lastIndexOf('1') + 1}` };
    if (v6) info.scopeid = a[24] + a[25] * 0x100 + a[26] * 0x10000 + a[27] * 0x1000000;
    (out[name] ??= []).push(info);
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
// functions have the names that Node's have
module.exports = {
  arch: prim(function arch() { return process.arch; }),
  availableParallelism: prim(() => { return require('internal/machine').processors(); }),
  cpus,
  endianness: prim(function endianness() { return 'LE'; }),
  freemem: prim(() => { const m = /^MemAvailable:\s*(\d+)/m.exec(read('/proc/meminfo')); return m ? m[1] * 1024 : sys.sysinfo()[5]; }),
  getPriority(pid) { if (pid === undefined) pid = 0; else validateInt32(pid, 'pid'); const f = read(`/proc/${pid === 0 ? 'self' : pid}/stat`).replace(/^.*\) /, '').split(' '); if (f.length < 17) throw systemError(-3, 'uv_os_getpriority'); return +f[16]; },
  homedir: prim(function wrappedFn() { return process.env.HOME || passwd(sys.ids()[2])?.[5] || '/'; }),
  hostname: prim(function wrappedFn() { return uname()[1]; }),
  loadavg() { return sys.sysinfo().slice(1, 4); },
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
