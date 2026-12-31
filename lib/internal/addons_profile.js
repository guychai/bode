'use strict';
// v8::CpuProfiler and the sampling of v8::HeapProfiler for native addons. A profile becomes one block of memory, in
// which places are offsets from its start; src/v8_profile.blood copies it and reads what the addon asks for.
const profiler = require('internal/profiler');

class Block {
  #bytes = Buffer.alloc(4096);
  size;
  #texts = new Map();
  constructor(size) { this.size = size; }
  /** Room for `n` bytes at a multiple of 8. */
  room(n) {
    const at = this.size + 7 & ~7;
    this.size = at + n;
    if (this.size > this.#bytes.length) this.#bytes = Buffer.concat([this.#bytes, Buffer.alloc(this.size)]);
    return at;
  }
  u32(at, v) { this.#bytes.writeUInt32LE(v >>> 0, at); }
  i64(at, v) { this.#bytes.writeBigInt64LE(BigInt(Math.trunc(v)), at); }
  /** A C string. */
  text(s) {
    let at = this.#texts.get(s);
    if (at === undefined) {
      const b = Buffer.from(s);
      at = this.room(b.length + 1);
      this.#bytes.set(b, at);
      this.#texts.set(s, at);
    }
    return at;
  }
  list(values) {
    const at = this.room(values.length * 4);
    values.forEach((v, i) => this.u32(at + i * 4, v));
    return at;
  }
  bytes() { return new Uint8Array(this.#bytes.subarray(0, this.size)); }
}

/** The name of a script as V8 has it, where the inspector's protocol has a URL. */
const fileName = ({ scriptId, url }) => (scriptId === '0' ? url : require('internal/inspector/agent').scriptOf(scriptId)?.name ?? url);

// ---- CPU profiles

const kRoot = 64, kNodeSize = 64, kStarted = 0, kAlreadyStarted = 1;
const kSource = { __proto__: null, '(root)': 3, '(idle)': 3, '(program)': 3, '(garbage collector)': 3 };
const runs = new Map(); // id -> { run, title, record }
let lastId = 0;

/** [id, status] of a new profile; its title is undefined when the addon gave none. */
function start(title, interval, max, record) {
  for (const [id, r] of runs) if (title !== undefined && r.title === title) return [id, kAlreadyStarted];
  runs.set(++lastId, { run: profiler.startCpu(interval || 1000, max === 0xffffffff ? Infinity : max), title, record });
  return [lastId, kStarted];
}
/** Ends the profile with an id or a title, the last one without a title: its block, or undefined. */
function stop(which) {
  const id = typeof which === 'number' ? which : [...runs].findLast(([, r]) => which === '' || r.title === which)?.[0], found = runs.get(id);
  if (found === undefined) return undefined;
  runs.delete(id);
  const { nodes, startTime, endTime, ...sampled } = profiler.endCpu(found.run), { samples, times } = found.record ? sampled : { samples: [], times: [] };
  const b = new Block(kRoot), at = new Map();
  for (const n of nodes) at.set(n.id, b.room(kNodeSize));
  for (const n of nodes) {
    const o = at.get(n.id), { functionName, scriptId, lineNumber, columnNumber } = n.callFrame, url = fileName(n.callFrame), children = (n.children ?? []).map((c) => at.get(c)), ticks = n.positionTicks ?? [];
    b.u32(o, o); b.u32(o + 4, b.text(functionName)); b.u32(o + 8, b.text(url));
    [Number(scriptId), lineNumber + 1, columnNumber + 1, n.hitCount, n.id].forEach((v, i) => b.u32(o + 12 + i * 4, v));
    for (const c of children) b.u32(c + 32, o);
    b.u32(o + 36, children.length); b.u32(o + 40, b.list(children));
    b.u32(o + 44, ticks.length); b.u32(o + 48, b.list(ticks.flatMap(({ line, ticks: hits }) => [line, 0, hits])));
    b.u32(o + 52, kSource[functionName] ?? (url.startsWith('node:') ? 1 : 0));
  }
  b.i64(0, startTime); b.i64(8, endTime);
  b.u32(16, samples.length); b.u32(20, b.list(samples.map((s) => at.get(s))));
  const when = b.room(samples.length * 8);
  times.forEach((t, i) => b.i64(when + i * 8, t));
  b.u32(24, when); b.u32(32, b.text(found.title ?? '')); b.u32(48, b.size);
  return b.bytes();
}
/** CpuProfile::Serialize(): the profile in such a block as a .cpuprofile. */
function text(block) {
  const b = Buffer.from(block), u32 = (at) => b.readUInt32LE(at), time = (at) => Number(b.readBigInt64LE(at));
  const string = (at) => b.toString('utf8', at, b.indexOf(0, at)), list = (n, at, size, f) => Array.from({ length: n }, (_, i) => f(at + i * size));
  const nodes = [], id = (o) => u32(o + 28);
  const add = (o) => {
    const children = list(u32(o + 36), u32(o + 40), 4, u32), ticks = list(u32(o + 44), u32(o + 48), 12, (at) => ({ line: u32(at), ticks: u32(at + 8) }));
    nodes.push({
      id: id(o), hitCount: u32(o + 24), callFrame: { functionName: string(u32(o + 4)), scriptId: u32(o + 12), url: string(u32(o + 8)), lineNumber: u32(o + 16) - 1, columnNumber: u32(o + 20) - 1 },
      ...(children.length > 0 && { children: children.map(id) }), ...(ticks.length > 0 && { positionTicks: ticks }),
    });
    return children;
  };
  for (const waiting = [kRoot]; waiting.length > 0;) for (const c of add(waiting.pop())) waiting.push(c);
  nodes.sort((x, y) => x.id - y.id);
  const n = u32(16), startTime = time(0), times = list(n, u32(24), 8, time);
  return Buffer.from(JSON.stringify({ nodes, startTime, endTime: time(8), samples: list(n, u32(20), 4, (at) => id(u32(at))), timeDeltas: times.map((t, i) => t - (i > 0 ? times[i - 1] : startTime)) }));
}
/** Profiles that nobody can end any more. */
function dispose() { for (const { run } of runs.values()) profiler.endCpu(run); runs.clear(); }

// ---- allocations

const kProfileNode = 88, kAllocation = 16, kSample = 40, kProfile = 40;

function heapStart(interval, depth, all) {
  if (profiler.isHeapSampling()) return false;
  profiler.startHeap(interval, depth, all);
  return true;
}
/**
 * What was allocated so far: [block, places that hold offsets and have to become addresses, places that take the
 * handle of a string, those strings].
 */
function heapProfile() {
  if (!profiler.isHeapSampling()) return undefined;
  const { head, list: made, at } = profiler.heapTree(false), b = new Block(kProfile), places = [], slots = [], texts = [];
  const pointer = (at, to) => { b.i64(at, to); places.push(at); };
  const vector = (at, from, bytes) => { pointer(at, from); pointer(at + 8, from + bytes); pointer(at + 16, from + bytes); };
  // of each stack how many samples there were with how many objects: there may be a sample for each object
  const own = new Map(), sizesOf = (node) => own.getOrInsertComputed(node, () => new Map()), count = made.length / 2;
  for (let i = 0; i < made.length; i += 2) { const sizes = sizesOf(at(made[i])), n = made[i + 1]; sizes.set(n, (sizes.get(n) ?? 0) + 1); }
  const add = (node) => {
    const { callFrame: { functionName, scriptId, lineNumber, columnNumber }, id, children } = node;
    let { url } = node.callFrame;
    url = fileName({ scriptId, url });
    const o = b.room(kProfileNode), list = [...own.get(node) ?? []], below = b.room(children.length * 8), sums = b.room(list.length * kAllocation);
    slots.push(o, o + 8); texts.push(functionName, url);
    [Number(scriptId), 0, lineNumber + 1, columnNumber + 1, id].forEach((v, i) => b.u32(o + 16 + i * 4, v));
    vector(o + 40, below, children.length * 8); vector(o + 64, sums, list.length * kAllocation);
    list.forEach(([n, times], i) => { b.i64(sums + i * kAllocation, n * profiler.kObjectSize); b.u32(sums + i * kAllocation + 8, times); });
    children.forEach((c, i) => pointer(below + i * 8, add(c)));
    return o;
  };
  pointer(8, add(head));
  // node, size, 1, number and 1 of each sample, at multiples of 8
  const all = b.room(count * kSample);
  vector(16, all, count * kSample);
  const bytes = b.bytes(), words = new Uint32Array(bytes.buffer, all, count * (kSample / 4));
  for (let i = 0; i < count; i++) {
    const w = i * (kSample / 4), size = made[2 * i + 1] * profiler.kObjectSize;
    words[w] = at(made[2 * i]).id;
    words[w + 2] = size; words[w + 3] = size / 0x100000000;
    words[w + 4] = words[w + 8] = 1;
    words[w + 6] = i + 1;
  }
  return [bytes, Uint32Array.from(places), Uint32Array.from(slots), texts];
}
function heapStop() { if (profiler.isHeapSampling()) profiler.endHeap(); }

module.exports = { start, stop, text, dispose, heapStart, heapProfile, heapStop };
