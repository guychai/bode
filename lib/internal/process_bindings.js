'use strict';
// What process.binding() gives, of Node's native bindings: those that programs have come to use, made of the public
// modules. The functions and classes of a binding that nothing outside of Node can do much with are left out.

/** A function of `fs` as its binding has it: options are ignored, and with a context the error goes there. */
const direct = (fn, length) => (...args) => {
  const ctx = args[length + 1];
  if (args[length] === undefined && ctx !== null && typeof ctx === 'object') {
    try { return fn(...args.slice(0, length)); } catch (err) { ctx.errno = err.errno; ctx.code = err.code; ctx.syscall = err.syscall; return undefined; }
  }
  return fn(...args.slice(0, length));
};

const bindings = {
  __proto__: null,
  buffer() {
    const { Buffer, constants, isAscii, isUtf8, atob, btoa } = require('buffer'), proto = Buffer.prototype;
    const swap = (name) => (buffer) => Reflect.apply(proto[name], buffer, []);
    const slices = ['asciiSlice', 'base64Slice', 'base64urlSlice', 'latin1Slice', 'hexSlice', 'ucs2Slice', 'utf8Slice', 'base64Write', 'base64urlWrite', 'hexWrite', 'ucs2Write'];
    return {
      atob, btoa, isAscii, isUtf8, byteLengthUtf8: (string) => Buffer.byteLength(string), compare: (a, b) => Buffer.compare(a, b),
      copy(source, target, targetStart, sourceStart, length) { target.set(source.subarray(sourceStart, sourceStart + length), targetStart); return length; },
      swap16: swap('swap16'), swap32: swap('swap32'), swap64: swap('swap64'),
      kMaxLength: constants.MAX_LENGTH, kStringMaxLength: constants.MAX_STRING_LENGTH, ...Object.fromEntries(slices.map((name) => [name, proto[name]])),
    };
  },
  config: () => ({
    isDebugBuild: false, openSSLIsBoringSSL: false, hasOpenSSL: true, fipsMode: false, hasIntl: true, hasTracing: true, hasNodeOptions: true, hasInspector: process.features.inspector,
    noBrowserGlobals: false, bits: 64, getDefaultLocale: () => new Intl.NumberFormat().resolvedOptions().locale,
  }),
  contextify() {
    const vm = require('vm');
    return { ContextifyScript: vm.Script, makeContext: vm.createContext, measureMemory: vm.measureMemory, constants: { measureMemory: { mode: { SUMMARY: 0, DETAILED: 1 }, execution: { DEFAULT: 0, EAGER: 1 } } } };
  },
  fs() {
    const fs = require('fs');
    const lengths = {
      access: 2, close: 1, open: 3, read: 5, fdatasync: 1, fsync: 1, rename: 2, ftruncate: 2, rmdir: 1, stat: 1, lstat: 1, fstat: 1, link: 2, readlink: 1, unlink: 1, copyFile: 3, chmod: 2, fchmod: 2,
      chown: 3, fchown: 3, lchown: 3, utimes: 3, futimes: 3, lutimes: 3, readdir: 1, mkdir: 2, realpath: 1,
    };
    const binding = {
      existsSync: fs.existsSync, readFileUtf8: (path) => fs.readFileSync(path, 'utf8'),
      writeBuffer: direct(fs.writeSync, 5), writeString: direct(fs.writeSync, 4), symlink: direct((target, path) => fs.symlinkSync(target, path), 3),
      /** 0 for a file, 1 for a folder, negative for neither. */
      internalModuleStat(...args) {
        const stat = fs.statSync(typeof args[0] === 'string' ? args[0] : args[1], { throwIfNoEntry: false });
        return stat === undefined ? -2 : stat.isDirectory() ? 1 : 0;
      },
    };
    for (const [name, length] of Object.entries(lengths)) binding[name] = direct(fs[`${name}Sync`], length);
    return binding;
  },
  fs_event_wrap: () => ({ FSEvent: require('internal/fs/watchers').FSEvent }),
  icu() {
    const { transcode } = require('buffer'), { getStringWidth } = require('internal/inspect');
    return { transcode, getStringWidth, hasConverter(name) { try { return Boolean(new TextDecoder(name)); } catch { return false; } } };
  },
  js_stream: () => ({ JSStream: require('internal/js_stream_socket') }),
  natives() {
    const natives = {};
    for (const id of require('internal/builtins').names) natives[id] = sys.compileBuiltin(id);
    return natives;
  },
  os() {
    const os = require('os');
    return {
      getHostname: os.hostname, getUptime: os.uptime, getTotalMem: os.totalmem, getFreeMem: os.freemem, getHomeDirectory: os.homedir, getUserInfo: os.userInfo, setPriority: os.setPriority, getPriority: os.getPriority,
      getAvailableParallelism: os.availableParallelism, getLoadAvg(out) { out.set(os.loadavg()); }, getOSInformation: () => [os.type(), os.version(), os.release(), os.machine()], isBigEndian: os.endianness() === 'BE',
      getCPUs: () => os.cpus().flatMap(({ model, speed, times }) => [model, speed, times.user, times.nice, times.sys, times.idle, times.irq]),
      getInterfaceAddresses: () => Object.entries(os.networkInterfaces()).flatMap(([name, all]) => all.flatMap((a) => [name, a.address, a.netmask, a.family, a.mac, a.internal, a.scopeid ?? -1])),
    };
  },
  pipe_wrap: () => ({
    /** Made without a descriptor, which open() gives it. */
    Pipe: class Pipe extends require('internal/stream_handle').StreamHandle {
      constructor() { super(-1, 'pipe'); }
      open(fd) { this.fd = fd; if (fd > 2) sys.nonblock(fd, true); return 0; }
    },
    constants: { __proto__: null, SOCKET: 0, SERVER: 1, IPC: 2, UV_READABLE: 1, UV_WRITABLE: 2 },
  }),
  process_wrap: () => ({ Process: require('internal/child_process').ChildProcess }),
  spawn_sync: () => ({ spawn: require('internal/child_process').spawnSync }),
  stream_wrap() { const { Request, StreamHandle } = require('internal/stream_handle'); return { ShutdownWrap: Request, WriteWrap: Request, LibuvStreamWrap: StreamHandle }; },
  tty_wrap: () => ({ TTY: require('tty').ReadStream, isTTY: require('tty').isatty }),
  udp_wrap: () => ({ UDP: require('internal/udp_handle').UdpHandle, constants: { __proto__: null, UV_UDP_IPV6ONLY: 1, UV_UDP_REUSEADDR: 4, UV_UDP_REUSEPORT: 8 } }),
  util() {
    const { types } = require('util');
    const names = ['isArrayBuffer', 'isArrayBufferView', 'isAsyncFunction', 'isDataView', 'isDate', 'isExternal', 'isMap', 'isMapIterator', 'isNativeError', 'isPromise', 'isRegExp', 'isSet', 'isSetIterator', 'isTypedArray', 'isUint8Array', 'isAnyArrayBuffer'];
    return Object.fromEntries(names.map((name) => [name, types[name]]));
  },
  zlib: () => ({ ...require('internal/zlib_handle'), crc32: require('zlib').crc32, ZLIB_VERSION: process.versions.zlib }),
};
for (const name of ['cares_wrap', 'constants', 'inspector', 'tcp_wrap', 'tls_wrap', 'uv']) bindings[name] = () => require('internal/bindings').internalBinding(name);

const loaded = { __proto__: null };
module.exports = function binding(name) {
  name = String(name);
  if (bindings[name] === undefined) throw Object.assign(new Error(`No such module: ${name}`), { code: 'ERR_INVALID_MODULE' });
  return loaded[name] ??= bindings[name]();
};
