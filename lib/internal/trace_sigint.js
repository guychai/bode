'use strict';
// util.setTraceSigInt() and --trace-sigint: Ctrl+C prints what was running before it ends the process.
const { signals } = require('internal/constants').os;
const loop = require('internal/loop');
let fd = -1;

function interrupted(idle) {
  // This took the signal; listeners get it all the same, and then nothing is printed.
  if (process.listenerCount('SIGINT') > 0) { loop.queueNative(() => process.emit('SIGINT', 'SIGINT', signals.SIGINT)); return; }
  let out = 'KEYBOARD_INTERRUPT: Script execution was interrupted by `SIGINT`\n';
  if (!idle) {
    const at = {};
    Error.captureStackTrace(at, whileRunning);
    // (the event loop is no JavaScript in Node: in there, nothing was running)
    const lines = at.stack.split('\n').slice(1);
    if (!lines.every((l) => l.includes('node:internal/loop:'))) out += `${lines.join('\n')}\n`;
  }
  sys.rawDebug(out);
  setTraceSigInt(false);
  process.kill(process.pid, 'SIGINT');
}
function whileRunning() { interrupted(false); }

function setTraceSigInt(enable) {
  if (process._isWorker) throw new (require('internal/errors').codes.ERR_WORKER_UNSUPPORTED_OPERATION)('Calling util.setTraceSigInt');
  if (Boolean(enable) === fd >= 0) return;
  if (enable) {
    fd = sys.watchSignal(signals.SIGINT);
    const buf = new Uint8Array(128);
    loop.watchFd(fd, 1, () => { if (sys.read(fd, buf, 0, 128, -1) === 128) interrupted(true); }, false, true);
    sys.traceSigint(fd, whileRunning);
  } else {
    loop.unwatchFd(fd);
    sys.traceSigint(-1);
    sys.unwatchSignal(signals.SIGINT, fd);
    fd = -1;
  }
}
module.exports = { setTraceSigInt };
