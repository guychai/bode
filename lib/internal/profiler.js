'use strict';
// Profiles and snapshots in the formats of Chrome's tools, from what the engine records (src/profile.blood).

const { validateBoolean, validateInt32, validateInteger, validateNumber, validateObject } = require('internal/validators');
const { codes: { ERR_HEAP_PROFILE_HAVE_BEEN_STARTED } } = require('internal/errors');

// ---- CPU profiles

const cpuRuns = new Set(); // { interval, start } of those being taken
const kinds = ['(root)', '(idle)', '(garbage collector)', '(program)'];
const NODE = 6; // values per node: parent, name or kind, script, line, column, name of the script
const nowNs = () => sys.hrtime();

/** Where a function is, for the protocol; the script as it was loaded. */
function callFrame(nodes, i) {
  const [, name, script, line, column, url] = nodes.slice(i * NODE, (i + 1) * NODE);
  if (typeof name !== 'string') return { functionName: kinds[name ?? 0], scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 };
  return { functionName: name, scriptId: `${script}`, url, lineNumber: line - 1, columnNumber: column - 1 };
}
/** The same in the form of the functions of node:v8. */
const programFrame = ({ functionName, scriptId, url, lineNumber, columnNumber }) => ({ functionName, lineNumber, columnNumber, scriptId: Number(scriptId), url });
/** Profiles of time have URLs in the protocol. */
const timeFrame = (frame) => ({ ...frame, url: require('internal/inspector/agent').toURL(frame.url) });
/** Begins a profile with a sample every `interval` microseconds. */
function startCpu(interval = 1000, maxSamples = Infinity) {
  const run = { interval, maxSamples, start: nowNs() };
  cpuRuns.add(run);
  sys.profileStart(true, Math.min(...[...cpuRuns].map((r) => r.interval)) * 1000);
  return run;
}
/** The numbers that the engine gives as bytes. */
const typed = ([nodes, samples, times, places]) => [nodes, new Uint32Array(samples), new Float64Array(times), new Uint32Array(places)];
/** Ends it, and gives it in V8's .cpuprofile format; for a program that asked itself, with names of scripts as they were loaded. */
function stopCpu(run, forProgram = false) {
  const { nodes, startTime, endTime, samples, times } = endCpu(run, forProgram), timeDeltas = [];
  let last = startTime;
  for (const t of times) { timeDeltas.push(t - last); last = t; }
  return { nodes, startTime, endTime, samples: Array.from(samples), timeDeltas };
}
/** The same with the samples and their times in microseconds as typed arrays: a long profile has millions. */
function endCpu(run, forProgram) {
  cpuRuns.delete(run);
  const [nodes, samples, times, places] = typed(sys.profileStop(true, cpuRuns.size > 0)), end = nowNs();
  let from = times.findIndex((t) => t >= run.start);
  if (from < 0) from = samples.length;
  const to = Math.min(samples.length, from + run.maxSamples), used = new Map();
  const use = (i) => { if (i < 0) return; if (!used.has(i)) { use(nodes[i * NODE]); used.set(i, { hits: 0, ticks: new Map(), children: [] }); if (nodes[i * NODE] >= 0) used.get(nodes[i * NODE]).children.push(i + 1); } };
  use(0);
  for (let i = from; i < to; i++) {
    use(samples[i]);
    const node = used.get(samples[i]);
    node.hits++;
    if (places[i] > 0) node.ticks.set(places[i], (node.ticks.get(places[i]) ?? 0) + 1);
  }
  const micros = (ns) => Math.floor(ns / 1000);
  return {
    nodes: [...used].sort(([a], [b]) => a - b).map(([i, { hits, ticks, children }]) => ({
      id: i + 1, ...(forProgram ? { hitCount: hits, callFrame: programFrame(callFrame(nodes, i)) } : { callFrame: timeFrame(callFrame(nodes, i)), hitCount: hits }), ...(children.length > 0 && { children }), ...(ticks.size > 0 && { positionTicks: [...ticks].map(([line, n]) => ({ line, ticks: n })) }),
    })),
    startTime: micros(run.start), endTime: micros(end), samples: samples.subarray(from, to).map((i) => i + 1), times: times.subarray(from, to).map(micros),
  };
}

/** Samples for somebody who takes them while the program goes on (--prof); `look` is called in each turn of the event loop. */
function watch(interval, look) {
  const run = startCpu(interval);
  require('internal/loop').addWatcher(look);
  // [nodes from that one on, samples, times, places], samples since the last time; they are only kept for others who take profiles
  run.take = (node) => typed(sys.profileTake(node, cpuRuns.size > 1));
  return run;
}

/** The options of v8.startCpuProfile(), checked. */
function cpuOptions(options = {}) {
  validateObject(options, 'options');
  const { sampleInterval, maxBufferSize } = options;
  if (sampleInterval !== undefined) validateNumber(sampleInterval, 'options.sampleInterval', 0, 0x7fffffff / 1000);
  if (maxBufferSize !== undefined) validateNumber(maxBufferSize, 'options.maxBufferSize', 1, 0xffffffff);
  return { interval: sampleInterval ? Math.max(1, Math.floor(sampleInterval * 1000)) : undefined, maxSamples: maxBufferSize === undefined ? undefined : Math.floor(maxBufferSize) };
}

// ---- profiles of allocations

const kObjectSize = 160; // about what an object takes
let heapRun;
/** Begins a profile with a sample about every `interval` bytes, of what is not collected, or of `all`. */
function startHeap(interval = 512 * 1024, depth = 128, all = false) {
  heapRun = { interval, depth, all };
  sys.profileStart(false, Math.max(1, Math.round(interval / kObjectSize)), all, Math.min(depth, 0x7fffffff));
  return heapRun;
}
const isHeapSampling = () => heapRun !== undefined;
/** Ends it, and nobody wants to know. */
function endHeap() { heapRun = undefined; sys.profileStop(false, false, true); }
/** What was allocated so far: the tree, the samples as pairs of a stack and a number of objects, and what gives the node of a stack. There may be a sample for each object. */
function heapTree(stop) {
  const [nodes, bytes] = sys.profileStop(false, !stop), list = new Uint32Array(bytes), { depth } = heapRun, below = new Map();
  if (stop) heapRun = undefined;
  let made = 0;
  const make = (i) => { const node = { callFrame: callFrame(nodes, i), selfSize: 0, id: ++made, children: [] }; below.set(node, new Map()); return node; };
  const head = make(0);
  const known = new Map([[0, head]]), levels = new Uint32Array(nodes.length / NODE); // stacks seen before; how many callers each has, which come before it
  for (let i = 1; i < levels.length; i++) levels[i] = levels[nodes[i * NODE]] + 1;
  /** The node for a stack, of which only the innermost frames count. Unless it is too deep for that it goes on from what is known of its callers. */
  const at = (i) => known.get(i) ?? place(i);
  function place(last) {
    const path = [], whole = levels[last] <= depth;
    let i = last;
    for (; i > 0 && path.length < depth && !(whole && known.has(i)); i = nodes[i * NODE]) path.push(i);
    let node = whole ? known.get(i) : head;
    for (const n of path.reverse()) {
      const { functionName, scriptId, lineNumber, columnNumber } = callFrame(nodes, n), key = `${functionName}:${scriptId}:${lineNumber}:${columnNumber}`, children = below.get(node);
      let next = children.get(key);
      if (next === undefined) { next = make(n); children.set(key, next); node.children.push(next); }
      node = next;
      if (whole) known.set(n, node);
    }
    known.set(last, node);
    return node;
  }
  return { head, list, at };
}
/** The same in V8's .heapprofile format. */
function heapProfile(stop) {
  const { head, list, at } = heapTree(stop), samples = [];
  for (let i = 0; i < list.length; i += 2) {
    const node = at(list[i]), size = list[i + 1] * kObjectSize;
    node.selfSize += size;
    samples.push({ size, nodeId: node.id, ordinal: i / 2 + 1 });
  }
  return { head, samples };
}
/** Ends the profile and gives it in the form that v8.startHeapProfile() has: with numbers of objects and names of scripts. */
function programHeapProfile() {
  const { all } = heapRun, { head, samples } = heapProfile(true), counts = new Map();
  for (const { nodeId, size } of samples) counts.set(nodeId, (counts.get(nodeId) ?? 0) + size / kObjectSize);
  // (V8 writes this and the profile of time each by itself, and the names in their own order)
  const convert = ({ selfSize, id, callFrame: { scriptId, lineNumber, columnNumber, functionName, url }, children }) => ({
    selfSize, selfCount: counts.get(id) ?? 0, id,
    callFrame: { scriptId: Number(scriptId), lineNumber, columnNumber, functionName, url }, children: children.map(convert),
  });
  return JSON.stringify({ samples: samples.map(({ size, nodeId, ordinal }) => ({ size, objectSize: kObjectSize, objectCount: size / kObjectSize, nodeId, ordinal, isLive: !all })), head: convert(head) });
}
/** The options of v8.startHeapProfile(), checked. There is one kind of collection: objects that were collected since are part of the profile, or are not. */
function heapOptions(options = {}) {
  validateObject(options, 'options');
  const { sampleInterval = 512 * 1024, stackDepth = 16, forceGC = false, includeObjectsCollectedByMajorGC = false, includeObjectsCollectedByMinorGC = false } = options;
  validateInteger(sampleInterval, 'options.sampleInterval', 1);
  validateInt32(stackDepth, 'options.stackDepth', 0);
  validateBoolean(forceGC, 'options.forceGC');
  validateBoolean(includeObjectsCollectedByMajorGC, 'options.includeObjectsCollectedByMajorGC');
  validateBoolean(includeObjectsCollectedByMinorGC, 'options.includeObjectsCollectedByMinorGC');
  return { interval: sampleInterval, depth: stackDepth, all: includeObjectsCollectedByMajorGC || includeObjectsCollectedByMinorGC };
}
/** Begins one for a program; only one can be taken at a time. */
function startOnlyHeap({ interval, depth, all }) {
  if (isHeapSampling()) throw new ERR_HEAP_PROFILE_HAVE_BEEN_STARTED();
  startHeap(interval, depth, all);
}

// ---- heap snapshots

const meta = {
  node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'detachedness'],
  node_types: [['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'], 'string', 'number', 'number', 'number', 'number'],
  edge_fields: ['type', 'name_or_index', 'to_node'], edge_types: [['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'], 'string_or_number', 'node'],
  trace_function_info_fields: ['function_id', 'name', 'script_name', 'script_id', 'line', 'column'], trace_node_fields: ['id', 'function_info_index', 'count', 'size', 'children'],
  sample_fields: ['timestamp_us', 'last_assigned_id'], location_fields: ['object_index', 'script_id', 'line', 'column'],
};
/** All objects of this thread as the bytes of a .heapsnapshot file. */
function heapSnapshot(numbers = false) {
  require('internal/builtins').wakeAll();
  const head = `{"snapshot":{"meta":${JSON.stringify(meta)},\n`, tail = '],\n"trace_function_infos":[],\n"trace_tree":[],\n"samples":[],\n"locations":[],\n"strings":[';
  return new Uint8Array(sys.heapSnapshot(Buffer.from(head), Buffer.from(tail), numbers, require('internal/natives').nodes()));
}

/** Name of a file for a profile, as V8's flags make them. */
let count = 0;
function profileName(kind, extension) {
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  return `${kind}.${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}.${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${process.pid}.${require('internal/worker').state.threadId}.${String(++count).padStart(3, '0')}.${extension}`;
}

// ---- --cpu-prof and --heap-prof

/** Starts what the command line asks for; the files are written when the process or thread ends. */
function startFromOptions() {
  const path = require('path'), { writeFileSync, mkdirSync } = require('fs'), { getOption } = require('internal/options');
  const cwd = process.cwd(), cpu = getOption('--cpu-prof'), heap = getOption('--heap-prof');
  if (!cpu && !heap) return;
  const write = (kind, extension, profile) => {
    const dir = path.resolve(cwd, getOption(`--${kind}-prof-dir`) || getOption('--diagnostic-dir') || '.');
    let name = getOption(`--${kind}-prof-name`) || profileName(kind === 'cpu' ? 'CPU' : 'Heap', extension);
    if (kind === 'cpu') name = name.replaceAll('${pid}', process.pid); // eslint-disable-line no-template-curly-in-string
    try { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, name), JSON.stringify(profile)); } catch (err) { sys.rawDebug(`${process.execPath}: Failed to write file ${path.join(dir, name)}: ${err.message}\n`); }
  };
  let run = cpu ? startCpu(Number(getOption('--cpu-prof-interval')) || 1000) : undefined, sampling = Boolean(heap);
  if (heap) startHeap(Number(getOption('--heap-prof-interval')) || 512 * 1024);
  require('internal/at_exit')(() => {
    if (run !== undefined) { const r = run; run = undefined; write('cpu', 'cpuprofile', stopCpu(r)); }
    if (sampling) { sampling = false; if (isHeapSampling()) write('heap', 'heapprofile', heapProfile(true)); }
  });
}

/** For v8.getHeapSnapshot() and what is like it, here and in a worker. */
function checkSnapshotOptions(options) {
  if (options === undefined) return;
  validateObject(options, 'options');
  const { exposeInternals = false, exposeNumericValues = false } = options;
  validateBoolean(exposeInternals, 'options.exposeInternals');
  validateBoolean(exposeNumericValues, 'options.exposeNumericValues');
}
const snapshotText = (options) => Buffer.from(heapSnapshot(options?.exposeNumericValues).buffer);

module.exports = { checkSnapshotOptions, snapshotText, NODE, watch, startCpu, stopCpu, endCpu, cpuOptions, startHeap, startOnlyHeap, heapOptions, heapProfile, programHeapProfile, isHeapSampling, endHeap, heapTree, kObjectSize, heapSnapshot, profileName, startFromOptions };
