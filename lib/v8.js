'use strict';
// node:v8. The serializer writes V8's own format; heap figures describe bode's heap under the
// names Node uses, and what only V8 has (profilers, natives syntax) says it is unavailable.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } } = require('internal/errors');
const { validateString, validateObject, validateOneOf, validateFunction, validateUint32 } = require('internal/validators');
const serdes = require('internal/serdes'), { Writer, Reader, viewSpan, describe, isOpaque, quietly, NO_ROOM } = serdes;
const FastBuffer = Buffer[Symbol.species];

const requireNew = (target, name) => { if (target === undefined) throw Object.assign(new TypeError(`Class constructor ${name} cannot be invoked without 'new'`), { code: 'ERR_CONSTRUCT_CALL_REQUIRED' }); };
const isView = ArrayBuffer.isView;
const bytesOf = (v) => { const [b, o, n] = viewSpan(v, sys.kindOf(v)); return new FastBuffer(b, o, n); };

// Callable only with `new`, with the message Node gives.
function constructorOf(Class, name) {
  const F = function(...args) { requireNew(new.target, name); return Reflect.construct(Class, args, new.target); };
  Object.defineProperty(F, 'name', { value: name });
  F.prototype = Class.prototype;
  Object.defineProperty(F, 'prototype', { writable: false });
  // its functions are native in Node: enumerable, and without a length
  for (const k of Reflect.ownKeys(Class.prototype)) if (k !== 'constructor') { Object.defineProperty(Class.prototype[k], 'length', { value: 0 }); Object.defineProperty(Class.prototype, k, { enumerable: true }); }
  Object.defineProperty(F, 'length', { value: Class.length });
  delete Class.prototype.constructor;
  Object.defineProperty(Class.prototype, 'constructor', { value: F, writable: true, configurable: true, enumerable: false });
  return F;
}

const writers = new WeakMap(), readers = new WeakMap();
const writerOf = (s) => { const w = writers.get(s); if (w === undefined) throw new TypeError('Illegal invocation'); return w; };
const readerOf = (s) => { const r = readers.get(s); if (r === undefined) throw new TypeError('Illegal invocation'); return r; };

const Serializer = constructorOf(class {
  constructor() {
    writers.set(this, new Writer({
      host: (value) => {
        if (typeof this._writeHostObject !== 'function') throw this._getDataCloneError(`${describe(value)} could not be cloned.`);
        this._writeHostObject(value);
      },
      isHost: isHostObject,
      shared: (b) => { if (typeof this._getSharedArrayBufferId !== 'function') return undefined; return this._getSharedArrayBufferId(b); },
      fail: (message) => { throw this._getDataCloneError(message); },
    }));
  }
  writeHeader() { writerOf(this).header(); }
  writeValue(v) { writerOf(this).value(v); return true; }
  releaseBuffer() { return writerOf(this).release(); }
  transferArrayBuffer(id, buffer) { (writerOf(this).transfer ??= new Map()).set(buffer, id >>> 0); }
  writeUint32(n) { writerOf(this).varint(n >>> 0); }
  writeUint64(hi, lo) { writerOf(this).varbig((BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0)); }
  writeDouble(n) { writerOf(this).double(Number(n)); }
  writeRawBytes(source) {
    if (!isView(source)) throw new ERR_INVALID_ARG_TYPE_PLAIN('source must be a TypedArray or a DataView');
    writerOf(this).raw(bytesOf(source));
  }
  _setTreatArrayBufferViewsAsHostObjects(on) { writerOf(this).viewsAreHost = !!on; }
}, 'Serializer');
Serializer.prototype._getDataCloneError = Error;

const Deserializer = constructorOf(class {
  constructor(buffer) {
    if (!isView(buffer)) throw new ERR_INVALID_ARG_TYPE_PLAIN('buffer must be a TypedArray or a DataView');
    this.buffer = buffer;
    readers.set(this, new Reader(bytesOf(buffer), {
      host: () => { if (typeof this._readHostObject !== 'function') throw new Error('Unable to deserialize cloned data.'); return this._readHostObject(); },
      shared: (id) => this._getSharedArrayBufferFromId?.(id),
    }));
  }
  readHeader() { return readerOf(this).header(); }
  readValue() { return readerOf(this).whole(); }
  getWireFormatVersion() { return readerOf(this).version; }
  transferArrayBuffer(id, buffer) { (readerOf(this).transfer ??= new Map()).set(id >>> 0, buffer); }
  readUint32() { return readChecked(this, 'ReadUint32', (r) => r.varint()); }
  readUint64() { return readChecked(this, 'ReadUint64', (r) => { const n = r.varbig(); return [Number(n >> 32n), Number(n & 0xffffffffn)]; }); }
  readDouble() { return readChecked(this, 'ReadDouble', (r) => r.double()); }
  /** The offset of the next `length` bytes, which are skipped. */
  _readRawBytes(length) { return readChecked(this, 'ReadRawBytes', (r) => { const at = r.at; r.bytes(length); return at; }); }
}, 'Deserializer');
Deserializer.prototype.readRawBytes = function readRawBytes(length) {
  const at = this._readRawBytes(length), all = bytesOf(this.buffer);
  return new FastBuffer(all.buffer, all.byteOffset + at, length);
};

function ERR_INVALID_ARG_TYPE_PLAIN(message) { const e = new TypeError(message); e.code = 'ERR_INVALID_ARG_TYPE'; return e; }
function readChecked(self, name, read) {
  const r = readerOf(self);
  try { return read(r); } catch { throw new Error(`${name}() failed`); }
}
const kHostObject = require('internal/options').kHostObject; // objects that stand for native ones
const { hostKinds } = require('internal/options');
const isNative = (v) => { for (let i = 0; i < hostKinds.length; i++) if (hostKinds[i](v)) return true; return writers.has(v) || readers.has(v); };
const isHostObject = (v) => v === sys.environment || quietly(v, kHostObject) === true || isNative(v);

// ---- typed arrays as host objects, so that a Buffer comes back as a Buffer

const viewTypes = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'DataView', 'FastBuffer', 'BigInt64Array', 'BigUint64Array', 'Float16Array'];

/** Follows the types of views; then come a certificate and those that were sent with it. */
const kCertificateTag = viewTypes.length;
class DefaultSerializer extends Serializer {
  constructor() { super(); this._setTreatArrayBufferViewsAsHostObjects(true); }
  _writeHostObject(v) {
    let index = 10;
    if (!isView(v) && quietly(v, kHostObject) === true) {
      const { isX509Certificate, getX509CertificateSnapshot } = require('internal/crypto/x509');
      if (isX509Certificate(v)) {
        const chain = getX509CertificateSnapshot(v);
        this.writeUint32(kCertificateTag);
        this.writeUint32(chain.length);
        for (const der of chain) { this.writeUint32(der.length); this.writeRawBytes(der); }
        return;
      }
    }
    if (!isView(v)) throw new this._getDataCloneError(`Unserializable host object: ${require('internal/inspect').inspect(v)}`);
    if (v.constructor !== Buffer && v.constructor !== FastBuffer) index = viewTypes.indexOf(sys.kindOf(v));
    this.writeUint32(index);
    this.writeUint32(v.byteLength);
    this.writeRawBytes(bytesOf(v));
  }
}

class DefaultDeserializer extends Deserializer {
  _readHostObject() {
    const tag = this.readUint32();
    if (tag === kCertificateTag) return require('internal/crypto/x509').createX509CertificateFromSnapshot(Array.from({ length: this.readUint32() }, () => Buffer.from(this.readRawBytes(this.readUint32()))));
    const name = viewTypes[tag], length = this.readUint32(), at = this._readRawBytes(length);
    const C = name === 'FastBuffer' ? FastBuffer : globalThis[name], size = C.BYTES_PER_ELEMENT || 1;
    const all = bytesOf(this.buffer), offset = all.byteOffset + at;
    if (offset % size === 0) return new C(all.buffer, offset, length / size);
    const copy = Buffer.allocUnsafeSlow(length); // realign
    copy.set(all.subarray(at, at + length));
    return new C(copy.buffer, copy.byteOffset, length / size);
  }
}

const { _writeHostObject } = DefaultSerializer.prototype, { _readHostObject } = DefaultDeserializer.prototype;
function pack(value, Way, tagged) {
  if (DefaultSerializer.prototype._writeHostObject === _writeHostObject) {
    const bytes = sys.serialize(value, 0, Buffer.prototype, (v) => v[kHostObject] === true || isOpaque(v) || isNative(v), undefined, false, tagged);
    if (bytes === null) throw new Error(NO_ROOM);
    if (bytes !== undefined) return new FastBuffer(bytes);
  }
  const s = new Way();
  s.writeHeader(); s.writeValue(value);
  return s.releaseBuffer();
}
function serialize(value) { return pack(value, DefaultSerializer, false); }
function unpack(buffer, Way, tagged) {
  if (isView(buffer) && DefaultDeserializer.prototype._readHostObject === _readHostObject) {
    const value = sys.deserialize(buffer, 0, Buffer.prototype, undefined, tagged);
    if (value !== buffer) return value;
  }
  const d = new Way(buffer);
  d.readHeader();
  return d.readValue();
}
function deserialize(buffer) { return unpack(buffer, DefaultDeserializer, false); }

// Messages between processes (`serialization: 'advanced'`) have a number before each host object: 0 for a view, and 1 for all others, of which only the own properties are sent.
class Sender extends DefaultSerializer {
  _writeHostObject(v) {
    this.writeUint32(isView(v) ? 0 : 1);
    if (isView(v)) super._writeHostObject(v); else this.writeValue({ ...v });
  }
}
class Receiver extends DefaultDeserializer {
  _readHostObject() { return this.readUint32() === 0 ? super._readHostObject() : this.readValue(); }
}
serdes.toProcess = (value) => pack(value, Sender, true);
serdes.fromProcess = (buffer) => unpack(buffer, Receiver, true);

// ---- heap figures

const currentFigures = () => { const [used, external, contexts, since, raised] = sys.heapStats(); return [used, external, since, contexts, raised]; };
let allocated = 0, heapLimit, youngLimit;
function figures([used, external, since, contexts, raised = 0] = currentFigures()) {
  if (heapLimit === undefined) {
    const options = require('internal/options');
    const { maxOldGenerationSizeMb: old, maxYoungGenerationSizeMb: young } = require('worker_threads').resourceLimits;
    // V8's young generation: three spaces whose size is a power of two
    const semi = young ? 2 ** Math.max(0, Math.ceil(Math.log2(young / 3))) : options.getOption('--max-semi-space-size') || 32;
    youngLimit = semi * 3 * 1048576;
    heapLimit = old !== undefined ? old * 1048576 + youngLimit : Math.floor(options.heapLimit()) * 1048576 + (options.getOption('--max-heap-size') ? 0 : youngLimit);
  }
  allocated = Math.max(allocated, used + since * 48);
  return { used, external, contexts, limit: heapLimit + raised, young: Math.min(since * 160, used, youngLimit), total: Math.ceil(used / 262144) * 262144 };
}
const getHeapStatistics = () => statisticsOf(figures());
function statisticsOf(f) {
  return {
    total_heap_size: f.total, total_heap_size_executable: 0, total_physical_size: f.total, total_available_size: Math.max(0, f.limit - f.used),
    used_heap_size: f.used, heap_size_limit: f.limit, malloced_memory: f.external, peak_malloced_memory: f.external, does_zap_garbage: 0,
    number_of_native_contexts: f.contexts, number_of_detached_contexts: 0, total_global_handles_size: 0, used_global_handles_size: 0,
    external_memory: f.external, total_allocated_bytes: allocated,
  };
}
const spaces = ['read_only_space', 'new_space', 'old_space', 'code_space', 'shared_space', 'trusted_space', 'shared_trusted_space', 'new_large_object_space', 'large_object_space', 'code_large_object_space', 'shared_large_object_space', 'shared_trusted_large_object_space', 'trusted_large_object_space'];
/** bode has one space. What was made since the last collection is reported as V8's new space, up to the size that may have. */
const getHeapSpaceStatistics = () => spacesOf(figures());
function spacesOf(f) {
  return spaces.map((space_name) => {
    const used = space_name === 'old_space' ? f.used - f.young : space_name === 'new_space' ? f.young : 0, size = space_name === 'old_space' ? f.total - f.young : used;
    return { space_name, space_size: size, space_used_size: used, space_available_size: size - used, physical_space_size: size };
  });
}
const getHeapCodeStatistics = () => ({ code_and_metadata_size: 0, bytecode_and_metadata_size: 0, external_script_source_size: 0, cpu_profiler_metadata_size: 0 });
function getCppHeapStatistics(type = 'detailed') {
  validateOneOf(type, 'type', ['brief', 'detailed']);
  const out = { committed_size_bytes: 0, resident_size_bytes: 0, used_size_bytes: 0, space_statistics: [], type_names: [], detail_level: type };
  return out;
}

// ---- heap snapshots

function getHeapSnapshot(options) {
  const { checkSnapshotOptions, snapshotText } = require('internal/profiler');
  checkSnapshotOptions(options);
  const { Readable } = require('stream');
  const text = snapshotText(options);
  let sent = false;
  class HeapSnapshotStream extends Readable {}
  return new HeapSnapshotStream({ highWaterMark: Math.max(65536, text.length), read() { if (sent) this.push(null); else { sent = true; this.push(text); } } });
}
function writeHeapSnapshot(filename, options) {
  const { checkSnapshotOptions, snapshotText } = require('internal/profiler');
  const fs = require('fs');
  if (filename !== undefined) filename = require('internal/fs_utils').getValidatedPath(filename);
  checkSnapshotOptions(options);
  if (filename === undefined) {
    require('internal/process/permission').check('fs.write', process.cwd());
    filename = require('internal/profiler').profileName('Heap', 'heapsnapshot');
  }
  fs.writeFileSync(filename, snapshotText(options), { mode: 0o666 });
  return typeof filename === 'string' ? filename : String(filename);
}
let nearLimit = false;
function setHeapSnapshotNearHeapLimit(limit) {
  validateUint32(limit, 'limit', true);
  require('internal/process/permission').check('fs.write', process.cwd());
  if (nearLimit || require('internal/options').getOption('--heapsnapshot-near-heap-limit') > 0) return; // the first one counts
  nearLimit = true;
  require('internal/heap_limit').setSnapshots(limit);
}
let profilesNearLimit = false;
function setHeapProfileNearHeapLimit(limit) {
  validateUint32(limit, 'limit', true);
  require('internal/process/permission').check('fs.write', process.cwd());
  if (profilesNearLimit) return;
  profilesNearLimit = true;
  require('internal/heap_limit').setProfiles(limit);
}

function queryObjects(ctor, options = {}) {
  validateFunction(ctor, 'constructor');
  if (options !== undefined) validateObject(options, 'options');
  const format = options.format || 'count';
  if (format !== 'count' && format !== 'summary') throw new ERR_INVALID_ARG_VALUE('options.format', format);
  require('internal/util').emitExperimentalWarning('v8.queryObjects()');
  const { prototype } = ctor;
  if (prototype === null || typeof prototype !== 'object') return format === 'count' ? 0 : [];
  const found = sys.objectsUnder(prototype);
  if (format === 'count') return found.length;
  const { inspect } = require('internal/inspect');
  return found.map((o) => inspect(o, { depth: 0 }));
}

// ---- flags

const flags = new Set();
function setFlagsFromString(text) {
  validateString(text, 'flags');
  for (const word of text.split(/\s+/)) {
    if (word === '') continue;
    let name = word.replace(/^--?/, '').replace(/_/g, '-'), on = true;
    if (/^no-?/.test(name)) { on = false; name = name.replace(/^no-?/, ''); }
    if (on) flags.add(name); else flags.delete(name);
    if (name === 'allow-natives-syntax') sys.allowNatives(on);
    if (name === 'js-immutable-arraybuffer' || name === 'harmony' || name === 'js-staging') sys.immutableBuffers(on, false); // for new contexts
    if (/^stack-size=\d+$/.test(name) && !process._isWorker) sys.setStackLimit(Number(name.slice(11)));
    if (name === 'expose-gc') { require('internal/options').setOption('--expose-gc', on); require('internal/process').forThreads.push(on ? '--expose-gc' : '--no-expose-gc'); }
  }
}
function cachedDataVersionTag() {
  let h = 0x811c9dc5; for (const c of `${process.versions.v8} ${[...flags].sort()}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}
function isStringOneByteRepresentation(content) { validateString(content, 'content'); return sys.isOneByte(content); }

// ---- garbage collection and profilers

/** The heap before or after a collection, as GCProfiler reports it. */
function heapAt(row) {
  const f = figures(row), camel = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), v]));
  const { heapSizeLimit, totalHeapSize, totalHeapSizeExecutable, totalPhysicalSize, totalAvailableSize, totalGlobalHandlesSize, usedGlobalHandlesSize, usedHeapSize, mallocedMemory, externalMemory, peakMallocedMemory } = camel(statisticsOf(f));
  return {
    heapStatistics: { totalHeapSize, totalHeapSizeExecutable, totalPhysicalSize, totalAvailableSize, totalGlobalHandlesSize, usedGlobalHandlesSize, usedHeapSize, heapSizeLimit, mallocedMemory, externalMemory, peakMallocedMemory },
    heapSpaceStatistics: spacesOf(f).map((s) => { const { spaceName, spaceSize, spaceUsedSize, spaceAvailableSize, physicalSpaceSize } = camel(s); return { spaceName, spaceSize, spaceUsedSize, spaceAvailableSize, physicalSpaceSize }; }),
  };
}
class GCProfiler {
  #start; #statistics = [];
  #onGc = ({ duration, type, before, after }) => { this.#statistics.push({ gcType: type, beforeGC: heapAt(before), cost: duration / 1000, afterGC: heapAt(after) }); };
  start() {
    if (this.#start !== undefined) return;
    this.#start = Date.now();
    this.#statistics = [];
    require('internal/gc_events').listen(this.#onGc);
  }
  stop() {
    if (this.#start === undefined) return undefined;
    const startTime = this.#start; this.#start = undefined;
    require('internal/gc_events').unlisten(this.#onGc);
    return { version: 1, startTime, statistics: this.#statistics, endTime: Date.now() };
  }
  [Symbol.dispose]() { this.stop(); }
}
class SyncCPUProfileHandle {
  #run;
  constructor(run) { this.#run = run; }
  stop() {
    if (this.#run === undefined) return undefined;
    const run = this.#run;
    this.#run = undefined;
    return JSON.stringify(require('internal/profiler').stopCpu(run, true));
  }
  [Symbol.dispose]() { this.stop(); }
}
class SyncHeapProfileHandle {
  #stopped = false;
  stop() {
    if (this.#stopped) return undefined;
    this.#stopped = true;
    return require('internal/profiler').programHeapProfile();
  }
  [Symbol.dispose]() { this.stop(); }
}
function startCpuProfile(options) {
  const { cpuOptions, startCpu } = require('internal/profiler'), { interval, maxSamples } = cpuOptions(options);
  return new SyncCPUProfileHandle(startCpu(interval, maxSamples));
}
function startHeapProfile(options) {
  const { heapOptions, startOnlyHeap } = require('internal/profiler');
  startOnlyHeap(heapOptions(options));
  return new SyncHeapProfileHandle();
}

// without NODE_V8_COVERAGE these do nothing
const takeCoverage = () => { if (process.env.NODE_V8_COVERAGE) require('internal/coverage').write(); };
const stopCoverage = () => { if (process.env.NODE_V8_COVERAGE) require('internal/coverage').stop(); };

module.exports = {
  cachedDataVersionTag, getHeapSnapshot, getHeapStatistics, getHeapSpaceStatistics, getHeapCodeStatistics, getCppHeapStatistics, setFlagsFromString,
  Serializer, Deserializer, DefaultSerializer, DefaultDeserializer, deserialize, takeCoverage, stopCoverage, serialize, writeHeapSnapshot,
  promiseHooks: require('internal/promise_hooks'), queryObjects, startupSnapshot: require('internal/snapshot').namespace, setHeapSnapshotNearHeapLimit, setHeapProfileNearHeapLimit, GCProfiler, isStringOneByteRepresentation,
  startCpuProfile, startHeapProfile,
};
