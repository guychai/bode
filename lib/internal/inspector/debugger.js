'use strict';
// The Debugger domain. The engine stops the program and calls hook(); what a client may see and change then,
// and where its breakpoints go, is decided here.
const agent = require('internal/inspector/agent');
const { ProtocolError } = require('internal/inspector/protocol');
const { markInternal, withoutValue } = require('internal/inspector/remote');
const runtime = require('internal/inspector/runtime');

const { sessions, state } = agent;
const INTO = 1, OVER = 2, OUT = 3, PAUSE = 4;
const ON_SCRIPT = 0, ON_BREAK = 1, ON_STEP = 2, ON_STATEMENT = 3, ON_EXCEPTION = 4;
const exceptionModes = { __proto__: null, none: 0, uncaught: 1, all: 2, caught: 3 };
const fail = (message, code = -32000) => { throw new ProtocolError(code, message); };

/** The pause that is going on: { frames, done, depth }. */
let paused;
/** Why the next pause that a client asked for happens. */
let pauseReason;
const enabled = (session) => session.debugger ?? fail('Debugger agent is not enabled');
const listeners = () => [...sessions].filter((s) => s.debugger !== undefined);
/** Once a client has resumed the program, others that are heard before it runs are too late. */
const whilePaused = () => (paused?.done === false ? paused : fail('Can only perform operation while paused.'));

// ---- places in scripts

/** [{ at, line, column, kind, fn }] in the order of the source, and the functions: number -> range. */
function stopsOf(script) {
  if (script.stops !== undefined) return script.stops;
  const [flat, functions] = sys.debugStops(script.id), list = [], ranges = new Map(), taken = new Map();
  for (let i = 0; i < flat.length; i += 5) {
    const [at, line, column, kind, fn] = flat.slice(i, i + 5), key = `${line}:${column}:${fn}`;
    const same = taken.get(key), stop = { at, line, column, kind, fn };
    if (same !== undefined) { if (kind === 3) same.kind = kind; continue; }
    taken.set(key, stop);
    list.push(stop);
  }
  for (let i = 0; i < functions.length; i += 5) {
    const range = functions.slice(i + 1, i + 5);
    // (the code of a module or a script around all functions comes without one)
    ranges.set(functions[i], range[0] === range[2] && range[1] === range[3] ? [script.startLine, 0, script.endLine, script.endColumn] : range);
  }
  list.sort((a, b) => a.line - b.line || a.column - b.column);
  return script.stops = { list, ranges };
}
const before = (line, column, line2, column2) => line < line2 || (line === line2 && column < column2);
/** The innermost function around a place. */
function functionAt(ranges, line, column) {
  let found, best;
  for (const [fn, r] of ranges) {
    if (before(line, column, r[0], r[1]) || !before(line, column, r[2], r[3])) continue;
    if (best === undefined || !before(r[0], r[1], best[0], best[1])) { found = fn; best = r; }
  }
  return found;
}
/** The place of a function that V8 takes for one asked for: that very place, or the first behind it in the order of the code, or the last. */
function closest(list, fn, line, column) {
  const own = list.filter((s) => s.fn === fn).sort((a, b) => a.at - b.at);
  return own.find((s) => s.line === line && s.column === column) ?? own.find((s) => !before(s.line, s.column, line, column)) ?? own.at(-1);
}
/** Where a breakpoint for this place goes: in the function around it, or in another one that has a place which is nearer. */
function resolve(script, line, column = 0) {
  const { list, ranges } = stopsOf(script);
  if (before(line, column, script.startLine, 0) || line > script.endLine) return undefined;
  // (nothing is behind the end, but V8 is content with it)
  if (line === script.endLine && column >= script.endColumn) return { line, column };
  const around = functionAt(ranges, line, column);
  let best = around === undefined ? undefined : closest(list, around, line, column);
  if (best?.line === line && best.column === column) return best;
  for (const [fn, r] of ranges) {
    if (fn === around || before(r[2], r[3], line, column) || (best !== undefined && !before(r[0], r[1], best.line, best.column))) continue;
    const other = closest(list, fn, line, column);
    if (other !== undefined && !before(other.line, other.column, line, column) && (best === undefined || before(other.line, other.column, best.line, best.column))) best = other;
  }
  return best;
}
const locationOf = (script, { line, column }) => ({ scriptId: `${script.id}`, lineNumber: line, columnNumber: column });

// ---- breakpoints

const places = new Map(); // place in the code -> breakpoints there: { session, id, condition, fn }
function put(breakpoint, stop) {
  if (stop.at === undefined) return;
  let there = places.get(stop.at);
  if (there === undefined) { places.set(stop.at, there = new Set()); sys.debugBreak(stop.at, true); }
  there.add(breakpoint);
  breakpoint.stops.push(stop.at);
}
function drop(breakpoint) {
  for (const at of breakpoint.stops) {
    const there = places.get(at);
    there?.delete(breakpoint);
    if (there?.size === 0) { places.delete(at); sys.debugBreak(at, false); }
  }
  breakpoint.stops = [];
}
/** Puts a breakpoint for scripts of some name into a script. */
function apply(breakpoint, script) {
  if (!breakpoint.matches(script)) return undefined;
  const stop = resolve(script, breakpoint.line, breakpoint.column);
  if (stop === undefined) return undefined;
  put(breakpoint, stop);
  return locationOf(script, stop);
}
function add(session, id, more) {
  const { breakpoints } = session.debugger;
  if (breakpoints.has(id)) fail('Breakpoint at specified location already exists.');
  const breakpoint = { session, id, stops: [], ...more };
  breakpoints.set(id, breakpoint);
  return breakpoint;
}
/** Tells clients of new scripts, whose breakpoints go in before anything of these runs. `starting`: one that is just about to hear of all scripts. */
function announce(fresh, starting) {
  for (const s of listeners()) {
    if (s === starting) continue;
    for (const script of fresh) {
      const resolved = [];
      if (!script.library) {
        for (const b of s.debugger.breakpoints.values()) {
          const location = b.matches !== undefined && apply(b, script);
          if (location) resolved.push({ breakpointId: b.id, location });
        }
      }
      parsed(s, script, resolved);
      for (const r of resolved) s.notify('Debugger.breakpointResolved', r);
    }
  }
}
function parsed(session, script, resolved = []) {
  if (script.failed) { session.notify('Debugger.scriptFailedToParse', agent.describeScript(script)); return; }
  session.notify('Debugger.scriptParsed', { ...agent.describeScript(script), ...(resolved.length > 0 && { resolvedBreakpoints: resolved }) });
}
/** Stops at each call of the function, as debug(f) in a console does. */
function breakOnCall(fn, on, session = listeners()[0], condition, reason) {
  const place = typeof fn === 'function' ? sys.debugFunction(fn) : undefined;
  if (session === undefined) return undefined;
  // a bound function has no code to stop in; that is no error
  if (place === undefined) return typeof fn === 'function' && sys.debugPlace(fn) !== undefined ? '7:bound' : undefined;
  const id = `7:${place.slice(0, 3).join(':')}`, script = agent.scriptOf(place[0]);
  if (!on) { remove(session, id); return id; }
  if (session.debugger.breakpoints.has(id)) return id;
  // (what the engine does before the body and after it counts as being where the parameters begin, or at the beginning of the script)
  const mine = stopsOf(script).list.filter((s) => s.fn === place[5]), stop = mine.find((s) => before(place[1], place[2], s.line, s.column)) ?? mine[0];
  if (stop !== undefined) put(add(session, id, { fn, condition, reason }), stop);
  return id;
}
function remove(session, id) {
  const found = session.debugger.breakpoints.get(id);
  if (found === undefined) return;
  drop(found);
  session.debugger.breakpoints.delete(id);
}

// ---- scopes and frames

const scopeTypes = ['local', 'block', 'catch', 'with', 'eval', 'module', 'closure'];
/** Kinds of bindings that cannot be set: const, the class's own name in it, import (BK_* in src/compiler.blood). */
const constants = new Set([2, 9, 41]), SHARED = 256;
/** An object with the variables of a scope as they are now. Those before their declaration have no value. */
function snapshot(names, read) {
  const out = { __proto__: null };
  for (const [i, name] of names.entries()) {
    if (name === undefined || Object.hasOwn(out, name)) continue;
    const got = read(i, name);
    if (got === undefined) withoutValue(out, name);
    Object.defineProperty(out, name, { __proto__: null, value: got?.[0], writable: true, enumerable: true, configurable: true });
  }
  return out;
}
/** The global `let`, `const` and `class` declarations. */
function scriptScope() {
  const names = sys.lexicalNames();
  if (names.length === 0) return undefined;
  return snapshot(names, (i, name) => { try { return [sys.debugEvaluate(name, [], undefined)]; } catch { return undefined; } });
}
/** The scopes of a frame or function: [{ type, object, ref, names, kinds, name, start, end, with }], inner before outer. */
function scopesOf(raw) {
  return raw.filter(([kind, , names]) => kind === 3 || names.some((n) => n !== undefined) || kind === 0).map(([kind, ref, names, kinds, object, name, startLine, startColumn, endLine, endColumn]) => ({
    type: scopeTypes[kind], ref, names, kinds, name, with: kind === 3 ? object : undefined, range: kind === 0 || kind === 6 ? [startLine, startColumn, endLine, endColumn] : undefined,
    object: kind === 3 ? object : snapshot(names, (i) => sys.debugVar(ref, i)),
  }));
}
const letGo = new FinalizationRegistry((places) => { for (const at of places) if (typeof at === 'number') sys.debugVar(-4, at); });
/**
 * Stands for a scope while an expression is evaluated: reads and writes the variables themselves. For functions that the expression makes
 * it goes on when the program does: with those that closures share, and with copies of the others, whose place is another's by then.
 */
function live(scope) {
  if (scope.with !== undefined) return scope.with;
  let places; // once the pause is over: numbers of variables, or [value]
  const at = (key) => (typeof key === 'string' ? scope.names.indexOf(key) : -1);
  const read = (i) => (places === undefined ? sys.debugVar(scope.ref, i) : typeof places[i] === 'number' ? sys.debugVar(-3, places[i]) : places[i]);
  /** Before their declaration V8 says of variables that closures share that they do not exist. */
  const unset = (i, key) => new ReferenceError(scope.kinds[i] >= SHARED ? `${key} is not defined` : `Cannot access '${key}' from debugger`);
  const proxy = new Proxy({ __proto__: null }, {
    has: (_, key) => at(key) >= 0,
    get(_, key) {
      const i = at(key);
      if (i < 0) return undefined;
      const got = read(i);
      if (got === undefined) throw unset(i, key);
      return got[0];
    },
    set(_, key, value) {
      const i = at(key);
      if (constants.has(scope.kinds[i] % SHARED)) throw new TypeError('Assignment to constant variable.');
      if (scope.kinds[i] >= SHARED && read(i) === undefined) throw unset(i, key);
      if (places === undefined) {
        sys.debugVar(scope.ref, i, value);
        scope.object[key] = value;
      } else if (typeof places[i] === 'number') sys.debugVar(-3, places[i], value); else places[i] = [value];
      return true;
    },
    deleteProperty: () => false,
  });
  paused.ends.push((keep) => {
    places = scope.kinds.map((kind, i) => (scope.names[i] === undefined ? undefined : kind < SHARED ? sys.debugVar(scope.ref, i) : keep ? sys.debugVar(-2, scope.ref, i) : undefined));
    letGo.register(proxy, places);
  });
  return proxy;
}
/** The program goes on. `keep`: functions that a client has made may live on; those of a condition do not matter. */
function endPause(keep) {
  const { ends } = paused;
  for (const end of ends) end(keep);
  paused = undefined;
}
const NAME = 0, SCRIPT = 1, LINE = 2, COLUMN = 3, FN = 4, THIS = 5, INDEX = 6, FN_LINE = 8, FN_COLUMN = 9, HAS_ARGUMENTS = 12, RETURNS = 13;
const place = (script, lineNumber, columnNumber) => ({ scriptId: `${script}`, lineNumber, columnNumber });

/** Scopes of paused frame `i`, made when somebody asks. */
function frameScopes(i) {
  const frame = paused.frames[i];
  return frame.scopes ??= scopesOf(sys.debugScopes(frame[INDEX]) ?? []);
}
function describeFrame(session, frame, i) {
  const context = agent.scriptOf(frame[SCRIPT])?.context ?? agent.main(), wrap = (v) => session.objects.wrap(v, context.id, { group: 'backtrace' });
  const chain = frameScopes(i).map((s) => ({
    type: s.type, object: wrap(s.object), ...(s.type !== 'module' && s.name !== '' && { name: s.name }),
    ...(s.range !== undefined && { startLocation: place(frame[SCRIPT], s.range[0], s.range[1]), endLocation: place(frame[SCRIPT], s.range[2], s.range[3]) }),
  }));
  paused.script ??= { object: scriptScope() };
  if (paused.script.object !== undefined) { const s = agent.scriptOf(frame[SCRIPT]); chain.push({ type: 'script', object: wrap(paused.script.object), startLocation: place(frame[SCRIPT], s.startLine, s.startColumn), endLocation: place(frame[SCRIPT], s.endLine, s.endColumn) }); }
  chain.push({ type: 'global', object: wrap(context.global) });
  return {
    callFrameId: `${state.isolate}.${context.id}.${i}`, functionName: frame[NAME], functionLocation: place(frame[SCRIPT], frame[FN_LINE], frame[FN_COLUMN]), location: place(frame[SCRIPT], frame[LINE], frame[COLUMN]),
    url: '', scopeChain: chain, this: wrap(frame[THIS]), ...(frame[RETURNS] !== undefined && { returnValue: wrap(frame[RETURNS][0]) }), canBeRestarted: false,
  };
}
function frameById(id) {
  whilePaused();
  const m = /^(-?\d+)\.(\d+)\.(\d+)$/.exec(id);
  if (m === null) fail('Invalid call frame id');
  const i = Number(m[3]), frame = paused.frames[i];
  if (frame === undefined) fail('Could not find call frame with given id');
  return { frame, i, context: agent.findContext(Number(m[2])) };
}
/** Runs an expression with the variables of a frame. */
const evaluateIn = (i, expression) => { const [fn, self, args] = callIn(i, expression); return Reflect.apply(fn, self, args); };
function callIn(i, expression) {
  const frame = paused.frames[i], scopes = frameScopes(i).toReversed().map(live);
  if (frame[HAS_ARGUMENTS]) scopes.unshift({ __proto__: null, arguments: (function() { return arguments; }).apply(undefined, sys.debugVar(-1, frame[INDEX])) }); // eslint-disable-line prefer-rest-params
  return [sys.debugEvaluate, undefined, [expression, scopes, frame[THIS], frame[INDEX]]];
}
/** What [[Scopes]] of a function shows. */
function functionScopes(fn, contextId) {
  const out = scopesOf(sys.debugScopes(fn) ?? []).map((s) => markInternal(s.object, 'scope', s.type === 'with' ? 'With Block' : `${s.type[0].toUpperCase()}${s.type.slice(1)}${s.name && s.type !== 'module' ? ` (${s.name})` : ''}`));
  const script = scriptScope();
  if (script !== undefined) out.push(markInternal(script, 'scope', 'Script'));
  out.push(markInternal(Object.defineProperties({}, Object.getOwnPropertyDescriptors(agent.findContext(contextId).global)), 'scope', 'Global'));
  return out;
}

// ---- pausing

const isBlackboxed = (session, id) => { const { blackbox, skipAnonymous } = session.debugger, url = agent.scriptOf(id)?.url ?? ''; return url === '' ? skipAnonymous : blackbox?.test(url) === true; };

/** The engine asks: is there a reason to stop here? True if the program was paused. */
function hook(reason, data, more) {
  if (reason === ON_SCRIPT) {
    const fresh = agent.learnScripts(agent.contextByGlobal(data === undefined ? undefined : more), true);
    announce(fresh);
    const mine = fresh.at(-1), waiting = listeners().filter((s) => s.debugger.instrumentation !== undefined);
    if (mine !== undefined && !mine.library && waiting.length > 0) stop(waiting, 'instrumentation', [], () => ({ data: { scriptId: `${mine.id}`, url: mine.url, sourceMapURL: mine.mapURL }, hitBreakpoints: [] }));
    return false;
  }
  const hits = new Map();
  let clients = listeners().filter((s) => !s.debugger.skipAll);
  if (clients.length === 0) return false;
  const frames = sys.debugFrames();
  for (const f of frames) agent.scriptOf(f[SCRIPT]);
  const top = frames[0][SCRIPT];
  paused = { frames, done: false, ends: [] };
  if (reason === ON_BREAK) {
    for (const b of [...places.get(data) ?? []]) {
      if (!b.session.debugger?.active || b.session.debugger.skipAll) continue;
      if (b.fn !== undefined && frames[0][FN] !== b.fn) continue;
      if (b.isTarget) { drop(b); hits.set(b.session, hits.get(b.session) ?? []); continue; }
      if (b.condition) { let ok; try { ok = evaluateIn(0, b.condition); } catch { ok = false; } if (!ok) continue; }
      hits.set(b.session, [...hits.get(b.session) ?? [], b.id]);
    }
    if (hits.size === 0) { endPause(false); return false; }
  } else {
    if (reason !== ON_STEP) clients = clients.filter((s) => s.debugger.active);
    if (reason === ON_EXCEPTION) clients = clients.filter(({ debugger: { exceptions } }) => exceptions === 2 || exceptions === (data[1] ? 1 : 3));
    const seeing = clients.filter((s) => !isBlackboxed(s, top));
    if (seeing.length === 0) {
      endPause(false);
      if (reason !== ON_STEP || clients.length === 0) return false;
      sys.debugStep(INTO);
      return true;
    }
    clients = seeing;
  }
  // `more`: a step ends here too
  const stepped = reason === ON_STEP || more ? pauseReason ?? 'step' : undefined;
  if (stepped !== undefined) pauseReason = undefined;
  stop(clients, 'other', frames, (s) => {
    const mine = hits.get(s) ?? [];
    if (reason === ON_EXCEPTION) return { why: 'exception', hitBreakpoints: mine, data: { ...s.objects.wrap(data[0], 1, { group: 'backtrace' }), uncaught: data[1] } };
    const why = mine.map((id) => s.debugger.breakpoints.get(id)?.reason ?? (id.startsWith('7:') ? 'debugCommand' : 'other')), reasons = new Set(why.includes('debugCommand') ? ['debugCommand'] : []);
    if (stepped !== undefined) reasons.add(stepped);
    if (reason === ON_STATEMENT || why.includes('other')) reasons.add('other');
    if (reasons.size > 1) return { why: 'ambiguous', hitBreakpoints: mine, data: { reasons: [...reasons].map((r) => ({ reason: r })) } };
    return { why: [...reasons][0], hitBreakpoints: mine };
  });
  return true;
}
/** Tells clients, and waits until one lets the program go on. Clients of this process itself have to do it at once. */
function stop(clients, reason, frames, more) {
  const mine = paused = { frames, done: false, clients, reason, more, ends: paused?.ends ?? [] };
  for (const s of clients) { tellPaused(s); if (mine.done) break; }
  const remote = () => clients.some((s) => s.isRemote && sessions.has(s) && s.debugger !== undefined) || [...sessions].some((s) => s.isRemote && s.debugger !== undefined);
  while (!mine.done && remote()) if (!agent.waitForClients(() => mine.done || !remote())) break;
  endPause(true);
  for (const s of listeners()) { s.objects.releaseGroup('backtrace'); s.notify('Debugger.resumed', {}); }
}
function tellPaused(s) {
  const { why = paused.reason, data, hitBreakpoints } = paused.more(s), chain = require('internal/inspector/async').parentOf(s);
  s.notify('Debugger.paused', { callFrames: paused.frames.map((f, i) => describeFrame(s, f, i)), reason: why, data, hitBreakpoints, asyncStackTrace: chain });
}
const go = (step) => { whilePaused().done = true; if (step !== 0) sys.debugStep(step); };
/** Stops before the next statement of the program. */
function pauseSoon(reason) { if (listeners().length === 0) return; pauseReason = reason; sys.debugStep(PAUSE); }

/** Functions of the library that catch what a program throws only to report it. */
const reporters = () => [require('internal/main/run_main_module'), ...['loop', 'timers', 'process/task_queues'].flatMap((id) => require(`internal/${id}`).reporters)];
function attach() {
  const modes = listeners().map((s) => s.debugger.exceptions), want = new Set(modes.filter((m) => m !== 0));
  if (modes.length === 0) { sys.debugAttach(undefined); return; }
  sys.debugAttach(hook, want.size === 0 ? 0 : want.size === 1 ? [...want][0] : 2, want.size === 0 ? [] : reporters(), pausesInLibrary);
}
let pausesInLibrary = false;
/** Whether steps stop in the library, for --inspect-brk-node. */
function pauseInLibrary(on) { if (pausesInLibrary !== on) { pausesInLibrary = on; attach(); } }
function disable(session) {
  if (session.debugger === undefined) return;
  for (const b of session.debugger.breakpoints.values()) drop(b);
  session.debugger.asyncDepth = 0;
  require('internal/inspector/async').update();
  session.debugger = undefined;
  session.disposers.delete('Debugger');
  attach();
}

// ---- commands

const debuggerId = `${Math.floor(Math.random() * 2 ** 62)}.${Math.floor(Math.random() * 2 ** 62)}`;
const checkFrame = ({ location: { scriptId, lineNumber, columnNumber } }) => { if (typeof scriptId !== 'string' || !Number.isInteger(lineNumber) || (columnNumber !== undefined && !Number.isInteger(columnNumber))) fail('Invalid parameters', -32602); };
const lines = (text) => text.split(/\r\n|[\n\r\u2028\u2029]/);

const commands = {
  enable() {
    if (this.debugger === undefined) {
      this.debugger = { breakpoints: new Map(), active: true, skipAll: false, exceptions: 0, blackbox: undefined, skipAnonymous: false, instrumentation: undefined, asyncDepth: 0 };
      this.disposers.set('Debugger', () => disable(this));
      attach();
      announce(agent.learnScripts(), this);
      for (const script of [...agent.scripts.values()]) if (!script.failed) parsed(this, script);
      if (paused?.clients !== undefined) tellPaused(this);
    }
    return { debuggerId };
  },
  disable() { disable(this); },
  pause() { enabled(this); if (paused === undefined) pauseSoon('other'); },
  resume({ terminateOnResume }) { go(0); if (terminateOnResume) sys.debugTerminate(true); },
  stepInto() { go(INTO); }, stepOver() { go(OVER); }, stepOut() { go(OUT); },
  setBreakpointsActive({ active }) { enabled(this).active = active; },
  setSkipAllPauses({ skip }) { enabled(this).skipAll = skip; },
  setPauseOnExceptions({ state: mode }) {
    enabled(this).exceptions = exceptionModes[mode] ?? fail(`Unknown pause on exceptions mode: ${mode}`);
    attach();
  },
  setBreakpointByUrl({ lineNumber, url, urlRegex, scriptHash, columnNumber = 0, condition = '' }) {
    enabled(this);
    if ((url !== undefined) + (urlRegex !== undefined) + (scriptHash !== undefined) !== 1) fail('Either url or urlRegex or scriptHash must be specified.');
    if (columnNumber < 0) fail('Incorrect column number');
    let regex;
    if (urlRegex !== undefined) { try { regex = new RegExp(urlRegex); } catch { regex = /[^]^/; } }
    const kind = url !== undefined ? 1 : regex !== undefined ? 2 : 3;
    const matches = kind === 1 ? (s) => s.url === url : kind === 2 ? (s) => regex.test(s.url) : (s) => agent.describeScript(s).hash === scriptHash;
    const breakpoint = add(this, `${kind}:${lineNumber}:${columnNumber}:${url ?? urlRegex ?? scriptHash}`, { matches, line: lineNumber, column: columnNumber, condition });
    const locations = [];
    for (const script of agent.scripts.values()) { const location = lineNumber >= 0 && apply(breakpoint, script); if (location) locations.push(location); }
    return { breakpointId: breakpoint.id, locations };
  },
  setBreakpoint(p) {
    enabled(this);
    checkFrame(p);
    const { location: { scriptId, lineNumber, columnNumber = 0 }, condition = '' } = p, id = `4:${lineNumber}:${columnNumber}:${scriptId}`;
    if (this.debugger.breakpoints.has(id)) fail('Breakpoint at specified location already exists.');
    const script = agent.scriptOf(scriptId), stop = script && resolve(script, lineNumber, columnNumber);
    if (stop === undefined) fail('Could not resolve breakpoint');
    put(add(this, id, { condition }), stop);
    return { breakpointId: id, actualLocation: locationOf(script, stop) };
  },
  setBreakpointOnFunctionCall({ objectId, condition }) {
    enabled(this);
    const { value } = this.objects.find(objectId);
    if (typeof value !== 'function') fail('Could not find function with given id');
    return { breakpointId: breakOnCall(value, true, this, condition, 'other') ?? fail('Could not resolve breakpoint') };
  },
  setInstrumentationBreakpoint({ instrumentation }) {
    const id = `8:${instrumentation}`;
    if (enabled(this).instrumentation === id) fail('Instrumentation breakpoint is already enabled.');
    this.debugger.instrumentation = id;
    return { breakpointId: id };
  },
  removeBreakpoint({ breakpointId }) { if (enabled(this).instrumentation === breakpointId) this.debugger.instrumentation = undefined; remove(this, breakpointId); },
  continueToLocation(p) {
    enabled(this);
    whilePaused();
    checkFrame(p);
    const { location: { scriptId, lineNumber, columnNumber = 0 } } = p, script = agent.scriptOf(scriptId), stop = script && resolve(script, lineNumber, columnNumber);
    if (stop === undefined) fail('Cannot continue to specified location');
    put({ session: this, isTarget: true, stops: [] }, stop);
    go(0);
  },
  getPossibleBreakpoints({ start, end, restrictToFunction = false }) {
    enabled(this);
    if (typeof start.scriptId !== 'string' || !Number.isInteger(start.lineNumber)) fail('Invalid parameters', -32602);
    const line = start.lineNumber, column = start.columnNumber ?? 0;
    if (line < 0 || column < 0) fail('start.lineNumber and start.columnNumber should be >= 0');
    if (end !== undefined && end.scriptId !== start.scriptId) fail('Locations should contain the same scriptId');
    if (end !== undefined && (end.lineNumber < 0 || end.columnNumber < 0)) fail('end.lineNumber and end.columnNumber should be >= 0');
    const script = agent.scriptOf(start.scriptId) ?? fail('Script not found'), { list, ranges } = stopsOf(script), fn = restrictToFunction ? functionAt(ranges, line, column) : undefined;
    const types = [, undefined, 'return', 'call'], text = lines(script.source), locations = [];
    for (const s of list) {
      if (before(s.line, s.column, line, column) || (end !== undefined && !before(s.line, s.column, end.lineNumber, end.columnNumber ?? 0)) || (fn !== undefined && s.fn !== fn)) continue;
      const type = s.kind === 1 && text[s.line - script.startLine]?.startsWith('debugger', s.column) ? 'debuggerStatement' : types[s.kind];
      if (locations.at(-1)?.lineNumber !== s.line || locations.at(-1).columnNumber !== s.column) locations.push({ ...locationOf(script, s), type });
    }
    return { locations };
  },
  getScriptSource({ scriptId }) { enabled(this); return { scriptSource: (agent.scriptOf(scriptId) ?? fail(`No script for id: ${scriptId}`)).source }; },
  searchInContent({ scriptId, query, caseSensitive = false, isRegex = false }) {
    enabled(this);
    const { source } = agent.scriptOf(scriptId) ?? fail(`No script for id: ${scriptId}`), regex = new RegExp(isRegex ? query : RegExp.escape(query), caseSensitive ? '' : 'i'), result = [];
    lines(source).forEach((lineContent, lineNumber) => { if (regex.test(lineContent)) result.push({ lineNumber, lineContent }); });
    return { result };
  },
  setScriptSource({ scriptId }) { enabled(this); if (agent.scriptOf(scriptId) === undefined) fail('No script with given id found'); fail('setScriptSource functionality no longer available'); },
  restartFrame({ callFrameId, mode }) {
    enabled(this);
    frameById(callFrameId);
    if (mode === undefined) fail('Restarting frame without \'mode\' not supported');
    if (mode !== 'StepInto') fail('\'StepInto\' is the only valid mode', -32602);
    fail('Restarting frame failed');
  },
  evaluateOnCallFrame(p, reply) {
    enabled(this);
    const { i, context } = frameById(p.callFrameId);
    const run = () => (p.throwOnSideEffect ? runtime.runPure(...callIn(i, p.expression)) : evaluateIn(i, p.expression));
    return runtime.answer(this, runtime.attempt(() => (p.includeCommandLineAPI ? runtime.withCommandLine(context.global, run, this) : run())), context, p, reply);
  },
  setVariableValue({ scopeNumber, variableName, newValue, callFrameId }) {
    enabled(this);
    const { i } = frameById(callFrameId), scope = frameScopes(i)[scopeNumber] ?? fail('Could not find scope with given number'), value = runtime.argument(this, newValue);
    if (scope.with === undefined && !scope.names.includes(variableName)) fail('Internal error', -32603);
    live(scope)[variableName] = value;
  },
  setReturnValue() { enabled(this); whilePaused(); fail('Could not set return value at non-return position'); },
  getStackTrace() { enabled(this); fail('Invalid stack trace id'); },
  pauseOnAsyncCall() { enabled(this); },
  setAsyncCallStackDepth({ maxDepth }) { enabled(this).asyncDepth = maxDepth; require('internal/inspector/async').update(); },
  setBlackboxPatterns({ patterns, skipAnonymous = false }) {
    let regex;
    if (patterns.length > 0) { try { regex = new RegExp(`(${patterns.join('|')})`); } catch (err) { fail(`Pattern parser error: Uncaught ${err}`); } }
    enabled(this).blackbox = regex;
    this.debugger.skipAnonymous = skipAnonymous;
  },
  setBlackboxedRanges({ scriptId }) { enabled(this); if (agent.scriptOf(scriptId) === undefined) fail('No script with passed id.'); },
  setBlackboxExecutionContexts() { enabled(this); },
  disassembleWasmModule({ scriptId }) { enabled(this); fail(`No script for id: ${scriptId}`, -32602); },
};

module.exports = { commands, functionScopes, breakOnCall, pauseSoon, pauseInLibrary, attach, isPaused: () => paused !== undefined };
