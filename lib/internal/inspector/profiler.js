'use strict';
// The Profiler and HeapProfiler domains.
const agent = require('internal/inspector/agent');
const { ProtocolError } = require('internal/inspector/protocol');
const engine = require('internal/profiler');
const coverage = require('internal/coverage');

const fail = (message) => { throw new ProtocolError(-32000, message); };
const stateOf = (session) => session.profiler ??= { enabled: false, interval: 1000, run: undefined, coverage: undefined, named: new Map() };
const enabled = (session) => { const s = stateOf(session); if (!s.enabled) fail('Profiler is not enabled'); return s; };

// ---- coverage

let counting = 0; // clients that want counts
/** Counts since the last time, or, without `reset`, since counting began. */
function counts({ callCount, detailed }, reset) {
  agent.learnScripts();
  return coverage.take(reset).map(({ scriptId, url, functions }) => ({
    scriptId, url,
    functions: functions.map((f) => {
      const ranges = (detailed ? f.ranges : f.ranges.slice(0, 1)).map((r) => (callCount ? r : { ...r, count: Math.min(r.count, 1) }));
      return { ...f, ranges, isBlockCoverage: detailed && f.isBlockCoverage };
    }),
  }));
}
const timestamp = () => sys.hrtime() / 1e9;

const profiler = {
  enable() { stateOf(this).enabled = true; this.disposers.set('Profiler', () => { profiler.disable.call(this); }); },
  disable() {
    const s = stateOf(this);
    if (s.run !== undefined) { engine.stopCpu(s.run); s.run = undefined; }
    for (const run of s.named.values()) engine.stopCpu(run);
    s.named.clear();
    if (s.coverage !== undefined) profiler.stopPreciseCoverage.call(this);
    s.enabled = false;
  },
  setSamplingInterval({ interval }) {
    const s = stateOf(this);
    if (s.run !== undefined) fail('Cannot change sampling interval when profiling.');
    s.interval = Math.max(interval, 1);
  },
  start() { const s = enabled(this); s.run ??= engine.startCpu(s.interval); },
  stop() {
    const s = stateOf(this);
    if (s.run === undefined) fail('No recording profiles found');
    const profile = engine.stopCpu(s.run);
    s.run = undefined;
    return { profile };
  },
  startPreciseCoverage({ callCount = false, detailed = false }) {
    const s = enabled(this);
    if (s.coverage === undefined && counting++ === 0) coverage.start();
    s.coverage = { callCount, detailed };
    coverage.take(true);
    return { timestamp: timestamp() };
  },
  stopPreciseCoverage() {
    const s = enabled(this);
    if (s.coverage === undefined) return;
    s.coverage = undefined;
    if (--counting === 0 && !coverage.isReporting()) coverage.stop();
  },
  takePreciseCoverage() {
    const s = stateOf(this);
    if (s.coverage === undefined) fail('Precise coverage has not been started.');
    return { result: counts(s.coverage, true), timestamp: timestamp() };
  },
  getBestEffortCoverage() { enabled(this); return { result: counts(stateOf(this).coverage ?? { callCount: false, detailed: false }, false) }; },
};
/** console.profile() and console.profileEnd(). */
let lastTitle = 0;
function consoleProfile(begins, title) {
  for (const s of agent.sessions) {
    const p = stateOf(s);
    if (!p.enabled) continue;
    const location = agent.stackOf(undefined, 20).map((f) => ({ scriptId: f.scriptId, lineNumber: f.lineNumber, columnNumber: f.columnNumber })).find((f) => !agent.scriptOf(f.scriptId)?.library) ?? { scriptId: '0', lineNumber: 0 };
    if (begins) {
      const id = `${title === undefined ? `Profile ${++lastTitle}` : title}`;
      if (p.named.has(id)) continue;
      p.named.set(id, engine.startCpu(p.interval));
      s.notify('Profiler.consoleProfileStarted', { id, location, title: title === undefined ? undefined : `${title}` });
    } else {
      const id = title === undefined ? [...p.named.keys()].at(-1) : `${title}`, run = p.named.get(id);
      if (run === undefined) continue;
      p.named.delete(id);
      s.notify('Profiler.consoleProfileFinished', { id, location, profile: engine.stopCpu(run), title: title === undefined ? undefined : `${title}` });
    }
  }
}

// ---- the heap

const kChunk = 100000;
function sendSnapshot(session, reportProgress, numbers) {
  const bytes = Buffer.from(engine.heapSnapshot(numbers).buffer), total = Math.floor(bytes.length / 20);
  if (reportProgress) session.notify('HeapProfiler.reportHeapSnapshotProgress', { done: total, total, finished: true });
  for (let at = 0; at < bytes.length;) {
    let end = Math.min(at + kChunk, bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    session.notify('HeapProfiler.addHeapSnapshotChunk', { chunk: bytes.toString('utf8', at, end) });
    at = end;
  }
}
const heapProfiler = {
  enable() { this.disposers.set('HeapProfiler', () => { heapProfiler.disable.call(this); }); },
  disable() { if (this.sampling) { this.sampling = false; engine.endHeap(); } clearInterval(this.tracking); this.tracking = undefined; },
  collectGarbage() { sys.gc(); },
  takeHeapSnapshot({ reportProgress = false, captureNumericValue = false }) { sendSnapshot(this, reportProgress, captureNumericValue); },
  startTrackingHeapObjects() {
    let last = 0;
    const tell = () => {
      const { used, objects } = sizes();
      last += 1;
      this.notify('HeapProfiler.lastSeenObjectId', { lastSeenObjectId: objects * 2 + 5, timestamp: Date.now() });
      this.notify('HeapProfiler.heapStatsUpdate', { statsUpdate: [last - 1, objects, used] });
    };
    tell();
    this.tracking ??= setInterval(tell, 50).unref();
    this.disposers.set('HeapProfiler', () => { heapProfiler.disable.call(this); });
  },
  stopTrackingHeapObjects({ reportProgress = false, captureNumericValue = false }) {
    clearInterval(this.tracking);
    this.tracking = undefined;
    sendSnapshot(this, reportProgress, captureNumericValue);
  },
  startSampling({ samplingInterval = 32768, stackDepth = 128, includeObjectsCollectedByMajorGC = false, includeObjectsCollectedByMinorGC = false }) {
    if (samplingInterval <= 0) fail('Invalid sampling interval');
    if (stackDepth <= 0) fail('Invalid stack depth');
    if (engine.isHeapSampling()) return;
    // (there is one kind of collection here: with either option all that was collected is part of the profile)
    engine.startHeap(samplingInterval, Math.max(1, Math.trunc(stackDepth)), includeObjectsCollectedByMajorGC || includeObjectsCollectedByMinorGC);
    this.sampling = true;
    this.disposers.set('HeapProfiler', () => { heapProfiler.disable.call(this); });
  },
  stopSampling() { if (!this.sampling) fail('V8 sampling heap profiler was not started.'); this.sampling = false; return { profile: engine.heapProfile(true) }; },
  getSamplingProfile() { if (!this.sampling) fail('V8 sampling heap profiler was not started.'); return { profile: engine.heapProfile(false) }; },
  getObjectByHeapObjectId({ objectId, objectGroup }) {
    const id = Number(objectId);
    if (!Number.isInteger(id)) fail('Invalid heap snapshot object id');
    const found = sys.heapObject(id);
    if (found === undefined) fail('Object is not available');
    return { result: this.objects.wrap(found, 1, { group: objectGroup }) };
  },
  getHeapObjectId({ objectId }) { return { heapSnapshotObjectId: `${sys.heapObject(this.objects.find(objectId).value)}` }; },
  addInspectedHeapObject({ heapObjectId }) {
    if (!Number.isInteger(Number(heapObjectId))) fail('Invalid heap snapshot object id');
    // `$0` to `$4` of the console
    this.inspected = [Number(heapObjectId), ...this.inspected ?? []].slice(0, 5);
  },
};
const sizes = () => { const { heapUsed } = process.memoryUsage(); return { used: heapUsed, objects: Math.round(heapUsed / 160) }; };

module.exports = { profiler, heapProfiler, consoleProfile };
