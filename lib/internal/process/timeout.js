'use strict';
// --process-timeout: ends the process after a while and says what it was doing. When this code does not get to
// run in time, or exiting takes too long, a thread ends the process (src/node_watchdog.blood).
const loop = require('internal/loop');

const kExitCode = 124;
const kHandling = 2, kStopping = 3; // phases, as the thread knows them
const kAnswerMs = 2000, kExitMs = 5000;
let limit, header, expired = false;

function describe(handle) {
  const name = loop.nameOf(handle.wrap), details = [];
  const at = (a) => (a === undefined || a === null || typeof a === 'number' || a.address === undefined ? undefined : a.address.includes(':') ? `[${a.address}]:${a.port}` : `${a.address}:${a.port}`);
  if (handle.poll) return 'libuv handle (poll)';
  try {
    if (name === 'TCPServerWrap') details.push(`listening on ${at(handle.getsockname())}`);
    else if (name === 'TCPSocketWrap') { const to = at(handle.getpeername()); if (to) details.push(`${at(handle.getsockname())} -> ${to}`); } else if (name === 'ProcessWrap') details.push(`pid ${handle.pid}`);
    else if (name === 'UDPWrap') details.push(`bound to ${at(handle.address())}`);
    else if (handle.path !== undefined) details.push(`watching ${handle.path}`);
  } catch { /* the name has to do */ }
  if (handle.fd >= 0 && /^(TCP|Pipe|TTY|UDP)/.test(name)) details.push(`fd ${handle.fd}`);
  return details.length > 0 ? `${name} (${details.join(', ')})` : name;
}
/** What keeps the loop alive, one line for each, alike ones counted. */
function resources() {
  const lines = [], described = [...loop.requests].map((r) => loop.nameOf(r));
  for (const h of loop.activeHandlesOf()) if (!h.isStream || h.reading || h.busy) described.push(describe(h)); // a stream that nobody reads or writes waits for nothing
  const { timeouts, immediates } = require('internal/timers').activeCounts(), next = require('internal/timers').nextExpiry();
  loop.updateTime();
  for (let i = 0; i < timeouts; i++) described.push(next === undefined ? 'Timeout' : `Timeout (next due in ${Math.max(0, next - loop.getLoopTime())}ms)`);
  for (let i = 0; i < immediates; i++) described.push('Immediate');
  if (require('internal/builtins').loaded['internal/worker']) for (const w of require('internal/worker').activeWorkers?.() ?? []) described.push(`Worker (thread ${w.id}${w.name ? `, name '${w.name}'` : ''})`);
  for (const line of new Set(described)) { const n = described.filter((d) => d === line).length; lines.push(n > 1 ? `${line} x${n}` : line); }
  return lines;
}
function expire(running) {
  if (expired) return; // the alarm rings while this waits for threads
  expired = true;
  sys.watchdogPhase(kHandling);
  let error, out = header;
  const stack = { stack: '' };
  Error.captureStackTrace(stack, expireWhileRunning);
  // the event loop itself is not the program; functions go by their own names here, without those of their objects
  if (running && /^ {4}at (?!.*node:internal\/)/m.test(stack.stack)) {
    error = { stack: `ProcessTimeout\n${stack.stack.split('\n').filter((l) => l.startsWith('    at ')).join('\n')}` };
    out += `Main thread was executing JavaScript:${stack.stack.split('\n').filter((l) => l.startsWith('    at ') && !l.includes('node:internal/') && !l.endsWith('(<anonymous>)')).map((l) => `\n${l.replace(/^( {4}at )\S*?([^.\s]+)(?: \[as [^\]]+\])? \(/, '$1$2 (')}`).join('')}\n`;
  } else out += 'Main thread was not executing JavaScript.\n';
  const lines = resources();
  out += lines.length > 0 ? `Resources keeping the event loop alive:\n${lines.map((l) => `    ${l}\n`).join('')}` : 'No resources keeping the event loop alive were found.\n';
  sys.rawDebug(out);
  if (require('internal/options').getOption('--report-on-process-timeout')) require('internal/process/report').timedOut(error);
  loop.endThreads();
  sys.exit(kExitCode);
}
function expireWhileRunning() { expire(true); }

module.exports = {
  /** Starts the clock; `ms` counts from the start of the process, and `text` is how the user wrote it. */
  start(ms, text) {
    ms = Math.max(1, Math.ceil(ms - process.uptime() * 1000));
    limit = sys.now() + ms;
    header = `(node:${process.pid}) Process timed out after ${text} (--process-timeout). Exiting with code ${kExitCode}.\n`;
    sys.watchdogStart(ms,
      `${header}The main thread did not respond within ${kAnswerMs}ms. It is likely blocked in a synchronous native operation, e.g. child_process.execSync() or a native addon, so no JavaScript stack or resource information is available.\n`,
      `(node:${process.pid}) The process did not finish exiting within ${kExitMs}ms after --process-timeout expired. Forcing exit.\n`,
      `${header}The process did not finish exiting after the event loop had stopped.\n`);
    require('internal/alarm').setAlarm('timeout', ms, expireWhileRunning);
  },
  /** The event loop has ended: from here on only exiting can take long. */
  stopping() { sys.watchdogPhase(kStopping); },
  /** Milliseconds left, for the poll phase; does not return once they are over. */
  remaining() {
    const left = limit - sys.now();
    if (left <= 0) expire(false);
    return Math.ceil(left);
  },
};
