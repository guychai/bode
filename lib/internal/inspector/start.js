'use strict';
// Begins the inspector as the command line has it, or later when SIGUSR1 comes; and what `process` has to do with it.
const { getOption } = require('internal/options');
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
  for (const flag of kFlags) {
    const { host, port } = parseTarget(getOption(flag));
    out.host = host ?? out.host;
    out.port = port ?? out.port;
  }
  return out;
}
const isValidPort = (port) => port === 0 || (port >= 1024 && port <= 65535);
/** What is wrong with the options, if anything. */
function problem() {
  const { port } = target();
  if (port !== undefined && !isValidPort(port)) return 'must be 0 or in range 1024 to 65535.';
  if ((getOption('--inspect-publish-uid') ?? 'stderr').split(',').some((where) => where !== 'stderr' && where !== 'http')) return '--inspect-publish-uid destination can be stderr or http';
  return undefined;
}

let port;
const server = () => require('internal/inspector/server');
const debugPort = {
  get() { return port ??= target().port ?? 9229; },
  set(value) {
    value |= 0;
    if (!isValidPort(value)) { const { codes: { ERR_OUT_OF_RANGE } } = require('internal/errors'); throw Object.assign(new ERR_OUT_OF_RANGE('port', '', value), { message: 'process.debugPort must be 0 or in range 1024 to 65535' }); }
    port = value;
  },
};

const isOn = (flag) => { const v = getOption(flag); return v !== undefined && v !== false; };
const isAllowed = () => !isOn('--permission') || isOn('--allow-inspector');
/** Before the program begins. */
function begin() {
  if (!isAllowed()) return;
  const [, inspect, wait, brk, brkNode] = kFlags.map(isOn);
  watchSignal();
  if (!inspect && !wait && !brk && !brkNode) return;
  server().open(debugPort.get(), target().host);
  if (wait || brk || brkNode) require('internal/inspector/agent').waitForDebugger();
  if (brkNode) { require('internal/inspector/agent').state.pausesInLibrary = true; pauseHere(); }
  if (brk) hooks.beforeMain = pauseHere;
}
/** The same for a worker, whose clients come through its parent. */
function beginThread({ inspect, doEval }) {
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
  hooks.beforeMain = undefined;
  require('internal/inspector/debugger').pauseSoon('Break on start');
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
    if (sys.read(fd, info, 0, 128, -1) === 128) server().open(debugPort.get(), target().host);
  }, false);
  hooks.signalTaken = stop;
}

/** process._debugProcess(): opens the inspector of another process. */
function debugProcess(pid) {
  const failed = sys.kill(pid, SIGUSR1);
  if (failed < 0) throw new (require('internal/errors').ErrnoException)(failed, 'kill');
}
const debugEnd = () => { if (require.loaded['internal/inspector/server']) server().close(); };

module.exports = { begin, beginThread, target, problem, debugPort, debugProcess, debugEnd, isValidPort };
