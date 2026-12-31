'use strict';
// Diagnostic reports: process.report, and the reports written on signals, uncaught errors, a full
// heap and --process-timeout. The native stack stays empty: bode has nothing to name its frames.
const { getOption } = require('internal/options');
const { validateBoolean, validateObject, validateSignalName, validateString } = require('internal/validators');
const { codes: { ERR_ACCESS_DENIED, ERR_SYNTHETIC } } = require('internal/errors');
const loop = require('internal/loop');
const { address: decode } = require('internal/stream_handle');

const settings = {
  directory: getOption('--report-dir') || '', filename: getOption('--report-filename') || '', signal: getOption('--report-signal') || 'SIGUSR2',
  compact: Boolean(getOption('--report-compact')), excludeNetwork: Boolean(getOption('--report-exclude-network')), excludeEnv: Boolean(getOption('--report-exclude-env')),
  reportOnFatalError: Boolean(getOption('--report-on-fatalerror')), reportOnSignal: Boolean(getOption('--report-on-signal')), reportOnUncaughtException: Boolean(getOption('--report-uncaught-exception')),
};
let chosen = false; // whether the program has said where reports go, and not the one who started it
const read = (path) => { const text = sys.readFileText(path); return typeof text === 'string' ? text : ''; };

// ---- sections

function threadId() { return process._isWorker ? require('internal/worker').state.threadId : 0; }
function header(event, trigger, filename, when, thread) {
  const os = require('os'), glibc = /^glibc ([\d.]+)/.exec(sys.uname()[5])?.[1];
  const networkInterfaces = [];
  if (!settings.excludeNetwork) {
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const { internal, mac, address, netmask, family, scopeid } of list) networkInterfaces.push({ name, internal, mac, address, netmask, family, ...(family === 'IPv6' ? { scopeid } : undefined) });
    }
    networkInterfaces.sort((a, b) => a.family.localeCompare(b.family));
  }
  return {
    reportVersion: 5, event, trigger, filename, dumpEventTime: new Date(when - when.getTimezoneOffset() * 60000).toISOString().replace(/\.\d+Z$/, 'Z') /* local time, as Node has it */, dumpEventTimeStamp: `${when.getTime()}`, processId: process.pid, threadId: thread, cwd: process.cwd(),
    commandLine: read('/proc/self/cmdline').split('\0').slice(0, -1), nodejsVersion: process.version, ...(glibc ? { glibcVersionRuntime: glibc } : undefined),
    wordSize: 64, arch: process.arch, platform: process.platform, componentVersions: { ...process.versions }, release: { ...process.release },
    osName: os.type(), osRelease: os.release(), osVersion: os.version(), osMachine: os.machine(), cpus: os.cpus().map(({ model, speed, times: { user, nice, sys: system, idle, irq } }) => ({ model, speed, user, nice, sys: system, idle, irq })),
    ...(settings.excludeNetwork ? undefined : { networkInterfaces }), host: os.hostname(),
  };
}
const asText = (v) => { try { return String(v); } catch { return undefined; } };
/** What is known of an error: `error` is what was thrown, or undefined when there is none. */
function javascriptStack(error) {
  const none = { message: 'No stack.', stack: ['Unavailable.'], errorProperties: {} };
  if (error === undefined) return none;
  if (error === null || (typeof error !== 'object' && typeof error !== 'function')) return { message: asText(error), errorProperties: {} };
  let stack;
  try { ({ stack } = error); } catch { /* as if it had none */ }
  const errorProperties = {};
  let keys = [];
  try { keys = Object.keys(error); } catch { /* a proxy that objects */ }
  for (const k of keys) {
    if (/^(0|[1-9]\d*)$/.test(k) || k === 'stack' || k === 'message') continue; // (those two are there already)
    let value;
    try { value = `${error[k]}`; } catch { continue; }
    errorProperties[k] = value;
  }
  if (typeof stack !== 'string' || stack === '') return { ...none, errorProperties };
  const [message, ...lines] = stack.split('\n').map((l) => l.trim());
  return { message, ...(lines.length > 0 ? { stack: lines } : undefined), errorProperties };
}
/** The calls that led to `fn`, as an error; undefined when nothing of the program runs. */
function stackBelow(fn) {
  const err = new ERR_SYNTHETIC();
  Error.captureStackTrace(err, fn);
  return err.stack.includes('\n') ? err : undefined;
}
function javascriptHeap() {
  const v8 = require('v8'), h = v8.getHeapStatistics(), heapSpaces = {};
  for (const s of v8.getHeapSpaceStatistics()) heapSpaces[s.space_name] = { memorySize: s.space_size, committedMemory: s.physical_space_size, capacity: s.space_used_size + s.space_available_size, used: s.space_used_size, available: s.space_available_size };
  return {
    totalMemory: h.total_heap_size, executableMemory: h.total_heap_size_executable, totalCommittedMemory: h.total_physical_size, availableMemory: h.total_available_size,
    totalGlobalHandlesMemory: h.total_global_handles_size, usedGlobalHandlesMemory: h.used_global_handles_size, usedMemory: h.used_heap_size, memoryLimit: h.heap_size_limit,
    mallocedMemory: h.malloced_memory, externalMemory: h.external_memory, peakMallocedMemory: h.peak_malloced_memory, nativeContextCount: h.number_of_native_contexts,
    detachedContextCount: h.number_of_detached_contexts, doesZapGarbage: h.does_zap_garbage, heapSpaces,
  };
}
/** What the main thread alone has used. */
function threadUsage() {
  const u = sys.rusage(1), up = Math.max(process.uptime(), 1e-3), { user, system } = process.threadCpuUsage(), a = user / 1e6, b = system / 1e6;
  return { userCpuSeconds: a, kernelCpuSeconds: b, cpuConsumptionPercent: (a + b) / up * 100, userCpuConsumptionPercent: a / up * 100, kernelCpuConsumptionPercent: b / up * 100, fsActivity: { reads: u[11], writes: u[12] } };
}
function resourceUsage() {
  const os = require('os'), u = process.resourceUsage(), up = Math.max(process.uptime(), 1e-3), user = u.userCPUTime / 1e6, kernel = u.systemCPUTime / 1e6;
  const constrained = process.constrainedMemory();
  return {
    free_memory: os.freemem(), total_memory: os.totalmem(), rss: process.memoryUsage.rss(), ...(constrained ? { constrained_memory: constrained } : undefined), available_memory: process.availableMemory(),
    userCpuSeconds: user, kernelCpuSeconds: kernel, cpuConsumptionPercent: (user + kernel) / up * 100, userCpuConsumptionPercent: user / up * 100, kernelCpuConsumptionPercent: kernel / up * 100,
    maxRss: u.maxRSS * 1024, pageFaults: { IORequired: u.majorPageFault, IONotRequired: u.minorPageFault }, fsActivity: { reads: u.fsRead, writes: u.fsWrite },
  };
}

// Handles have no address of their own to show; a number that stays the same for each will do.
const numbers = new WeakMap();
let lastNumber = 0;
function addressOf(handle) {
  let n = numbers.get(handle);
  if (n === undefined) numbers.set(handle, n = 0x10000 + ++lastNumber * 0x100);
  return `0x${n.toString(16).padStart(16, '0')}`;
}
/** The name /etc/hosts gives an address. Nothing else is asked, as an answer might take seconds. */
let hosts;
function hostOf(address) {
  if (hosts === undefined) {
    hosts = new Map();
    for (const line of read('/etc/hosts').split('\n')) { const [ip, name] = line.replace(/#.*/, '').trim().split(/\s+/); if (name && !hosts.has(ip)) hosts.set(ip, name); }
  }
  return hosts.get(address) ?? address;
}
function endpoint(name) {
  if (name === undefined || name === null || typeof name === 'number' || name.address === undefined) return null;
  const { address, port } = name;
  return { host: settings.excludeNetwork ? address : hostOf(address), [address.includes(':') ? 'ip6' : 'ip4']: address, port };
}
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const nameOf = (handle, peer) => attempt(() => decode(sys.sock(peer ? 6 : 5, handle.fd)));
/** The path of a local socket: what follows the two bytes of the family in its address. */
function pipePath(handle, peer) {
  const raw = sys.sock(peer ? 6 : 5, handle.fd);
  if (typeof raw === 'number') return null;
  const text = Buffer.from(raw).toString('utf8', 2);
  return text.replace(/^(\0?[^\0]*).*$/s, '$1') || null;
}
const types = {
  __proto__: null, TCPWRAP: 'tcp', TCPSERVERWRAP: 'tcp', PIPEWRAP: 'pipe', PIPESERVERWRAP: 'pipe', TTYWRAP: 'tty', UDPWRAP: 'udp', PROCESSWRAP: 'process', FSEVENTWRAP: 'fs_event', STATWATCHER: 'fs_poll',
};
function libuv() {
  const out = [], timers = require('internal/timers');
  let polls = 0;
  for (const h of loop.handles) {
    const provider = h.wrap.type, type = types[provider] ?? 'unknown', referenced = h.hasRef?.() ?? true;
    const item = { type, is_active: h.events !== 0, is_referenced: referenced, address: addressOf(h) };
    if (type === 'fs_event' || type === 'fs_poll') { item.filename = h.path; if (type === 'fs_poll' && referenced) polls++; } else if (type === 'process') item.pid = h.pid;
    else if (h.fd >= 0 && type !== 'unknown') {
      const listens = provider === 'TCPSERVERWRAP' || provider === 'PIPESERVERWRAP';
      if (type === 'tcp') { item.localEndpoint = endpoint(nameOf(h, false)); item.remoteEndpoint = listens ? null : endpoint(nameOf(h, true)); }
      if (type === 'udp') { item.localEndpoint = endpoint(nameOf(h, false)); item.remoteEndpoint = endpoint(nameOf(h, true)); }
      if (type === 'pipe') { item.localEndpoint = pipePath(h, false); item.remoteEndpoint = listens ? null : pipePath(h, true); }
      if (type !== 'tty') { item.sendBufferSize = Math.max(0, sys.sock(8, h.fd, 1, 7)); item.recvBufferSize = Math.max(0, sys.sock(8, h.fd, 1, 8)); }
      item.fd = h.fd;
      item.writeQueueSize = h.writeQueueSize ?? 0;
      if (type === 'udp') item.writeQueueCount = 0; else { item.readable = !listens; item.writable = !listens; }
    }
    out.push(item);
  }
  const next = timers.nextExpiry();
  const timer = { type: 'timer', is_active: next !== undefined, is_referenced: timers.activeCounts().timeouts > polls, address: addressOf(timers), repeat: 0 };
  if (next !== undefined) { loop.updateTime(); timer.firesInMsFromNow = next - loop.getLoopTime(); timer.expired = timer.firesInMsFromNow <= 0; }
  out.push(timer);
  out.push({ type: 'loop', is_active: loop.loopAlive(), address: addressOf(loop), loopIdleTimeSeconds: loop.metrics.idle / 1e9 });
  return out;
}
function userLimits() {
  const text = read('/proc/self/limits'), out = {};
  const wanted = {
    core_file_size_blocks: 'Max core file size', data_seg_size_bytes: 'Max data size', file_size_blocks: 'Max file size', max_locked_memory_bytes: 'Max locked memory', max_memory_size_bytes: 'Max resident set',
    open_files: 'Max open files', stack_size_bytes: 'Max stack size', cpu_time_seconds: 'Max cpu time', max_user_processes: 'Max processes', virtual_memory_bytes: 'Max address space',
  };
  const value = (v) => (v === undefined || v === 'unlimited' ? 'unlimited' : Number(v));
  for (const [key, title] of Object.entries(wanted)) {
    const m = new RegExp(`^${title}\\s+(\\S+)\\s+(\\S+)`, 'm').exec(text);
    out[key] = { soft: value(m?.[1]), hard: value(m?.[2]) };
  }
  return out;
}
const sharedObjects = () => [...new Set([...read('/proc/self/maps').matchAll(/ (\/\S*\.so[.\d]*)$/gm)].map((m) => m[1]))];

/** `thread` is null for a report that belongs to none. */
function make(event, trigger, filename, error, thread = threadId()) {
  const reports = require('internal/builtins').loaded['internal/worker'] ? require('internal/worker').reports() : [];
  return {
    header: header(event, trigger, filename, new Date(), thread), javascriptStack: javascriptStack(error), javascriptHeap: javascriptHeap(), nativeStack: [], resourceUsage: resourceUsage(), uvthreadResourceUsage: threadUsage(), libuv: libuv(), workers: reports,
    ...(settings.excludeEnv ? undefined : { environmentVariables: { ...process.env } }), userLimits: userLimits(), sharedObjects: sharedObjects(),
  };
}

// ---- writing

let sequence = 0;
function defaultName() {
  const d = new Date(), two = (n) => `${n}`.padStart(2, '0');
  return `report.${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}.${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${process.pid}.${threadId()}.${`${++sequence}`.padStart(3, '0')}.json`;
}
function writeAll(fd, text) {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length;) {
    const n = sys.write(fd, bytes, at, bytes.length - at, -1);
    if (n === -11) { sys.poll([fd, 4], 1000); continue; }
    if (n < 0) return n;
    at += n;
  }
  return 0;
}
/** Whether the permission model lets a report go to a file. On a signal it throws, as in Node. When the process ends with an error, what the options say counts. */
function mayWrite(trigger, target) {
  const permission = require('internal/process/permission');
  if (!permission.enabled) return true;
  if (trigger === 'API' || trigger === 'Signal') { permission.check('fs.write', target); return true; }
  return (trigger !== 'Exception' && !chosen) || permission.allows('fs.write', target) || permission.audit;
}
/** Writes a report; returns the name of its file, '' if there is none. */
function write(event, trigger, file, error, thread) {
  const name = file || settings.filename || defaultName();
  const text = () => `${JSON.stringify(make(event, trigger, name, error, thread), null, settings.compact ? undefined : 2)}\n`;
  if (name === 'stdout' || name === 'stderr') writeAll(name === 'stdout' ? 1 : 2, text());
  else {
    const target = settings.directory ? `${settings.directory}/${name}` : name;
    if (!mayWrite(trigger, target)) return '';
    const fd = sys.open(target, 0o1101 | 0o2000000, 0o666);
    if (fd < 0) {
      sys.rawDebug(`\nFailed to open Node.js report file: ${name}${settings.directory ? ` directory: ${settings.directory}` : ''} (errno: ${-fd})\n`);
      return '';
    }
    sys.rawDebug(`\nWriting Node.js report to file: ${name}`);
    writeAll(fd, text());
    sys.close(fd);
  }
  sys.rawDebug('\nNode.js report completed\n');
  return name;
}

// ---- process.report

const report = {
  writeReport(file, err) {
    if (typeof file === 'object' && file !== null) { err = file; file = undefined; } else if (file !== undefined) {
      validateString(file, 'file');
      file = require('internal/fs_utils').getValidatedPath(file);
    }
    const permission = require('internal/process/permission');
    if (permission.isEnabled()) {
      const name = file ?? settings.filename;
      const resource = settings.directory ? `${settings.directory}/${name || ''}` : name || process.cwd();
      if (!permission.has('fs.write', resource)) throw new ERR_ACCESS_DENIED('Access to this API has been restricted', 'FileSystemWrite', resource);
    }
    if (err === undefined) err = new ERR_SYNTHETIC(); else validateObject(err, 'err');
    return write('JavaScript API', 'API', file, err);
  },
  getReport(err) {
    if (err === undefined) err = new ERR_SYNTHETIC(); else validateObject(err, 'err');
    return JSON.parse(JSON.stringify(make('JavaScript API', 'GetReport', null, err)));
  },
  get directory() { return settings.directory; },
  set directory(v) { validateString(v, 'directory'); settings.directory = v; chosen = true; },
  get filename() { return settings.filename; },
  set filename(v) { validateString(v, 'filename'); settings.filename = v; chosen = true; },
  get compact() { return settings.compact; },
  set compact(v) { validateBoolean(v, 'compact'); settings.compact = v; },
  get excludeNetwork() { return settings.excludeNetwork; },
  set excludeNetwork(v) { validateBoolean(v, 'excludeNetwork'); settings.excludeNetwork = v; },
  get signal() { return settings.signal; },
  set signal(v) { validateSignalName(v, 'signal'); unlisten(); settings.signal = v; listen(); },
  get reportOnFatalError() { return settings.reportOnFatalError; },
  set reportOnFatalError(v) { validateBoolean(v, 'trigger'); settings.reportOnFatalError = v; watchHeap(); },
  get reportOnSignal() { return settings.reportOnSignal; },
  set reportOnSignal(v) { validateBoolean(v, 'trigger'); unlisten(); settings.reportOnSignal = v; listen(); },
  get reportOnUncaughtException() { return settings.reportOnUncaughtException; },
  set reportOnUncaughtException(v) { validateBoolean(v, 'trigger'); settings.reportOnUncaughtException = v; },
  get excludeEnv() { return settings.excludeEnv; },
  set excludeEnv(v) { validateBoolean(v, 'excludeEnv'); settings.excludeEnv = v; },
};
const onSignal = (signal) => { write(signal, 'Signal', undefined, undefined); };
function listen() { if (settings.reportOnSignal && !process._isWorker) process.on(settings.signal, onSignal); }
function unlisten() { process.removeListener(settings.signal, onSignal); }
/** Has the engine call back once when the heap is full; the process ends after that. */
function watchHeap() { require('internal/heap_limit').setReport(settings.reportOnFatalError ? () => write('Allocation failed - JavaScript heap out of memory', 'OOMError', undefined, undefined) : undefined); }

module.exports = {
  report, make, trigger: write,
  start() { listen(); if (settings.reportOnFatalError) watchHeap(); },
  uncaught(error) { if (settings.reportOnUncaughtException) write('Exception', 'Exception', undefined, error); },
  fatal: function fatal(message) { write(message, 'FatalError', undefined, stackBelow(fatal)); },
  stackBelow,
  timedOut(error) { write('Process timed out (--process-timeout)', 'ProcessTimeout', undefined, error); },
};
