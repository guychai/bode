'use strict';
// Begins the inspector as the command line has it, or later when SIGUSR1 comes; and what `process` has to do with it.
const { getOption, inOrder } = require('internal/options');
const hooks = require('internal/inspector/hooks');

const kFlags = ['--inspect-port', '--inspect', '--inspect-wait', '--inspect-brk', '--inspect-brk-node'];
const SIGUSR1 = 10;

/** { host, port } of [host:]port. */
function parseTarget(text) {
  if (typeof text !== 'string' || text === '') return {};
  if (/^\d+$/.test(text)) return { port: Number(text) };
  const [, host, port] = /^(\[[^\]]*\]|[^:]*|[^[]*:[^[]*:.*?)(?::(\d+))?$/.exec(text) ?? [, text];
  return { host: host.replace(/^\[|\]$/g, '') || undefined, port: port === undefined ? undefined : Number(port) };
}
/** Where to listen, from all options that say so. */
function target() {
  const out = { host: undefined, port: undefined };
  for (const flag of inOrder(kFlags)) {
    const { host, port } = parseTarget(getOption(flag));
    out.host = host ?? out.host;
    out.port = port ?? out.port;
  }
  return out;
}
const isValidPort = (port) => port === 0 || (port >= 1024 && port <= 65535);
/** All that is wrong with the options. */
function problems() {
  const { port } = target(), wrong = [];
  if (port !== undefined && !isValidPort(port)) wrong.push('must be 0 or in range 1024 to 65535.');
  if ((getOption('--inspect-publish-uid') ?? 'stderr').split(',').some((where) => where !== 'stderr' && where !== 'http')) wrong.push('--inspect-publish-uid destination can be stderr or http');
  return wrong;
}

let port;
const server = () => require('internal/inspector/server');
const debugPort = {
  get() { return port ??= target().port ?? 9229; },
  set(value) {
    value |= 0;
    if (!isValidPort(value)) throw Object.assign(new RangeError('process.debugPort must be 0 or in range 1024 to 65535'), { code: 'ERR_OUT_OF_RANGE' });
    port = value;
  },
};

const isOn = (flag) => { const v = getOption(flag); return v !== undefined && v !== false; };
const isAllowed = () => !isOn('--permission') || isOn('--allow-inspector');
/** Whether this process only starts others: those are what a debugger is for. */
const isParent = () => isOn('--watch') || (isOn('--test') && getOption('--test-isolation') !== 'none') || (isOn('--bench') && getOption('--bench-isolation') !== 'none');
/** Before the program begins. */
function begin() {
  const [, inspect, wait, brk, brkNode] = kFlags.map(isOn), wanted = inspect || wait || brk || brkNode;
  if (!isAllowed()) {
    if (wanted) try { require('internal/process/permission').check('inspector', 'StartIoThread'); } catch (err) { require('internal/process/task_queues').triggerUncaughtException(err, false); }
    return;
  }
  watchSignal();
  if (!wanted || isParent()) return;
  sys.debugStep(0, true);
  server().open(debugPort.get(), target().host);
  if (wait || brk || brkNode) require('internal/inspector/agent').waitForDebugger();
  if (brkNode) { require('internal/inspector/debugger').pauseInLibrary(true); pauseHere(); }
  if (brk || brkNode) hooks.beforeMain = pauseHere;
}
/** The same for a worker, whose clients come through its parent. */
function beginThread(init) { try { waitAtStart(init); } finally { if (init.inspect?.ports.length > 0) require('internal/inspector/agent').deafen(false); } }
function waitAtStart({ inspect, doEval }) {
  if (!isAllowed()) return;
  const waits = inspect?.waits === true, brk = waits || isOn('--inspect-brk');
  if (!brk && !isOn('--inspect-wait')) return;
  const agent = require('internal/inspector/agent'), { controlSource } = require('internal/worker').state;
  agent.state.sources.add(controlSource);
  agent.waitForDebugger();
  agent.state.sources.delete(controlSource);
  if (brk && doEval !== 'classic') hooks.beforeMain = pauseHere;
}
function pauseHere() {
  const { pauseSoon, pauseInLibrary } = require('internal/inspector/debugger');
  if (hooks.beforeMain !== undefined) pauseInLibrary(false);
  hooks.beforeMain = undefined;
  pauseSoon('Break on start');
}
/** SIGUSR1 opens the inspector, unless the program listens to that signal itself. */
function watchSignal() {
  if (isOn('--disable-sigusr1')) return;
  const loop = require('internal/loop');
  let fd = sys.watchSignal(SIGUSR1);
  if (fd < 0) return;
  const stop = () => { if (fd < 0) return; loop.unwatchFd(fd); sys.unwatchSignal(SIGUSR1, fd); fd = -1; hooks.signalTaken = undefined; };
  loop.watchFd(fd, 1, () => {
    const info = new Uint8Array(128);
    if (sys.read(fd, info, 0, 128, -1) !== 128 || isParent()) return;
    if (getOption('--process-timeout')) sys.rawDebug(`(node:${process.pid}) Warning: Ignoring the request to activate the inspector because --process-timeout is used.\n`);
    else server().open(debugPort.get(), target().host);
  }, false);
  loop.pollSeldom(fd);
  hooks.signalTaken = stop;
}

/** process._debugProcess(): opens the inspector of another process. */
function debugProcess(pid) {
  const failed = sys.kill(pid, SIGUSR1);
  if (failed < 0) throw new (require('internal/errors').ErrnoException)(failed, 'kill');
}
const debugEnd = () => { if (require.loaded['internal/inspector/server']) server().close(); };

require('internal/moment').holds({ renew() { port = hooks.beforeMain = hooks.signalTaken = undefined; } });
module.exports = {
  begin, beginThread, target, problems, debugPort, debugProcess, debugEnd, isValidPort };
