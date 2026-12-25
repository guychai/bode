'use strict';
// `node inspect --probe file:line --expr code`: runs a program, evaluates expressions whenever it gets to some
// places, and reports what they gave, as text or JSON. The report's form and messages are those of Node.
const { codes: { ERR_DEBUGGER_STARTUP_ERROR } } = require('internal/errors');
const { launchChildProcess, waitForDebugger } = require('internal/debugger/inspect_helpers');

const kVersion = 2, kTimeout = 30000;
const kDisconnecting = 'Waiting for the debugger to disconnect...';
/** Lines of the program's stderr that come from the inspector. */
const kNoise = /^(?:Waiting for the debugger to disconnect\.\.\.|Debugger attached\.|For help, see: https:\/\/nodejs\.org\/learn\/getting-started\/debugging|Debugger listening on .*|Debugger ending on .*)$/;
const kBug = 'This is likely a Node.js bug. Please file an issue.';
const kStartup = 'The target startup may have torn down the inspector. If startup does not touch the inspector, this is likely a Node.js bug. Please file an issue.';
const kReview = 'If the failure repeats, review the probe expression.';
const kOver = Symbol('over'); // thrown where the report is made already

// ---- the command line

const wrong = (message) => new ERR_DEBUGGER_STARTUP_ERROR(message);
function wholeNumber(text, name, least = 1) {
  if (typeof text !== 'string' || !/^\d+$/.test(text) || Number(text) < least) throw wrong(`Invalid ${name}: ${text}`);
  return Number(text);
}
function parseLocation(text) {
  const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(text);
  if (match === null) throw wrong(`Invalid probe location: ${text}`);
  return { suffix: match[1], line: wholeNumber(match[2], 'probe location'), column: match[3] === undefined ? undefined : wholeNumber(match[3], 'probe location') };
}
const placeOf = ({ suffix, line, column }) => `${suffix}:${line}${column === undefined ? '' : `:${column}`}`;

function parseProbeTokens(tokens, args) {
  const out = { host: '127.0.0.1', port: 0, preview: false, timeout: kTimeout, json: false, probes: [], childArgv: [], skipPortPreflight: false };
  const { probes } = out;
  let separated = false, childAt = args.length, target, exprAt;
  const last = (name) => { if (probes.length === 0) throw wrong(`Unexpected ${name} before --probe`); return probes.at(-1); };
  for (const { kind, name, rawName, index, value, inlineValue } of tokens) {
    if (kind === 'option-terminator') { separated = true; childAt = index + 1; break; }
    if (target !== undefined) {
      if (kind !== 'option' || name !== 'expr' || index !== exprAt || value === undefined) break;
      probes.push({ expr: value, target });
      target = undefined;
      continue;
    }
    if (kind === 'positional') { childAt = index; break; }
    const given = () => { if (value === undefined) throw wrong(`Missing value for ${rawName}`); return value; };
    switch (name) {
      case 'json': out.json = true; break;
      case 'preview': out.preview = true; break;
      case 'timeout': out.timeout = wholeNumber(given(), 'timeout', 0); break;
      case 'port': out.port = wholeNumber(given(), 'inspector port', 0); break;
      case 'probe': target = parseLocation(value); exprAt = index + (inlineValue ? 1 : 2); break;
      case 'expr': throw wrong('Unexpected --expr before --probe');
      case 'max-hit': {
        const probe = last('--max-hit');
        given();
        if (probe.maxHit !== undefined) throw wrong('Duplicate --max-hit for a single --probe');
        probe.maxHit = wholeNumber(value, 'max-hit');
        break;
      }
      case 'cond': {
        const probe = last('--cond');
        if (given().trim() === '') throw wrong(`Missing value for ${rawName}`); // which would be true
        if (probe.condition !== undefined) throw wrong('A --probe can have at most one --cond');
        probe.condition = value;
        break;
      }
      default: throw wrong(probes.length > 0 ? 'Use -- before child Node.js flags in probe mode' : `Unknown probe option: ${rawName}`);
    }
  }
  if (target !== undefined) throw wrong('Each --probe must be followed immediately by --expr <expr>');
  if (probes.length === 0) throw wrong('Probe mode requires at least one --probe <loc> --expr <expr> group');
  const conditions = new Map(); // one breakpoint for a place, so one condition
  for (const { target: t, condition } of probes) {
    const place = placeOf(t);
    if (conditions.has(place) && conditions.get(place) !== condition) throw wrong(`Probes at ${place} must use the same --cond (or none)`);
    conditions.set(place, condition);
  }
  const childArgv = out.childArgv = args.slice(childAt);
  if (childArgv.length === 0) throw wrong('Probe mode requires a child script');
  if (!separated && childArgv[0][0] === '-') throw wrong('Use -- before child Node.js flags in probe mode');
  out.skipPortPreflight = out.port === 0;
  for (const arg of childArgv) {
    const port = /^--inspect-port=(\d+)$/.exec(arg)?.[1];
    if (port === '0') out.skipPortPreflight = true; else if (port !== undefined) throw wrong('Only child --inspect-port=0 is supported in probe mode');
  }
  return out;
}

// ---- the report

/** A copy of what the protocol says, without some of its keys. */
function without(value, keys) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => without(v, keys));
  const out = { __proto__: null };
  for (const [k, v] of Object.entries(value)) if (!keys.includes(k)) out[k] = without(v, keys);
  return out;
}
function showValue(value) {
  if (value === undefined) return 'undefined';
  const { type, subtype, description, className, preview, unserializableValue } = value;
  switch (type) {
    case 'undefined': return 'undefined';
    case 'string': return JSON.stringify(value.value);
    case 'number': case 'boolean': return unserializableValue ?? `${value.value}`;
    case 'symbol': return description || 'Symbol()';
    case 'bigint': return unserializableValue ?? description ?? '0n';
    case 'function': return description || 'function()';
    case 'object': {
      if (subtype === 'null') return 'null';
      if (subtype === 'error') return description || 'Error';
      if (preview === undefined) return description || className || 'Object';
      const isArray = preview.subtype === 'array';
      const parts = preview.properties.map((p) => `${isArray ? '' : `${p.name}: `}${p.type === 'string' ? JSON.stringify(p.value ?? '') : p.value ?? p.type}`);
      if (preview.overflow) parts.push('...');
      return isArray ? `[${parts.join(', ')}]` : `{${parts.join(', ')}}`;
    }
    default: return `${value.value ?? description ?? ''}`;
  }
}
const placesOf = (probes, pending) => [...new Set(pending.map((i) => placeOf(probes[i].target)))].join(', ');
function reportText({ probes, results }) {
  const lines = [];
  for (const { event, probe, hit, location, error, result, pending } of results) {
    switch (event) {
      case 'hit': {
        const { expr, target } = probes[probe];
        lines.push(`Hit ${hit} at ${location.url === undefined ? placeOf(target) : `${location.url}:${location.line}:${location.column}`}`);
        lines.push(error === undefined ? `  ${expr} = ${showValue(result)}` : `  [error] ${expr} = ${error.message}`);
        break;
      }
      case 'completed': lines.push('Completed'); break;
      case 'miss': lines.push(`Missed probes: ${placesOf(probes, pending)}`); break;
      default: {
        lines.push(error.message);
        if (event !== 'error' || error.stderr === undefined) break;
        const said = error.stderr.split(/\r\n|\r|\n/);
        if (said.at(-1) === '') said.pop();
        lines.push('  [stderr]', ...said.map((line) => `  ${line}`));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

// ---- the session

class ProbeInspectorSession {
  /** connected: the protocol works; started: the program was let go with its breakpoints; finished: the end is known. */
  connected = false; started = false; finished = false; disconnecting = false;
  child = null; stderr = '';
  results = []; urls = new Map(); breakpoints = new Map(); // breakpoint id -> indices of its probes
  /** The call that has no answer yet: { method, probe: { index, location } | null }. */
  inFlight = null; lastProbe = null;
  #timer; #end = Promise.withResolvers();
  constructor(options) {
    this.options = options;
    this.client = new (require('internal/debugger/inspect_client'))();
    this.probes = options.probes.map((p) => ({ ...p, maxHit: p.maxHit ?? Infinity, hits: 0 }));
  }

  // ---- how it ends

  #finish(code, last) {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.#timer);
    this.#end.resolve({ code, last });
  }
  get #pending() { return this.probes.flatMap((p, i) => (p.hits === 0 ? [i] : [])); }
  get #stderr() { const lines = this.stderr.split(/\r\n|\r|\n/); if (lines.at(-1) === '') lines.pop(); return lines.filter((line) => !kNoise.test(line)).join('\n'); }
  #targetExited(code, signal) {
    const pending = this.#pending;
    const message = `Target exited ${signal !== null ? `with signal ${signal}` : `with code ${code}`} before ${pending.length === 0 ? 'target completion' : `probes: ${placesOf(this.probes, pending)}`}`;
    this.#finish(0, { event: 'error', pending, error: { code: 'probe_target_exit', message, ...(code !== null && { exitCode: code }), ...(signal !== null && { signal }), stderr: this.#stderr } });
  }
  /** The first failure on this side makes the end of the report, unless the program had failed by itself. */
  #fail(reason, advice, { protocol, internal } = {}) {
    if (this.finished) return;
    const { child, inFlight, probes } = this, evaluating = inFlight?.probe ?? null;
    if (child !== null && (child.signalCode !== null || child.exitCode) && evaluating === null) { this.#targetExited(child.exitCode, child.signalCode); return; }
    const protocolError = protocol !== undefined && protocol.code !== 'ERR_DEBUGGER_ERROR' ? { message: protocol.message, code: protocol.code } : undefined;
    let isTold = false, probe = inFlight === null ? null : this.lastProbe;
    if (evaluating !== null) {
      probe = evaluating.index;
      isTold = protocolError !== undefined && inFlight.method === 'Debugger.evaluateOnCallFrame';
      const error = isTold ? { message: 'Probe evaluation failed at the protocol layer', details: { protocolError } } : { message: 'Probe evaluation did not complete' };
      this.results.push({ probe, event: 'hit', hit: ++probes[probe].hits, location: evaluating.location, error });
    }
    const pending = this.#pending;
    const details = {
      ...(inFlight !== null && { lastCdpMethod: inFlight.method, ...(protocolError !== undefined && !isTold && { protocolError }) }),
      ...(internal !== undefined && { internalError: { message: internal?.message, stack: internal?.stack } }),
    };
    this.#finish(1, { event: 'error', pending, error: {
      code: 'probe_failure', message: `${reason}${pending.length === 0 ? '' : ` before probes: ${placesOf(probes, pending)}`}. ${advice}`,
      ...(probe !== null && { probe }), stderr: this.#stderr, ...(Object.keys(details).length > 0 && { details }),
    } });
  }
  #timedOut() {
    if (this.finished) return;
    if (this.inFlight !== null) {
      this.#fail('Probe session timed out', this.inFlight.probe !== null || this.lastProbe !== null ?
        'The probe expression may be slow, hanging, or interfering with the inspector connection. Try increasing `--timeout`; if the failure persists, review the probe expressions.' :
        'Try increasing `--timeout`; if the failure persists, please file an issue.');
      return;
    }
    const pending = this.#pending;
    this.#finish(1, { event: 'timeout', pending, error: { code: 'probe_timeout', message: `Timed out after ${this.options.timeout}ms waiting for ${pending.length === 0 ? 'target completion' : `probes: ${placesOf(this.probes, pending)}`}` } });
  }

  // ---- what happens to the program

  #childSaid(text, which) {
    if (which !== 'stderr') return;
    const before = this.stderr.length;
    this.stderr += text;
    // the program is over and only waits for us
    if (this.connected && this.stderr.includes(kDisconnecting, Math.max(0, before - kDisconnecting.length))) { this.disconnecting = true; this.client.reset(); }
  }
  #childExited(code, signal) {
    if (!this.connected || this.finished) return; // run() reports what fails before
    if (this.inFlight?.probe) { this.#fail('Target process exited during probe evaluation', kReview); return; }
    if (!this.started || code !== 0) { this.#targetExited(code, signal); return; }
    const pending = this.#pending;
    this.#finish(0, pending.length === 0 ? { event: 'completed' } : { event: 'miss', pending });
  }
  #closed() {
    if (!this.connected || this.disconnecting || this.finished) return;
    const { exitCode, signalCode } = this.child;
    if (exitCode !== null || signalCode !== null) this.#childExited(exitCode, signalCode);
    else if (!this.started) this.#fail('Inspector connection lost before probes started', kStartup);
    else if (this.inFlight === null) this.#fail('Inspector connection lost', 'The target was likely terminated externally. If the failure persists, check the target\'s process environment.');
    else if (this.inFlight.probe !== null || this.lastProbe !== null) this.#fail('Inspector connection lost during probe activity', 'A probe expression may have caused the disconnection. If the failure repeats, review the probe expressions.');
    else this.#fail('Inspector connection lost during inspector activity', kBug);
  }
  async #call(method, params, probe = null) {
    if (this.finished) throw kOver;
    const mine = this.inFlight = { method, probe };
    try {
      const result = await this.client.callMethod(method, params);
      if (this.finished) throw kOver;
      return result;
    } catch (err) {
      const more = { protocol: err };
      if (this.disconnecting) { if (probe !== null) this.#fail('Target process exited during probe evaluation', kReview); } else if (!this.started) this.#fail('Probe mode failed before user code ran', kStartup, more);
      else if (probe !== null) this.#fail('The inspector could not evaluate a probe expression', `The rejection details are recorded on the probe hit. ${kReview}`, more);
      else if (this.lastProbe !== null) this.#fail('Probe session failed after a probe evaluation', 'If the failure repeats, review the most-recently-evaluated probe expression.', more);
      else this.#fail('Probe session failed during inspector activity', kBug, more);
      throw kOver;
    } finally { if (this.inFlight === mine) this.inFlight = null; }
  }

  // ---- pauses

  async handlePaused({ hitBreakpoints = [], callFrames: [frame] = [] }) {
    if (this.finished || !this.started) return; // while the program starts, others let it go on
    if (frame !== undefined) {
      const { scriptId, lineNumber, columnNumber } = frame.location, location = { url: this.urls.get(scriptId), line: lineNumber + 1, column: columnNumber + 1 };
      for (const id of hitBreakpoints) for (const index of this.breakpoints.get(id) ?? []) if (!this.finished) await this.#evaluate(frame.callFrameId, index, location);
      if (!this.finished && this.probes.some((p) => p.hits >= p.maxHit)) { this.#finish(0, { event: 'completed' }); return; }
    }
    if (!this.finished) await this.#call('Debugger.resume');
  }
  async #evaluate(callFrameId, index, location) {
    const probe = this.probes[index];
    const { result, exceptionDetails } = await this.#call('Debugger.evaluateOnCallFrame', { callFrameId, expression: probe.expr, generatePreview: true }, { index, location });
    const trim = (value) => without(value, ['objectId', 'className']);
    this.lastProbe = index;
    this.results.push({ probe: index, event: 'hit', hit: ++probe.hits, location, ...(exceptionDetails === undefined ? { result: trim(result) } : { error: { message: result?.description ?? 'Probe expression failed', details: { exception: trim(exceptionDetails) } } }) });
  }
  async #bindBreakpoints() {
    const places = Map.groupBy(this.probes.keys(), (i) => placeOf(this.probes[i].target));
    for (const indices of places.values()) {
      const { target: { suffix, line, column }, condition } = this.probes[indices[0]];
      const urlRegex = `^(.*[\\/\\\\])?${suffix.replace(/([/\\.?*()^${}|[\]])/g, '\\$1')}$`;
      const { breakpointId } = await this.#call('Debugger.setBreakpointByUrl', { urlRegex, lineNumber: line - 1, ...(column !== undefined && { columnNumber: column - 1 }), ...(condition !== undefined && { condition }) });
      this.breakpoints.set(breakpointId, indices);
    }
  }

  /** Runs it all: { code, report }. */
  async run() {
    const { childArgv, host, port, skipPortPreflight, timeout } = this.options, { client } = this;
    try {
      const [child, actualPort, actualHost] = await launchChildProcess(childArgv, host, port, (text, which) => this.#childSaid(text, which), { skipPortPreflight });
      this.child = child;
      child.on('exit', (code, signal) => this.#childExited(code, signal));
      client.on('close', () => this.#closed());
      client.on('Debugger.scriptParsed', ({ scriptId, url }) => this.urls.set(scriptId, url));
      client.on('Debugger.paused', (params) => { this.handlePaused(params).catch((err) => { if (err !== kOver) this.#fail('Probe mode encountered an unexpected internal failure', kBug, { internal: err }); }); });
      await client.connect(actualPort, actualHost);
      this.connected = true;
      try {
        await waitForDebugger(client, (method) => this.#call(method));
        await this.#call('Runtime.enable');
        await this.#call('Debugger.enable');
        await this.#bindBreakpoints();
        this.started = true;
        this.#timer = setTimeout(() => this.#timedOut(), timeout);
        this.#timer.unref();
        await this.#call('Runtime.runIfWaitingForDebugger');
      } catch (err) { if (err !== kOver && !this.finished) throw err; }
      const { code, last } = await this.#end.promise;
      const probes = this.probes.map(({ expr, target, condition, maxHit }) => ({ expr, target, ...(condition !== undefined && { condition }), ...(maxHit !== Infinity && { maxHit }) }));
      return { code, report: { v: kVersion, probes, results: [...this.results, last] } };
    } finally {
      clearTimeout(this.#timer);
      client.reset();
      if (this.child !== null && this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
    }
  }
}

async function runProbeMode(stdout, options) {
  try {
    const { code, report } = await new ProbeInspectorSession(options).run();
    stdout.write(options.json ? `${JSON.stringify(options.preview ? report : without(report, ['preview']))}\n` : reportText(report));
    process.exit(code);
  } catch (err) {
    process.stderr.write(`${err.childStderr ?? ''}${err.message}${err.message.endsWith('\n') ? '' : '\n'}`);
    process.exit(1);
  }
}
module.exports = { parseProbeTokens, ProbeInspectorSession, runProbeMode };
