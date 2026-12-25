'use strict';
// node:v8. The serializer writes V8's own format; heap figures describe bode's heap under the
// names Node uses, and what only V8 has (profilers, natives syntax) says it is unavailable.
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, ERR_CONSTRUCT_CALL_REQUIRED } } = require('internal/errors');
const { validateString, validateObject, validateOneOf, validateFunction, validateBoolean, validateUint32, validateInteger, validateInt32 } = require('internal/validators');
const { Writer, Reader, viewSpan, describe } = require('internal/serdes');
const FastBuffer = Buffer[Symbol.species];

const requireNew = (target, name) => { if (target === undefined) throw new ERR_CONSTRUCT_CALL_REQUIRED(name); };
const isView = ArrayBuffer.isView;
const bytesOf = (v) => { const [b, o, n] = viewSpan(v, sys.kindOf(v)); return new FastBuffer(b, o, n); };

// Callable only with `new`, with the message Node gives.
function constructorOf(Class, name) {
  const F = function(...args) { requireNew(new.target, name); return Reflect.construct(Class, args, new.target); };
  Object.defineProperty(F, 'name', { value: name });
  F.prototype = Class.prototype;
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
  readValue() { return readerOf(this).value(); }
  getWireFormatVersion() { return readerOf(this).version; }
  transferArrayBuffer(id, buffer) { (readerOf(this).transfer ??= new Map()).set(id >>> 0, buffer); }
  readUint32() { return readChecked(this, 'ReadUint32', (r) => r.varint()); }
  readUint64() { return readChecked(this, 'ReadUint64', (r) => { const n = r.varbig(); return [Number(n >> 32n), Number(n & 0xffffffffn)]; }); }
  readDouble() { return readChecked(this, 'ReadDouble', (r) => r.double()); }
  /** The offset of the next `length` bytes, which are skipped. */
  _readRawBytes(length) { return readChecked(this, 'ReadRawBytes', (r) => { const at = r.at; r.bytes(length); return at; }); }
  readRawBytes(length) {
    const at = this._readRawBytes(length), all = bytesOf(this.buffer);
    return new FastBuffer(all.buffer, all.byteOffset + at, length);
  }
}, 'Deserializer');

function ERR_INVALID_ARG_TYPE_PLAIN(message) { const e = new TypeError(message); e.code = 'ERR_INVALID_ARG_TYPE'; return e; }
function readChecked(self, name, read) {
  const r = readerOf(self), at = r.at;
  try { return read(r); } catch { r.at = at; throw new Error(`${name}() failed`); }
}
const kHostObject = Symbol.for('bode.hostObject'); // objects that stand for native ones
const isHostObject = (v) => v[kHostObject] === true;

// ---- typed arrays as host objects, so that a Buffer comes back as a Buffer

const viewTypes = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'DataView', 'FastBuffer', 'BigInt64Array', 'BigUint64Array', 'Float16Array'];

/** Follows the types of views; then come a certificate and those that were sent with it. */
const kCertificateTag = viewTypes.length;
class DefaultSerializer extends Serializer {
  constructor() { super(); this._setTreatArrayBufferViewsAsHostObjects(true); }
  _writeHostObject(v) {
    let index = 10;
    if (!isView(v) && v[kHostObject] === true) {
      const { isX509Certificate, getX509CertificateSnapshot } = require('internal/crypto/x509');
      if (isX509Certificate(v)) {
        const chain = getX509CertificateSnapshot(v);
        this.writeUint32(kCertificateTag);
        this.writeUint32(chain.length);
        for (const der of chain) { this.writeUint32(der.length); this.writeRawBytes(der); }
        return;
      }
    }
    if (!isView(v)) throw new Error(`Unserializable host object: ${require('internal/inspect').inspect(v)}`);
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

function serialize(value) {
  const s = new DefaultSerializer();
  s.writeHeader(); s.writeValue(value);
  return s.releaseBuffer();
}
function deserialize(buffer) {
  const d = new DefaultDeserializer(buffer);
  d.readHeader();
  return d.readValue();
}

// ---- heap figures

let allocated = 0, heapLimit, youngLimit = 50331648;
function figures() {
  const [used, external, contexts, since] = sys.heapStats();
  const rss = process.memoryUsage.rss();
  if (heapLimit === undefined) {
    const options = require('internal/options');
    const { maxOldGenerationSizeMb: old, maxYoungGenerationSizeMb: young } = require('worker_threads').resourceLimits;
    heapLimit = old !== undefined ? (old + young) * 1048576 : options.heapLimit() * 1048576 + (options.getOption('--max-heap-size') ? 0 : 50331648);
    if (young !== undefined) youngLimit = young * 1048576;
  }
  allocated = Math.max(allocated, used + since * 48);
  return { used, external, contexts, young: Math.min(since * 160, used, youngLimit), total: Math.ceil(used / 262144) * 262144, rss };
}
function getHeapStatistics() {
  const f = figures();
  return {
    total_heap_size: f.total, total_heap_size_executable: 0, total_physical_size: f.total, total_available_size: Math.max(0, heapLimit - f.used),
    used_heap_size: f.used, heap_size_limit: heapLimit, malloced_memory: f.external, peak_malloced_memory: f.external, does_zap_garbage: 0,
    number_of_native_contexts: f.contexts, number_of_detached_contexts: 0, total_global_handles_size: 0, used_global_handles_size: 0,
    external_memory: f.external, total_allocated_bytes: allocated,
  };
}
const spaces = ['read_only_space', 'new_space', 'old_space', 'code_space', 'shared_space', 'trusted_space', 'shared_trusted_space', 'new_large_object_space', 'large_object_space', 'code_large_object_space', 'shared_large_object_space', 'shared_trusted_large_object_space', 'trusted_large_object_space'];
/** bode has one space. What was made since the last collection is reported as V8's new space, up to the size that may have. */
function getHeapSpaceStatistics() {
  const f = figures();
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

// ---- heap snapshots: the shape Chrome's tools read, with one node per class of object

function snapshotText() {
  const meta = {
    node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'detachedness'],
    node_types: [['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'], 'string', 'number', 'number', 'number', 'number'],
    edge_fields: ['type', 'name_or_index', 'to_node'], edge_types: [['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'], 'string_or_number', 'node'],
    trace_function_info_fields: ['function_id', 'name', 'script_name', 'script_id', 'line', 'column'], trace_node_fields: ['id', 'function_info_index', 'count', 'size', 'children'],
    sample_fields: ['timestamp_us', 'last_assigned_id'], location_fields: ['object_index', 'script_id', 'line', 'column'],
  };
  const f = figures(), strings = [''], nodes = [], edges = [];
  const name = (s) => { const i = strings.indexOf(s); return i < 0 ? strings.push(s) - 1 : i; };
  const parts = [[3, 'Object', f.used], [8, 'ArrayBuffer', f.external], [3, 'global', 0]];
  nodes.push(9, name('(GC roots)'), 1, 0, parts.length, 0);
  parts.forEach(([type, n, size], i) => { nodes.push(type, name(n), 3 + i * 2, size, 0, 0); edges.push(1, i + 1, (i + 1) * 6); });
  return JSON.stringify({ snapshot: { meta, node_count: nodes.length / 6, edge_count: edges.length / 3, trace_function_count: 0 }, nodes, edges, trace_function_infos: [], trace_tree: [], samples: [], locations: [], strings });
}
function heapSnapshotOptions(options) {
  if (options === undefined) return;
  validateObject(options, 'options');
  const { exposeInternals = false, exposeNumericValues = false } = options;
  validateBoolean(exposeInternals, 'options.exposeInternals');
  validateBoolean(exposeNumericValues, 'options.exposeNumericValues');
}
function getHeapSnapshot(options) {
  heapSnapshotOptions(options);
  const { Readable } = require('stream');
  const text = Buffer.from(snapshotText());
  let sent = false;
  return new Readable({ highWaterMark: Math.max(65536, text.length), read() { if (sent) this.push(null); else { sent = true; this.push(text); } } });
}
let snapshotCount = 0;
function writeHeapSnapshot(filename, options) {
  const fs = require('fs');
  if (filename !== undefined) filename = require('internal/fs_utils').getValidatedPath(filename);
  heapSnapshotOptions(options);
  if (filename === undefined) {
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    filename = `Heap.${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}.${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${process.pid}.${require('worker_threads').threadId}.${String(++snapshotCount).padStart(3, '0')}.heapsnapshot`;
  }
  fs.writeFileSync(filename, snapshotText(), { mode: 0o666 });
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
function setHeapProfileNearHeapLimit(limit) { validateUint32(limit, 'limit', true); require('internal/process/permission').check('fs.write', process.cwd()); }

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
    if (name === 'expose-gc') require('internal/options').setOption('--expose-gc', on);
  }
}
function cachedDataVersionTag() {
  let h = 0x811c9dc5; for (const c of `${process.versions.v8} ${[...flags].sort()}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}
function isStringOneByteRepresentation(content) { validateString(content, 'content'); return sys.isOneByte(content); }

// ---- garbage collection and profilers

class GCProfiler {
  #start; #stopped = false;
  start() { if (this.#start === undefined && !this.#stopped) this.#start = Date.now(); }
  /** bode does not record single collections, so `statistics` is empty. */
  stop() {
    if (this.#start === undefined) return undefined;
    const startTime = this.#start; this.#start = undefined; this.#stopped = true;
    return { version: 1, startTime, statistics: [], endTime: Date.now() };
  }
  [Symbol.dispose]() { this.stop(); }
}
function startCpuProfile(options) {
  if (options !== undefined) {
    validateObject(options, 'options');
    const { sampleInterval, maxBufferSize } = options;
    if (sampleInterval !== undefined) validateUint32(sampleInterval, 'options.sampleInterval', true);
    if (maxBufferSize !== undefined) validateUint32(maxBufferSize, 'options.maxBufferSize', true);
  }
  throw new ERR_FEATURE_UNAVAILABLE_ON_PLATFORM('v8.startCpuProfile()');
}
function startHeapProfile(options) {
  if (options !== undefined) {
    validateObject(options, 'options');
    const { sampleInterval = 512 * 1024, stackDepth = 16, forceGC = false, includeObjectsCollectedByMajorGC = false, includeObjectsCollectedByMinorGC = false } = options;
    validateInteger(sampleInterval, 'options.sampleInterval', 1);
    validateInt32(stackDepth, 'options.stackDepth', 0);
    validateBoolean(forceGC, 'options.forceGC');
    validateBoolean(includeObjectsCollectedByMajorGC, 'options.includeObjectsCollectedByMajorGC');
    validateBoolean(includeObjectsCollectedByMinorGC, 'options.includeObjectsCollectedByMinorGC');
  }
  throw new ERR_FEATURE_UNAVAILABLE_ON_PLATFORM('v8.startHeapProfile()');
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
Object.defineProperties(module.exports, { _snapshotText: { value: snapshotText, enumerable: false }, _checkSnapshotOptions: { value: heapSnapshotOptions, enumerable: false } });
