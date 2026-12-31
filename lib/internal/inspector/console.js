'use strict';
// Calls of the global console, as clients hear of them, and inspector.console, whose calls only they see.
const { inspector, globalConsole } = require('internal/console');
const agent = require('internal/inspector/agent');
const hooks = require('internal/inspector/hooks');

const types = { __proto__: null, log: 'log', info: 'info', debug: 'debug', warn: 'warning', error: 'error', dir: 'dir', dirxml: 'dirxml', table: 'table', trace: 'trace', assert: 'assert', clear: 'clear', group: 'startGroup', groupCollapsed: 'startGroupCollapsed', groupEnd: 'endGroup', profile: 'profile', profileEnd: 'profileEnd', count: 'count', timeEnd: 'timeEnd', timeLog: 'log' };
const withDefault = new Set(['assert', 'trace', 'clear', 'group', 'groupCollapsed', 'groupEnd']);

/** What was logged, for clients that come later. */
let messages = [];
const kMaxMessages = 1000;
const counts = new Map(), times = new Map();

/** What a client does while it is told of a call is not told again. */
let telling = false;
function report(method, args, until) {
  if (telling) return;
  telling = true;
  try { tellAll(method, args, until); } finally { telling = false; }
}
function tellAll(method, args, until) {
  const type = types[method];
  if (method === 'assert') { if (args[0]) return; args = args.slice(1); }
  const label = () => `${args[0] === undefined ? 'default' : args[0]}`;
  switch (method) {
    case 'count': { const n = (counts.get(label()) ?? 0) + 1; counts.set(label(), n); args = [`${label()}: ${n}`]; break; }
    case 'countReset': if (!counts.delete(label())) warn(`Count for '${label()}' does not exist`, until); return;
    case 'time': if (times.has(label())) warn(`Timer '${label()}' already exists`, until); else times.set(label(), sys.hrtime()); return;
    case 'timeEnd': case 'timeLog': {
      const start = times.get(label());
      if (start === undefined) { warn(`Timer '${label()}' does not exist`, until); return; }
      const text = `${label()}: ${(sys.hrtime() - start) / 1e6} ms`;
      if (method === 'timeEnd') times.delete(label());
      args = [text, ...args.slice(1)];
      break;
    }
    case 'timeStamp': case 'context': case 'createTask': return;
    case 'profile': case 'profileEnd': require('internal/inspector/profiler').consoleProfile(method === 'profile', args[0]); return;
    case 'clear': messages = []; break;
    default: break;
  }
  if (args.length === 0) {
    if (!withDefault.has(method)) return;
    args = [`console.${method}`];
  }
  if (/^(?:log|info|debug|warn|error|trace|assert|group|groupCollapsed)$/.test(method)) args = converted(args);
  tellOf(type, args, until);
}
const tellOf = (type, args, until) => add({ type, args, timestamp: performance.timeOrigin + performance.now(), callFrames: agent.stackOf(until) });
const warn = (text, until) => tellOf('warning', [text], until);
/** What `%s`, `%d`, `%i` and `%f` ask for is turned into that. */
function converted(args) {
  const [first] = args;
  if (args.length < 2 || typeof first !== 'string' || !first.includes('%')) return args;
  args = [...args];
  let at = 1;
  for (let i = first.indexOf('%'); i !== -1 && at < args.length; i = first.indexOf('%', i + 1)) {
    const kind = first[++i], v = args[at];
    if (kind === 's') args[at++] = String(v);
    else if (kind === 'd' || kind === 'i') args[at++] = typeof v === 'symbol' ? NaN : parseInt(v, 10);
    else if (kind === 'f') args[at++] = typeof v === 'symbol' ? NaN : parseFloat(v);
    else if (kind === 'c' || kind === 'o' || kind === 'O' || kind === '_') at++;
  }
  return args;
}
function add(message) {
  messages.push(message);
  if (messages.length > kMaxMessages) messages.shift();
  for (const s of agent.sessions) {
    if (s.consoleEnabled) tellText(s, message);
    if (s.runtimeEnabled) tell(s, message);
  }
}
/** The old way to tell of a message, in the domain Console: as a text. */
function tellText(session, { type, args, exception, callFrames: [frame] = [] }) {
  if (exception !== undefined) return;
  const level = { __proto__: null, assert: 'error', error: 'error', warning: 'warning', info: 'info', debug: 'debug' }[type] ?? 'log';
  const word = (v) => { try { return typeof v === 'object' && v !== null && Array.isArray(v) ? v.join() : String(v); } catch { return ''; } };
  session.notify('Console.messageAdded', { message: { source: 'console-api', level, text: args.map(word).join(' '), ...(frame && { url: agent.scriptOf(frame.scriptId)?.name ?? frame.url, line: frame.lineNumber + 1, column: frame.columnNumber + 1 }) } });
}
function tell(session, message) {
  if (message.exception !== undefined) { session.notify('Runtime.exceptionThrown', { timestamp: message.timestamp, exceptionDetails: message.exception(session) }); return; }
  const isTable = message.type === 'table' && typeof message.args[0] === 'object' && message.args[0] !== null;
  const args = isTable ? [session.objects.wrap(message.args[0], 1, { group: 'console', preview: true, columns: message.args[1] ?? null })] :
    message.args.map((v) => session.objects.wrap(v, 1, { group: 'console', preview: true }));
  session.notify('Runtime.consoleAPICalled', { type: message.type, args, executionContextId: 1, timestamp: message.timestamp, stackTrace: { callFrames: message.callFrames } });
}

function listen() { inspector.report ??= report; hooks.uncaught ??= (err, text) => { require('internal/inspector/runtime').uncaught(err, text); }; }
/** Tells a client that has just enabled its Runtime domain what was logged before. */
const replay = (session) => { for (const m of messages.slice()) tell(session, m); };
const discard = () => { messages = []; };
/** The domain Console of the protocol. */
const commands = {
  enable() { if (this.consoleEnabled) return; listen(); this.consoleEnabled = true; for (const m of messages.slice()) tellText(this, m); },
  disable() { this.consoleEnabled = false; }, clearMessages() {},
};

const own = { __proto__: {} };
for (const method of ['debug', 'error', 'info', 'log', 'warn', 'dir', 'dirxml', 'table', 'trace', 'group', 'groupCollapsed', 'groupEnd', 'clear', 'count', 'countReset', 'assert', 'profile', 'profileEnd', 'time', 'timeLog', 'timeEnd', 'timeStamp', 'context']) {
  // the last ones do nothing but tell clients, in the global console too: they are the same functions
  own[method] = /^(?:profile|timeStamp|context)/.test(method) ? globalConsole[method] : { [method](...args) { listen(); report(method, args, own[method]); } }[method];
}
Object.defineProperty(own, Symbol.toStringTag, { __proto__: null, value: 'console', configurable: true });

module.exports = { listen, add, replay, discard, commands, console: own };
