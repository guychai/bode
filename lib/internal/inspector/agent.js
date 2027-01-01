'use strict';
// The inspector in this thread: its sessions, contexts and scripts, and what they share. The engine's side is
// src/debug.blood and src/node_inspector.blood; docs/ARCHITECTURE.md, "Inspector", has an overview.
const { ProtocolError, notFound, checkParams, LATER } = require('internal/inspector/protocol');
const { RemoteObjects } = require('internal/inspector/remote');

const sessions = new Set();
const state = {
  isolate: `${require('crypto').randomBytes(8).readBigInt64LE()}`,
  /** The WebSocket server, once it listens (internal/inspector/server). */
  server: undefined,
  /** The program waits for a client to say Runtime.runIfWaitingForDebugger. */
  waiting: false,
  /** Whether the process waits at its end for clients to leave. */
  ending: false,
  /** Ways to hear from clients while the program stands still: { fds(), ready(fd, events) }; fds() gives descriptors with their events. */
  sources: new Set(),
};

// ---- contexts

const vm = require('internal/vm');
let mainContext;
function main() {
  if (mainContext === undefined) {
    const { state: { isMainThread, threadId } } = require('internal/worker');
    mainContext = { id: 1, name: isMainThread ? `${process.argv0}[${process.pid}]` : `Worker[${threadId}]`, origin: '', isDefault: true, realm: undefined, uniqueId: uniqueId(), get global() { return globalThis; } };
  }
  return mainContext;
}
const uniqueId = () => `${Math.floor(Math.random() * 2 ** 53)}.${Math.floor(Math.random() * 2 ** 53)}`;
const known = new Map(); // id -> what clients know of a vm context
function contextOf(entry) {
  let c = known.get(entry.id);
  if (c === undefined) {
    known.set(entry.id, c = { id: entry.id, name: entry.name, origin: entry.origin, isDefault: false, uniqueId: uniqueId(), get realm() { return entry.context.deref() && vm.realmOf(entry.context.deref()); }, get global() { return entry.global.deref(); } });
  }
  return c;
}
const contexts = () => [main(), ...vm.liveEntries().map(contextOf)];
function findContext(id, unique) {
  if (id === undefined && unique === undefined) return main();
  const found = contexts().find((c) => (unique === undefined ? c.id === id : c.uniqueId === unique));
  if (found === undefined) throw new ProtocolError(-32000, unique === undefined ? 'Cannot find context with specified id' : 'uniqueContextId not found');
  return found;
}
/** The context whose global object this is. */
function contextByGlobal(global) {
  if (global === undefined || global === globalThis) return main();
  const entry = vm.liveEntries().find((e) => e.global.deref() === global);
  return entry === undefined ? main() : contextOf(entry);
}
/** Tells clients that the program is over. */
function contextDestroyed() { for (const s of sessions) if (s.runtimeEnabled) s.notify('Runtime.executionContextDestroyed', { executionContextId: 1, executionContextUniqueId: main().uniqueId }); }
const describeContext = (c) => ({ id: c.id, origin: c.origin, name: c.name, uniqueId: c.uniqueId, auxData: { isDefault: c.isDefault } });
vm.onContext((entry) => { for (const s of sessions) if (s.runtimeEnabled) s.notify('Runtime.executionContextCreated', { context: describeContext(contextOf(entry)) }); }, (id) => {
  const c = known.get(id);
  known.delete(id);
  for (const s of sessions) { s.objects.dropContext(id); if (s.runtimeEnabled && c !== undefined) s.notify('Runtime.executionContextDestroyed', { executionContextId: id, executionContextUniqueId: c.uniqueId }); }
});

// ---- scripts

const scripts = new Map(); // id -> what the protocol says of a script
let seen = 0;
/** Path names become URLs, as Node has them. */
const toURL = (name) => (name.startsWith('/') ? require('internal/url').pathToFileURL(name).href : name);
const NAME = 1, LIBRARY = 2, EVALUATED = 3, IS_MODULE = 4, LINE = 5, COLUMN = 6, LINES = 7, LAST = 8, LENGTH = 9, ORIGIN = 10, FAILED = 11;
/** Learns of new scripts; returns those that are new. With `running`, the program is just about to run the last one. */
function learnScripts(context = main(), running = false) {
  const fresh = [];
  for (const info of sys.debugScripts(seen)) {
    const id = info[0], source = info[LIBRARY] ? '' : sys.debugSource(id), [sourceURL, mapURL] = info[LIBRARY] ? [] : comments(source);
    let url = info[EVALUATED] ? '' : info[LIBRARY] && !info[NAME].startsWith('node:') ? `node:${info[NAME]}` : toURL(info[NAME]);
    if (sourceURL !== undefined) url = toURL(sourceURL);
    const script = {
      id, url, name: sourceURL ?? (info[LIBRARY] ? url : info[NAME]), context, library: info[LIBRARY], isModule: info[IS_MODULE], failed: info[FAILED], startLine: info[LINE], startColumn: info[COLUMN], endLine: info[LINE] + info[LINES], endColumn: info[LAST] + (info[LINES] === 0 ? info[COLUMN] : 0),
      length: info[LIBRARY] ? info[LENGTH] : source.length, mapURL: mapURL ?? '', hasSourceURL: sourceURL !== undefined, origin: info[ORIGIN], stops: undefined, get source() { return sys.debugSource(id); },
    };
    scripts.set(id, script);
    fresh.push(script);
    seen = id + 1;
  }
  if (running && fresh.length > 0 && !fresh.at(-1).library) fresh.at(-1).stack = stackOf(undefined).slice(1);
  return fresh;
}
/** The values of `//# sourceURL=` and `//# sourceMappingURL=` at the end of a script. */
function comments(source) {
  if (!source.includes('//# source') && !source.includes('//@ source')) return [];
  const last = (name) => [...source.matchAll(new RegExp(`//[#@][ \\t]${name}=[ \\t]*([^\\s'"]*)[ \\t]*$`, 'gm'))].at(-1)?.[1];
  return [last('sourceURL'), last('sourceMappingURL')];
}
const describeScript = (s) => ({
  scriptId: `${s.id}`, url: s.url, startLine: s.startLine, startColumn: s.startColumn, endLine: s.endLine, endColumn: s.endColumn, executionContextId: s.context.id,
  hash: s.hash ??= s.library ? '' : require('crypto').createHash('sha256').update(s.source).digest('hex'), buildId: '', executionContextAuxData: { isDefault: s.context.isDefault },
  ...(!s.failed && { isLiveEdit: false }), sourceMapURL: s.mapURL, hasSourceURL: s.hasSourceURL, isModule: s.isModule, length: s.length, ...(s.stack?.length > 0 && { stackTrace: { callFrames: s.stack } }), scriptLanguage: 'JavaScript', embedderName: s.url,
});
const scriptOf = (id) => { if (!scripts.has(Number(id))) learnScripts(); return scripts.get(Number(id)); };

/** Frames of the running program for the protocol, without those above `until`. */
const stackOf = (until, limit = state.maxStack ?? 200) => sys.debugStack(limit, until).map(([functionName, id, , lineNumber, columnNumber]) => ({ functionName, scriptId: `${id}`, url: scriptOf(id)?.url ?? '', lineNumber, columnNumber }));

// ---- sessions

const domains = {
  __proto__: null,
  Runtime: () => require('internal/inspector/runtime').commands, Debugger: () => require('internal/inspector/debugger').commands, Profiler: () => require('internal/inspector/profiler').profiler, HeapProfiler: () => require('internal/inspector/profiler').heapProfiler,
  Schema: () => ({ getDomains: () => ({ domains: ['Runtime', 'Debugger', 'Profiler', 'HeapProfiler', 'Schema'].map((name) => ({ name, version: '1.3' })) }) }),
  Console: () => require('internal/inspector/console').commands,
  NodeRuntime: () => require('internal/inspector/node').nodeRuntime, NodeWorker: () => require('internal/inspector/node').nodeWorker, NodeTracing: () => require('internal/inspector/node').nodeTracing, Target: () => require('internal/inspector/node').target,
  Network: () => require('internal/inspector/network').network, IO: () => require('internal/inspector/network').io, DOMStorage: () => require('internal/inspector/network').domStorage, Storage: () => require('internal/inspector/network').storage,
};
/** Domains that are only there with an option. */
const experimental = { __proto__: null, IO: '--experimental-inspector-network-resource', Target: '--experimental-worker-inspection', DOMStorage: '--experimental-storage-inspection', Storage: '--experimental-storage-inspection' };
const loaded = { __proto__: null };
const commandOf = (method) => {
  const [, domain, name] = /^(\w+)\.(\w+)$/.exec(method) ?? [];
  if (domain === undefined || domains[domain] === undefined || (experimental[domain] !== undefined && !require('internal/options').getOption(experimental[domain]))) return undefined;
  const commands = loaded[domain] ??= { __proto__: null, ...domains[domain]() };
  return commands[name];
};

/** One client. `send` gets text; `isRemote` ones keep a paused program waiting. */
class InspectorSession {
  runtimeEnabled = false;
  consoleEnabled = false;
  bindings = new Set();
  /** What refuses each command that waits for a promise. */
  awaiting = new Set();
  constructor(send, { isRemote = false } = {}) {
    this.send = send;
    this.isRemote = isRemote;
    this.objects = new RemoteObjects(state.isolate);
    this.objects.hasContext = (id) => contexts().some((c) => c.id === id);
    /** What ends with the session: Domain name -> function. */
    this.disposers = new Map();
    sessions.add(this);
    if (isRemote) listenWhileRunning();
    require('internal/inspector/console').listen();
  }
  notify(method, params) { if (sessions.has(this)) this.send(JSON.stringify({ method, params })); }
  /** Runs one command given as text. */
  dispatch(text) {
    let message;
    const fail = (id, err) => this.send(JSON.stringify({ ...(id !== undefined && { id }), error: { code: err.code, message: err.message, data: err.data } }));
    try { message = JSON.parse(text); } catch { fail(undefined, new ProtocolError(-32700, 'JSON: invalid token at position 0')); return; }
    const { id, method, params = {}, sessionId } = message ?? {};
    if (!Number.isInteger(id)) { fail(undefined, new ProtocolError(-32600, 'Message must have integer \'id\' property')); return; }
    if (typeof method !== 'string') { fail(id, new ProtocolError(-32600, 'Message must have string \'method\' property')); return; }
    if (sessionId !== undefined) { if (!require('internal/inspector/node').forward(this, sessionId, message)) fail(id, new ProtocolError(-32001, 'Session with given id not found.')); return; }
    const reply = (result) => { if (sessions.has(this)) this.send(JSON.stringify({ id, result: result ?? {} })); };
    reply.fail = (err) => { if (sessions.has(this)) fail(id, err); };
    try {
      const command = commandOf(method);
      if (command === undefined) throw notFound(method);
      const given = params ?? {};
      checkParams(method, given);
      const result = command.call(this, given, reply);
      if (result !== LATER) reply(result);
    } catch (err) {
      if (!(err instanceof ProtocolError)) { if (process.env.NODE_DEBUG_NATIVE?.includes('inspector')) sys.rawDebug(`${err.stack}\n`); err = new ProtocolError(-32000, `${err?.message ?? 'Internal error'}`); }
      reply.fail(err);
    }
  }
  disconnect() { this.end(); }
  end() {
    if (!this.isRemote) for (const fail of [...this.awaiting]) fail(new ProtocolError(-32000, 'Execution context was destroyed.'));
    if (!sessions.delete(this)) return;
    for (const dispose of this.disposers.values()) dispose();
    this.disposers.clear();
    this.objects.clear();
    if (this.isRemote) listenWhileRunning();
  }
}

// ---- waiting for clients while the program stands still

/** Handles what clients send until `isDone` says so, or none is left that could say anything. */
function waitForClients(isDone) {
  // the main thread may want to end this one meanwhile
  const parent = require.loaded['internal/worker'] && require('internal/worker').state.controlSource;
  const alsoHeard = parent !== undefined && !state.sources.has(parent) ? [parent] : [];
  while (!isDone()) {
    for (const source of [...state.sources, ...alsoHeard]) source.drain?.();
    const fds = [];
    let ready;
    asleep = true; // look() could take the message that this is to wake up for
    try {
      if (isDone()) break;
      for (const source of state.sources) for (const [fd, events] of source.fds()) fds.push([fd, events, source]);
      if (fds.length === 0) return false;
      for (const source of alsoHeard) for (const [fd, events] of source.fds()) fds.push([fd, events, source]);
      ready = sys.poll(fds.flatMap(([fd, events]) => [fd, events]), -1);
    } finally { asleep = false; }
    if (typeof ready === 'number') continue;
    for (let i = 0; i < ready.length && !isDone(); i++) if (ready[i] !== 0) fds[i][2].ready(fds[i][0], ready[i]);
  }
  return true;
}
/** While the program runs without a pause, remote clients are heard now and then. */
let looking = false, deaf = false, asleep = false;
function listenWhileRunning() {
  require('internal/alarm').setAlarm('inspector', 25, hasRemote() || [...state.sources].some((s) => s.isClient) ? look : undefined);
}
function look() {
  if (looking || deaf) return;
  if (asleep || require.loaded['internal/worker/messaging'] && require('internal/worker/messaging').isMoving?.()) { listenWhileRunning(); return; }
  looking = true;
  try {
    const fds = [];
    for (const source of state.sources) for (const [fd, events] of source.fds()) fds.push([fd, events, source]);
    const ready = fds.length === 0 ? 0 : sys.poll(fds.flatMap(([fd, events]) => [fd, events]), 0);
    if (typeof ready !== 'number') fds.forEach(([fd, , source], i) => { if (ready[i] !== 0) source.ready(fd, ready[i]); });
  } finally { looking = false; listenWhileRunning(); }
}
/** For a moment nobody is heard while the program runs. */
function deafen(on) { deaf = on; if (!on) listenWhileRunning(); }
const hasRemote = () => { for (const s of sessions) if (s.isRemote) return true; return false; };

/** Stops the program until some client says Runtime.runIfWaitingForDebugger. */
function waitForDebugger() {
  if (state.sources.size === 0) return false;
  state.waiting = true;
  if (deaf) deafen(false); // what tells it to go on counts from here
  for (const s of sessions) if (s.nodeRuntime) s.notify('NodeRuntime.waitingForDebugger', {});
  waitForClients(() => !state.waiting);
  state.waiting = false;
  return true;
}

module.exports = { state, sessions, domains, InspectorSession, contexts, findContext, contextByGlobal, contextDestroyed, describeContext, main, scripts, learnScripts, describeScript, scriptOf, stackOf, waitForClients, waitForDebugger, listenWhileRunning, deafen, hasRemote, toURL };
