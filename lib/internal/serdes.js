'use strict';
// V8's value serialization format (version 15): what v8.serialize() writes, and what messages
// between threads are made of. `delegate` answers for everything the format leaves to its user.

const TAGS = { Int8Array: 0x62, Uint8Array: 0x42, Uint8ClampedArray: 0x43, Int16Array: 0x77, Uint16Array: 0x57, Int32Array: 0x64, Uint32Array: 0x44, Float16Array: 0x68, Float32Array: 0x66, Float64Array: 0x46, BigInt64Array: 0x71, BigUint64Array: 0x51, DataView: 0x3f };
const VIEWS = Object.fromEntries(Object.entries(TAGS).map(([k, v]) => [v, k]));
const VERSION = 15, OLDEST = 13;
const { opaque } = require('internal/worker/js_transferable');
const errorTags = { __proto__: null, EvalError: 0x45, RangeError: 0x52, ReferenceError: 0x46, SyntaxError: 0x53, TypeError: 0x54, URIError: 0x55 };
const errorCtors = { 0x45: EvalError, 0x52: RangeError, 0x46: ReferenceError, 0x53: SyntaxError, 0x54: TypeError, 0x55: URIError };
const { getPrototypeOf, getOwnPropertyDescriptor, hasOwn, keys: keysOf } = Object;
const TypedArray = getPrototypeOf(Uint8Array);
const viewGet = (proto, name) => Function.prototype.call.bind(getOwnPropertyDescriptor(proto, name).get);
const taBuffer = viewGet(TypedArray.prototype, 'buffer'), taOffset = viewGet(TypedArray.prototype, 'byteOffset'), taBytes = viewGet(TypedArray.prototype, 'byteLength');
const dvBuffer = viewGet(DataView.prototype, 'buffer'), dvOffset = viewGet(DataView.prototype, 'byteOffset'), dvBytes = viewGet(DataView.prototype, 'byteLength');
// Buffers and regular expressions are asked in the same way: what a program lays over their properties is not what they are.
const [abBytes, abMost, abResizable, isDetached] = ['byteLength', 'maxByteLength', 'resizable', 'detached'].map((name) => viewGet(ArrayBuffer.prototype, name));
const [sharedBytes, sharedMost, isGrowable] = ['byteLength', 'maxByteLength', 'growable'].map((name) => viewGet(SharedArrayBuffer.prototype, name));
const isShared = (b) => sys.kindOf(b) === 'SharedArrayBuffer';
const bytesIn = (b) => (isShared(b) ? sharedBytes(b) : abBytes(b)), mostIn = (b) => (isShared(b) ? sharedMost(b) : abMost(b)), canResize = (b) => (isShared(b) ? isGrowable(b) : abResizable(b));
const sourceOf = viewGet(RegExp.prototype, 'source');
const flagBits = Object.entries({ hasIndices: 128, global: 1, ignoreCase: 2, multiline: 4, dotAll: 32, unicode: 16, unicodeSets: 256, sticky: 8 }).map(([name, bit]) => [viewGet(RegExp.prototype, name), bit, { hasIndices: 'd', dotAll: 's', unicodeSets: 'v', sticky: 'y', unicode: 'u' }[name] ?? name[0]]);
const mapEntries = Map.prototype.entries, setValues = Set.prototype.values, dateValue = Date.prototype.getTime;
const f64 = new Float64Array(1), f64b = new Uint8Array(f64.buffer);

/** The [buffer, offset, length] a view covers, whatever its own properties say. */
const viewSpan = (v, kind) => (kind === 'DataView' ? [dvBuffer(v), dvOffset(v), dvBytes(v)] : [taBuffer(v), taOffset(v), taBytes(v)]);

/** Whether the buffer shrank so much that a view is not in it any more. */
function behindEnd(v) {
  if (sys.kindOf(v) !== 'DataView' && taBytes(v) > 0) return false;
  try { if (sys.kindOf(v) === 'DataView') DataView.prototype.getInt8.call(v, 0); else TypedArray.prototype.values.call(v); return false; } catch (e) { return !(e instanceof RangeError); }
}

const objectText = Object.prototype.toString;
/** What a property is, found without running any code of the program. */
function quietly(v, key) {
  for (; v !== null && sys.kindOf(v) !== 'Proxy'; v = getPrototypeOf(v)) { const d = getOwnPropertyDescriptor(v, key); if (d !== undefined) return d.value; }
}
const errorText = Error.prototype.toString;
/** An error as text, as V8 has it, where no getter may run. */
function describeError(v) {
  const part = (key, none) => { const p = quietly(v, key); return p === undefined ? none : typeof p === 'string' ? p : describe(p); };
  const name = part('name', 'Error'), message = part('message', '');
  return name && message ? `${name}: ${message}` : name || message;
}
/** What V8 calls a value in "... could not be cloned." and in errors about rejected promises: no code of the program runs. */
function describe(v) {
  for (let ends; v !== null && typeof v !== 'symbol' && (ends = sys.proxyDetails(v)) !== undefined;) v = ends[0];
  if (typeof v === 'symbol') return v.toString();
  if (typeof v === 'function') return Function.prototype.toString.call(v);
  if (v === null || typeof v !== 'object') return String(v);
  const kind = sys.kindOf(v), text = quietly(v, 'toString');
  if (kind === 'Error' || text === errorText) return describeError(v);
  if (text === objectText) {
    const name = typeof quietly(v, 'constructor') === 'function' ? (kind === 'Arguments' ? 'Object' : sys.constructorName(v)) : '';
    if (name) return `#<${name}>`;
  }
  const tag = quietly(v, Symbol.toStringTag);
  return `[object ${typeof tag === 'string' ? tag : kind === 'Iterator Wrapper' || kind === 'Proxy' ? 'Object' : kind}]`;
}
/** Whether a proxy is among the prototypes, so that looking for what is inherited runs its traps. */
function isProxied(v) {
  for (; v !== null; v = getPrototypeOf(v)) if (sys.kindOf(v) === 'Proxy') return true;
  return false;
}
/** Whether an object that looks like a plain one is of a built-in class whose objects stay where they are. `proxied` tells whether `isProxied`. */
function isOpaque(v, proxied = false) {
  if (opaque.has(v) || v === globalThis) return true;
  for (const C of [DisposableStack, AsyncDisposableStack]) if (proxied || v instanceof C) try { getOwnPropertyDescriptor(C.prototype, 'disposed').get.call(v); return true; } catch { /* only made to look like one */ }
  return false;
}

const NO_ROOM = 'Data cannot be cloned, out of memory.';

class Writer {
  /** @param {object} delegate host(value, writer), isHost(value), fail(message), shared(buffer) -> index */
  constructor(delegate) {
    this.delegate = delegate; this.buf = Buffer.allocUnsafeSlow(256); this.at = 0;
    this.ids = new Map(); this.transfer = undefined; this.viewsAreHost = false; this.joined = 0;
  }
  room(n) {
    if (this.at + n <= this.buf.length) return;
    const next = this.take(Math.max(this.buf.length * 2, this.at + n));
    this.buf.copy(next, 0, 0, this.at); this.buf = next;
  }
  take(n) { if (!sys.hasRoom(n)) return this.delegate.fail(NO_ROOM); try { return Buffer.allocUnsafeSlow(n); } catch { return this.delegate.fail(NO_ROOM); } }
  byte(b) { if (this.at === this.buf.length) this.room(1); this.buf[this.at++] = b; }
  varint(n) {
    this.room(10);
    while (n > 0x7f) { this.buf[this.at++] = (n % 128) | 0x80; n = Math.floor(n / 128); }
    this.buf[this.at++] = n;
  }
  varbig(n) { while (n > 0x7fn) { this.byte(Number(n & 0x7fn) | 0x80); n >>= 7n; } this.byte(Number(n)); }
  double(n) { this.room(8); f64[0] = n; for (let i = 0; i < 8; i++) this.buf[this.at++] = f64b[i]; }
  raw(bytes) { this.room(bytes.length); this.buf.set(bytes, this.at); this.at += bytes.length; }
  header() { this.byte(0xff); this.byte(VERSION); }
  release() { const out = this.take(this.at); this.buf.copy(out, 0, 0, this.at); this.buf = Buffer.allocUnsafeSlow(0); this.at = 0; return out; }
  fail(v) { this.delegate.fail(`${describe(v)} could not be cloned.`); }

  string(s) {
    const n = s.length;
    // (what its parts are put together in stays; many small ones count as one large)
    if ((this.joined += n * 2) > 1 << 22) { if (!sys.hasRoom(this.joined)) return this.delegate.fail(NO_ROOM); this.joined = 0; }
    if (sys.isOneByte(s)) { this.byte(0x22); this.varint(n); this.room(n); if (n > 0) this.buf.latin1Write(s, this.at, n); this.at += n; return; }
    let width = 1; for (let x = n * 2; x > 0x7f; x = Math.floor(x / 128)) width++;
    if ((this.at + 1 + width) & 1) this.byte(0);
    this.byte(0x63); this.varint(n * 2); this.room(n * 2); this.buf.ucs2Write(s, this.at, n * 2); this.at += n * 2;
  }
  number(n) {
    if ((n | 0) === n && !Object.is(n, -0)) { this.byte(0x49); this.varint(((n << 1) ^ (n >> 31)) >>> 0); } else { this.byte(0x4e); this.double(n); }
  }
  bigint(n) {
    const neg = n < 0n; if (neg) n = -n;
    const words = []; while (n > 0n) { words.push(n & 0xffffffffffffffffn); n >>= 64n; }
    this.varint(words.length * 16 + (neg ? 1 : 0));
    this.room(words.length * 8);
    for (const w of words) { this.buf.writeBigUInt64LE(w, this.at); this.at += 8; }
  }
  value(v) {
    switch (typeof v) {
      case 'undefined': return this.byte(0x5f);
      case 'boolean': return this.byte(v ? 0x54 : 0x46);
      case 'number': return this.number(v);
      case 'string': return this.string(v);
      case 'bigint': this.byte(0x5a); return this.bigint(v);
      case 'object': return v === null ? this.byte(0x30) : this.object(v);
      default: if (typeof v === 'function' && this.delegate.isHost?.(v)) return this.object(v); return this.fail(v);
    }
  }
  object(v) {
    let id = this.ids.get(v);
    if (id !== undefined) { this.byte(0x5e); this.varint(id); return; }
    const kind = sys.kindOf(v), view = TAGS[kind];
    // a view brings its buffer along, before itself
    if (view !== undefined && !this.viewsAreHost) this.object(viewSpan(v, kind)[0]);
    id = this.ids.size; this.ids.set(v, id);
    if (view !== undefined) { if (this.viewsAreHost) this.host(v); else this.view(v, kind, view); return; }
    if ((kind !== 'Proxy' || v === sys.environment) && this.delegate.isHost?.(v)) return this.host(v);
    if (sys.wasmKind(v) > 0) return this.fail(v);
    switch (kind) {
      case 'Array': return this.array(v);
      case 'Object': return isOpaque(v, isProxied(v)) ? this.fail(v) : this.plain(v);
      case 'Date': this.byte(0x44); return this.double(dateValue.call(v));
      case 'Boolean': return this.byte(Boolean.prototype.valueOf.call(v) ? 0x79 : 0x78);
      case 'Number': this.byte(0x6e); return this.double(Number.prototype.valueOf.call(v));
      case 'BigInt': this.byte(0x7a); return this.bigint(BigInt.prototype.valueOf.call(v));
      case 'String': this.byte(0x73); return this.string(String.prototype.valueOf.call(v));
      case 'RegExp': {
        this.byte(0x52); this.string(sourceOf(v));
        let bits = 0; for (const [has, bit] of flagBits) if (has(v)) bits |= bit;
        return this.varint(bits);
      }
      case 'Map': {
        const all = []; for (const [k, x] of mapEntries.call(v)) all.push(k, x);
        this.byte(0x3b); for (const x of all) this.value(x);
        this.byte(0x3a); return this.varint(all.length);
      }
      case 'Set': {
        const all = [...setValues.call(v)];
        this.byte(0x27); for (const x of all) this.value(x);
        this.byte(0x2c); return this.varint(all.length);
      }
      case 'ArrayBuffer': case 'SharedArrayBuffer': return this.buffer(v);
      case 'Error': return this.error(v);
      default: if (v === sys.environment) return this.plain(v); return this.fail(v);
    }
  }
  properties(v, keys) {
    let n = 0;
    for (const k of keys) {
      if (!hasOwn(v, k)) continue; // an earlier getter removed it
      const x = v[k], i = k >>> 0;
      if (String(i) === k && i !== 0xffffffff) this.number(i); else this.string(k);
      this.value(x); n++;
    }
    return n;
  }
  plain(v) { this.byte(0x6f); const n = this.properties(v, keysOf(v)); this.byte(0x7b); this.varint(n); }
  array(v) {
    const n = v.length, keys = keysOf(v);
    let dense = keys.length >= n; for (let i = 0; dense && i < n; i++) dense = keys[i] === String(i);
    this.byte(dense ? 0x41 : 0x61); this.varint(n);
    let count;
    if (dense) {
      for (let i = 0; i < n; i++) { if (hasOwn(v, i)) this.value(v[i]); else this.byte(0x2d); }
      count = this.properties(v, keys.slice(n)); this.byte(0x24);
    } else { count = this.properties(v, keys); this.byte(0x40); }
    this.varint(count); this.varint(n);
  }
  buffer(b) {
    if (isShared(b)) {
      const i = this.delegate.shared?.(b);
      if (i === undefined) return this.fail(b);
      this.byte(0x75); return this.varint(i);
    }
    const t = this.transfer?.get(b), n = abBytes(b);
    if (n > 0xffffffff && t === undefined) return this.fail(b);
    if (t !== undefined) { this.byte(0x74); return this.varint(t); }
    if (isDetached(b)) return this.delegate.fail('An ArrayBuffer is detached and could not be cloned.');
    if (abResizable(b)) { this.byte(0x7e); this.varint(n); this.varint(abMost(b)); } else { this.byte(sys.isImmutable(b) ? 0x43 : 0x42); this.varint(n); }
    this.raw(new Uint8Array(b));
  }
  view(v, kind, tag) {
    const [b, offset, length] = viewSpan(v, kind), gone = !isShared(b) && isDetached(b);
    if (gone && !this.transfer?.has(b)) return this.delegate.fail('An ArrayBuffer is detached and could not be cloned.');
    if (!gone && behindEnd(v)) return this.delegate.fail(`${kind === 'DataView' ? '#<DataView>' : '[object Object]'} could not be cloned.`);
    const resizable = canResize(b), tracks = resizable && sys.tracksLength(v);
    // (a view that goes to the end of its buffer has no length of its own: a getter may change that of the buffer after it was written)
    this.byte(0x56); this.byte(tag); this.varint(offset); this.varint(tracks ? 0 : length);
    this.varint((tracks ? 1 : 0) | (resizable ? 2 : 0));
  }
  error(e) {
    this.byte(0x72);
    const name = `${e.name}`; // looked up as any code would
    const message = getOwnPropertyDescriptor(e, 'message'), hasCause = hasOwn(e, 'cause'), stack = getOwnPropertyDescriptor(e, 'stack');
    const tag = errorTags[name]; if (tag !== undefined) this.byte(tag);
    if (message !== undefined && 'value' in message) { this.byte(0x6d); this.string(`${message.value}`); }
    const text = stack === undefined ? undefined : e.stack;
    if (typeof text === 'string') { this.byte(0x73); this.string(text); }
    if (hasCause) { this.byte(0x63); this.value(e.cause); }
    this.byte(0x2e);
  }
  host(v) { this.byte(0x5c); this.delegate.host(v, this); }
}

let refused;
const corrupt = () => (refused = new Error('Unable to deserialize cloned data.'));

/** A new buffer with these bytes. */
function bufferOf(bytes, options) {
  let made;
  try { made = new ArrayBuffer(bytes.length, options); } catch { throw corrupt(); } // (there is not enough memory)
  new Uint8Array(made).set(bytes);
  return made;
}
const badVersion = () => new Error('Unable to deserialize cloned data due to invalid or unsupported version.');
class Reader {
  /** @param {object} delegate host(reader), shared(index); `transfer` maps an index to an ArrayBuffer. */
  constructor(bytes, delegate = {}) { this.buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = 0; this.delegate = delegate; this.objects = []; this.version = 0; this.transfer = undefined; this.made = 0; this.flagged = false; }
  header() {
    if (this.buf[this.at] === 0xff) { this.at++; try { this.version = this.varint(); } catch { this.version = 0; } }
    if (this.version > VERSION || this.version < OLDEST) throw badVersion();
    return true;
  }
  byte() { if (this.at >= this.buf.length) throw corrupt(); return this.buf[this.at++]; }
  /** Whether a number may have all of its `most` bytes, and no more: what is above is lost. Where the input could end within it, V8 reads for as long as bytes say that another follows. */
  roomy(most) { return this.buf.length - this.at > most; }
  varint() { const roomy = this.roomy(5); let n = 0; for (let shift = 0; ; shift += 7) { const b = this.byte(); if (shift < 32) n |= (b & 0x7f) << shift; if (b < 0x80 || (roomy && shift === 28)) return n >>> 0; } }
  varbig() { const roomy = this.roomy(10); let n = 0n; for (let shift = 0n; ; shift += 7n) { const b = this.byte(); if (shift < 64n) n |= BigInt(b & 0x7f) << shift; if (b < 0x80 || (roomy && shift === 63n)) return BigInt.asUintN(64, n); } }
  /** What follows within an error, and the kind of a view, are numbers too, of eight bits. */
  small() { const roomy = this.roomy(2), b = this.byte(); if (b < 0x80) return b; let c = this.byte(); const n = (b & 0x7f) | (c << 7 & 0x80); while (c >= 0x80 && !roomy) c = this.byte(); return n; }
  double() { const { buf } = this; if (this.at + 8 > buf.length) throw corrupt(); for (let i = 0; i < 8; i++) f64b[i] = buf[this.at++]; return f64[0]; }
  bytes(n) { if (this.at + n > this.buf.length) throw corrupt(); const s = this.buf.subarray(this.at, this.at + n); this.at += n; return s; }
  tag() { let b; do b = this.byte(); while (b === 0); return b; }
  peek() { let i = this.at; while (this.buf[i] === 0) i++; return this.buf[i]; }
  /** The same where there has to be one. What is not there is not read either: a program can go on from here with other functions. */
  next() { const b = this.peek(); if (b === undefined) throw corrupt(); return b; }
  add(o) { this.objects.push(o); return o; }
  /** The value a program asks for. Some data that call themselves version 13 have the flags of views that came with 14: they are read so if they cannot be read as they should. */
  whole() {
    const { at } = this;
    try { return this.value(); } catch (e) {
      if (e !== refused || this.version !== 13) throw e;
      this.flagged = true;
      this.at = at;
      return this.value();
    }
  }

  /** Where nothing but a string may be, any value is read first. */
  text() { const s = this.value(); if (typeof s !== 'string') throw corrupt(); return s; }
  string(tag) {
    const n = this.varint();
    if (tag === 0x63 && n % 2 !== 0) throw corrupt();
    if ((this.made += n * 2) > 1 << 22) { if (!sys.hasRoom(this.made)) throw corrupt(); this.made = 0; }
    const b = this.bytes(n);
    // (there may be less memory than a moment ago)
    try { return tag === 0x22 ? b.latin1Slice(0, n) : tag === 0x63 ? b.ucs2Slice(0, n) : b.utf8Slice(0, n); } catch { throw corrupt(); }
  }
  bigint() {
    const bits = this.varint(), bytes = this.bytes((bits & 0x7fffffff) >>> 1);
    if (bits === 1) throw corrupt(); // there is no -0n
    let n = 0n; for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
    return bits & 1 ? -n : n;
  }
  value() {
    const v = this.read(this.tag());
    // a view follows the buffer it looks at
    if (this.at < this.buf.length && this.peek() === 0x56 && v !== null && typeof v === 'object' && /^(Shared)?ArrayBuffer$/.test(sys.kindOf(v))) { this.tag(); return this.view(v); }
    return v;
  }
  read(tag) {
    switch (tag) {
      case 0x5f: return undefined;
      case 0x30: return null;
      case 0x54: return true;
      case 0x46: return false;
      case 0x49: { const n = this.varint(); return (n >>> 1) ^ -(n & 1); }
      case 0x55: return this.varint();
      case 0x4e: return this.double();
      case 0x5a: return this.bigint();
      case 0x22: case 0x63: case 0x53: return this.string(tag);
      case 0x3f: this.varint(); return this.value(); // an old check mark
      case 0x5e: { const i = this.varint(); if (i >= this.objects.length) throw corrupt(); return this.objects[i]; }
      case 0x6f: { const o = this.add({}); this.properties(o, 0x7b); return o; }
      case 0x41: case 0x61: return this.array(tag === 0x41);
      case 0x44: return this.add(new Date(this.double()));
      case 0x79: return this.add(Object(true));
      case 0x78: return this.add(Object(false));
      case 0x6e: return this.add(Object(this.double()));
      case 0x7a: return this.add(Object(this.bigint()));
      case 0x73: return this.add(Object(this.text()));
      case 0x52: {
        const slot = this.objects.push(undefined) - 1, source = this.text(), bits = this.varint();
        if (bits & ~0x1bf) throw corrupt();
        let flags = ''; for (const [, bit, letter] of flagBits) if (bits & bit) flags += letter;
        return (this.objects[slot] = new RegExp(source, flags));
      }
      case 0x3b: {
        const m = this.add(new Map()); let n = 0;
        while (this.next() !== 0x3a) { const k = this.value(); m.set(k, this.value()); n += 2; }
        this.tag(); if (this.varint() !== n) throw corrupt();
        return m;
      }
      case 0x27: {
        const s = this.add(new Set()); let n = 0;
        while (this.next() !== 0x2c) { s.add(this.value()); n++; }
        this.tag(); if (this.varint() !== n) throw corrupt();
        return s;
      }
      case 0x42: return this.add(bufferOf(this.bytes(this.varint())));
      case 0x43: return this.add(sys.immutableCopy(this.bytes(this.varint())));
      case 0x7e: { const n = this.varint(), max = this.varint(); if (n > max) throw corrupt(); return this.add(bufferOf(this.bytes(n), { maxByteLength: max })); }
      case 0x74: { const i = this.varint(), b = this.transfer?.get(i); if (b === undefined) throw corrupt(); return this.add(b); }
      case 0x75: { const b = this.delegate.shared?.(this.varint()); if (b === undefined) throw corrupt(); return this.add(b); }
      case 0x72: return this.error();
      case 0x6d: this.varint(); if (this.small() <= 1) this.value(); throw corrupt(); // a memory of WebAssembly, which nothing here writes
      case 0x70: case 0x77: this.varint(); throw corrupt(); // a shared object or a module of WebAssembly of another thread, by number
      case 0x5c: { const slot = this.objects.push(undefined) - 1; const o = this.delegate.host(this); return (this.objects[slot] = o); }
      default: throw corrupt();
    }
  }
  properties(o, end, length) {
    let n = 0;
    while (this.next() !== end) {
      const k = this.value();
      if (typeof k !== 'string' && typeof k !== 'number') throw corrupt();
      const v = this.value();
      if (hasOwn(o, k)) throw corrupt();
      if (k in o) Object.defineProperty(o, k, { __proto__: null, value: v, writable: true, enumerable: true, configurable: true }); else o[k] = v; // no setter of a prototype runs
      n++;
    }
    this.tag();
    const all = this.varint();
    if ((length !== undefined && this.varint() !== length) || all !== n) throw corrupt();
  }
  array(dense) {
    const n = this.varint();
    if (dense && n > this.buf.length - this.at) throw corrupt();
    const a = this.add(dense ? [] : new Array(n));
    if (dense) { for (let i = 0; i < n; i++) { if (this.peek() === 0x2d) { this.tag(); a.length = i + 1; } else a[i] = this.value(); } a.length = n; }
    this.properties(a, dense ? 0x24 : 0x40, n);
    return a;
  }
  view(b) {
    const kind = VIEWS[this.small()], offset = this.varint(), length = this.varint();
    if (offset + length > bytesIn(b)) throw corrupt();
    const flags = this.version >= 14 || this.flagged ? this.varint() : 0;
    const resizable = canResize(b);
    if (kind === undefined || (flags & 3) !== 0 && !resizable || resizable && !(flags & 2)) throw corrupt();
    const C = globalThis[kind], size = C.BYTES_PER_ELEMENT ?? 1;
    if (offset % size !== 0 || length % size !== 0) throw corrupt();
    return this.add(flags & 1 ? new C(b, offset) : new C(b, offset, length / size));
  }
  error() {
    const slot = this.objects.push(undefined) - 1;
    let C = Error, message, stack, hasMessage = false, hasCause = false;
    let out;
    const make = () => {
      if (out) return out;
      out = require('internal/errors').withoutStack(() => (hasMessage ? new C(message) : new C()));
      return (this.objects[slot] = out);
    };
    let cause, t = this.small();
    // each part at most once, and in this order
    if (errorCtors[t]) { C = errorCtors[t]; t = this.small(); }
    if (t === 0x6d) { message = this.text(); hasMessage = true; t = this.small(); }
    if (t === 0x73) { stack = this.text(); t = this.small(); }
    if (t === 0x63) { make(); cause = this.value(); hasCause = true; t = this.small(); }
    if (t !== 0x2e) throw corrupt();
    make();
    Object.defineProperty(out, 'stack', { __proto__: null, value: stack, writable: true, configurable: true, enumerable: false });
    if (hasCause) Object.defineProperty(out, 'cause', { __proto__: null, value: cause, writable: true, configurable: true, enumerable: false });
    return out;
  }
}

module.exports = { corrupt, NO_ROOM, Writer, Reader, viewSpan, describe, isOpaque, quietly, bytesIn, mostIn, canResize, isDetached };
