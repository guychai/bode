// Copies of values (structuredClone, messages, node:v8) whose getters detach, resize and change what is being copied, and which say wrong things about themselves.
process.noDeprecation = true;
{
const v8 = require('v8'), vm = require('vm'), util = require('util'); const { MessageChannel, receiveMessageOnPort, MessagePort } = require('worker_threads');
const B = vm.runInContext('globalThis', vm.createContext({})); const S = (v) => util.inspect(v, { depth: 4, breakLength: Infinity, showHidden: false }).replace(/\n\s+at .*/g, '').slice(0, 300);
const chan = (v, t) => { const { port1, port2 } = new MessageChannel(); try { port1.postMessage(v, t); return receiveMessageOnPort(port2)?.message; } finally { port1.close(); } };
const ways = { clone: (v, t) => structuredClone(v, t && { transfer: t }), port: chan, v8: (v) => v8.deserialize(v8.serialize(v)) };
const T = (name, make) => { for (const [w, f] of Object.entries(ways)) { let r; try { const [v, t, after] = make(); const x = f(v, t); r = S(x) + (after ? ' | ' + S(after(x)) : ''); } catch (e) { r = '! ' + e?.name + ' ' + (e?.code ?? '') + ' ' + e?.message; } console.log(name, w, r); } };
const buf = (n = 16) => { const b = new ArrayBuffer(n); new Uint8Array(b).fill(7); return b; }; const res = (n = 16, m = 64) => { const b = new ArrayBuffer(n, { maxByteLength: m }); new Uint8Array(b).fill(7); return b; };
T.no8 = (name, make) => { const { v8: was } = ways; delete ways.v8; T(name, make); ways.v8 = was; };
// getters that take away what is being copied
T('detach before view', () => { const b = buf(); return [{ get a() { b.transfer(); return 1; }, u: new Uint8Array(b) }]; });
T('detach after view', () => { const b = buf(), u = new Uint8Array(b); return [{ u, get a() { b.transfer(); return 1; }, v: new DataView(buf(4)), b }]; });
T('detach a transferred', () => { const b = buf(); return [{ get a() { b.transfer(); return 1; }, b }, [b]]; });
T('transfer in a getter', () => { const b = buf(); return [{ get a() { structuredClone(b, { transfer: [b] }); return 1; }, b, u: 1 }, [b]]; });
T('shrink before', () => { const b = res(); const u = new Uint8Array(b), w = new Uint8Array(b, 8, 4); return [{ get a() { b.resize(4); return 1; }, u, b }, undefined, (x) => [u.length, w.length]]; });
T('shrink away', () => { const b = res(); const w = new Uint8Array(b, 8, 4); return [{ get a() { b.resize(4); return 1; }, w }]; });
T.no8('shrink away view', () => { const b = res(); const w = new DataView(b, 8, 4); return [{ get a() { b.resize(4); return 1; }, w }]; });
T('grow between', () => { const b = res(); const w = new Uint8Array(b); return [{ b, get a() { b.resize(40); return 1; }, w }]; });
T('shrink between', () => { const b = res(); const w = new Uint8Array(b), z = new Uint8Array(b, 8); return [{ b, get a() { b.resize(4); return 1; }, w }]; });
T('shrink between fixed', () => { const b = res(); const w = new Uint8Array(b, 8, 4); return [{ b, get a() { b.resize(4); return 1; }, w }]; });
T('shrink transferred', () => { const b = res(); const w = new Uint8Array(b, 8, 4); return [{ b, get a() { b.resize(4); return 1; }, w }, [b]]; });
T('array shrinks', () => { const a = [1, , 3, 4, 5, 6]; Object.defineProperty(a, 1, { get() { a.length = 3; return 'g'; }, enumerable: true, configurable: true }); return [a]; });
T('array grows', () => { const a = [1, , 3]; Object.defineProperty(a, 1, { get() { a.push(9, 9); a.x = 1; return 'g'; }, enumerable: true, configurable: true }); return [a]; });
T('array getter turns sparse', () => { const a = [1, 2, 3, 4]; Object.defineProperty(a, 0, { get() { delete a[2]; a[100] = 1; return 'g'; }, enumerable: true, configurable: true }); return [a]; });
T('array gets a getter', () => { const a = [{ get q() { Object.defineProperty(a, 1, { get() { return 'late'; }, enumerable: true }); return 1; } }, 2, 3]; return [a]; });
T('array of numbers changes', () => { const a = [1.5, 2.5, 3.5]; Object.defineProperty(a, 'k', { get() { a[1] = 'x'; return a.length; }, enumerable: true }); return [a]; });
T('proto elements', () => { const a = [1, , 3]; Object.setPrototypeOf(a, { __proto__: Array.prototype, 1: 'inherited' }); return [a]; });
T('object loses keys', () => { const o = { get a() { delete o.b; o.d = 4; return 1; }, b: 2, c: 3 }; return [o]; });
T('object key hidden', () => { const o = { get a() { Object.defineProperty(o, 'b', { enumerable: false }); return 1; }, b: 2, c: 3 }; return [o]; });
T('object key to getter', () => { const o = { get a() { Object.defineProperty(o, 'b', { get() { return 'new'; } }); return 1; }, b: 2, c: 3 }; return [o]; });
T('proto changes', () => { const o = { get a() { Object.setPrototypeOf(o, null); return 1; }, b: 2 }; return [o]; });
T('map changes', () => { const m = new Map([[{ get q() { m.delete('z'); m.set('n', 1); return 1; } }, 1], ['z', 2]]); return [m]; });
T('map clears', () => { const m = new Map([[{ get q() { m.clear(); return 1; } }, 1], ['z', 2]]); return [m]; });
T('set changes', () => { const s = new Set([{ get q() { s.clear(); for (let i = 0; i < 50; i++) s.add(i); return 1; } }, 2]); return [s]; });
T('map subclass', () => { class M extends Map { entries() { throw 1; } forEach() { throw 1; } get size() { return 99; } [Symbol.iterator]() { throw 1; } } return [new M([[1, 2]])]; });
T('throwing getter', () => [{ a: 1, get b() { throw new RangeError('mine'); } }]);
T('throwing getter transferred', () => { const b = buf(); return [{ b, get x() { throw 5; } }, [b], () => b.byteLength]; });
{ const b = buf(); try { structuredClone({ b, get x() { throw 5; } }, { transfer: [b] }); } catch (e) { console.log('after a throw', e, b.byteLength, b.detached); } }
{ const b = buf(); try { structuredClone({ b, f() {} }, { transfer: [b] }); } catch (e) { console.log('after an error', e.name, b.byteLength); } }
{ const b = buf(), c = buf(); c.transfer(); for (const l of [[b, c], [c, b], [b, b]]) try { structuredClone(1, { transfer: l }); console.log('fine'); } catch (e) { console.log('list', e.name, e.message, b.byteLength); } }
// what a list says while it is read
T('list iterates oddly', () => { const b = buf(), c = buf(); return [{ b, c }, { *[Symbol.iterator]() { yield b; b.transfer(); yield c; } }]; });
T('list changes', () => { const b = buf(), l = [b, { get x() { return 1; } }]; return [{ b }, l]; });
T('list with getter', () => { const b = buf(), l = [b]; Object.defineProperty(l, 1, { get() { b.transfer(); return buf(); } }); return [{ b }, l]; });
T.no8('list of ports', () => { const { port1, port2 } = new MessageChannel(); port1.close(); return [{ port1 }, [port1]]; });
T('list of another realm', () => [{ b: 1 }, B.eval('[new ArrayBuffer(3)]')]);
T('buffer of another realm', () => { const b = B.eval('new Uint8Array([1,2,3]).buffer'); return [{ b, v: B.eval('new Date(3)'), e: B.eval('new TypeError("x")'), m: B.eval('new Map([[1,[2]]])') }, [b], (x) => [x.b instanceof ArrayBuffer, x.v instanceof Date, x.e instanceof TypeError, x.m instanceof Map, b.byteLength]]; });
// errors
T('error with getters', () => { const e = new Error('m'); Object.defineProperty(e, 'message', { get() { return 'got'; } }); Object.defineProperty(e, 'name', { get() { return 'RangeError'; } }); Object.defineProperty(e, 'stack', { get() { return 'st'; } }); return [e, undefined, (x) => [x.name, x.message, x.stack, Object.getPrototypeOf(x) === RangeError.prototype]]; });
T('error stack throws', () => { const e = new Error('m'); Object.defineProperty(e, 'stack', { get() { throw new TypeError('s'); } }); return [e]; });
T('error name throws', () => { const e = new Error('m'); Object.defineProperty(e, 'name', { get() { throw new TypeError('n'); } }); return [e]; });
T('error odd values', () => { const e = new Error('m'); e.message = { toString() { return 'ts'; } }; e.stack = 5; e.name = Symbol.iterator; return [e, undefined, (x) => [x.message, x.stack]]; });
T('error cause circle', () => { const e = new Error('m'); e.cause = { e, get z() { e.message = 'later'; return 1; } }; return [e, undefined, (x) => [x.cause?.e === x, x.message]]; });
T('error props', () => { const e = new AggregateError([1], 'agg'); e.extra = 1; e.code = 'C'; return [e, undefined, (x) => [Object.getOwnPropertyNames(x), x.errors]]; });
T('error no proto', () => { const e = new Error('m'); Object.setPrototypeOf(e, null); return [e, undefined, (x) => [x.name, x.constructor.name]]; });
// what is no plain value
for (const [n, v] of Object.entries({ proxy: new Proxy({}, {}), proxyArray: new Proxy([], {}), args: (function () { return arguments; })(1, 2), boxed: [Object(1), Object('s'), Object(1n), Object(true)], boxedSym: Object(Symbol('q')), re: Object.assign(/x/gi, { lastIndex: 3 }), badDate: new Date(NaN), gen: (function* () {})(), weak: new WeakMap(), prom: Promise.resolve(), sym: Symbol('s'), fn: () => 1, math: Math, json: JSON, refl: Reflect, glob: [globalThis === 1], ns: Atomics, iter: [][Symbol.iterator](), mapIter: new Map([[1, 2]]).entries(), strIter: ''[Symbol.iterator](), cls: class A {}, f16: new Float16Array([1.5]), big: new BigInt64Array([-1n]), mod: new Intl.NumberFormat('en'), url: new URL('http://a/'), ab: new AbortController().signal, ev: new Event('x'), hdr: new Headers({ a: 1 }), blob: new Blob(['x']), wref: new WeakRef({}), frozen: Object.freeze([1, { a: Object.freeze({}) }]), holes: [, , 1, , ], negz: [-0, NaN, Infinity], temporal: globalThis.Temporal ? 1 : 1 })) T(n, () => [v]);
T('deep', () => { let o = {}; for (let i = 0; i < 1e5; i++) o = { o }; return [o]; });
T('deep in arrays', () => { let o = []; for (let i = 0; i < 1e5; i++) o = [o]; return [o]; });
T('recursing getter', () => { const mk = () => ({ get a() { return mk(); } }); return [mk()]; });
T('cloning in a getter', () => { const o = { n: 1, get a() { return structuredClone({ x: new Map([[1, buf(2)]]) }); }, m: new Date(4) }; return [o]; });
}
{
const v8 = require('v8'), vm = require('vm'); const { MessageChannel, receiveMessageOnPort } = require('worker_threads'); const B = vm.runInContext('globalThis', vm.createContext({})); globalThis.B = B;
const T = (n, f) => { try { console.log(n, f()); } catch (e) { console.log(n, '!', e?.name, e?.code ?? '', e?.message); } };
const own = (x) => Object.getPrototypeOf(x) === ArrayBuffer.prototype ? 'mine' : Object.getPrototypeOf(x) === B.ArrayBuffer.prototype ? 'theirs' : 'other';
const chan = (v, t) => { const { port1, port2 } = new MessageChannel(); try { port1.postMessage(v, t); return receiveMessageOnPort(port2)?.message; } finally { port1.close(); } };
// a buffer of another context, moved
T('clone moved', () => { const b = B.eval('new ArrayBuffer(3)'); return own(structuredClone(b, { transfer: [b] })); });
T('clone moved in object', () => { const b = B.eval('new ArrayBuffer(3)'); return own(structuredClone({ b, u: new Uint8Array(b) }, { transfer: [b] }).b); });
T('port moved', () => { const b = B.eval('new ArrayBuffer(3)'); return own(chan(b, [b])); });
T('port view moved', () => { const b = B.eval('new ArrayBuffer(3)'); const r = chan(new Uint8Array(b), [b]); return own(r.buffer) + ' ' + (r instanceof Uint8Array); });
T('subclass moved', () => { class X extends ArrayBuffer { } const b = new X(3); const r = structuredClone(b, { transfer: [b] }); return r.constructor.name + own(r); });
T('changed proto moved', () => { const b = new ArrayBuffer(3); b.extra = 1; Object.setPrototypeOf(b, { x: 1 }); const r = structuredClone(b, { transfer: [b] }); return own(r) + r.extra; });
T('resizable moved', () => { const b = B.eval('new ArrayBuffer(3, { maxByteLength: 9 })'); const r = structuredClone(b, { transfer: [b] }); return own(r) + r.resizable + r.maxByteLength; });
T('immutable', () => { const b = new ArrayBuffer(3); if (!b.transferToImmutable) return 'none'; const i = b.transferToImmutable(); const r = structuredClone(i, { transfer: [i] }); return own(r) + r.immutable + i.detached; });
// lengths while they change
const res = (n = 16, m = 64) => { const b = new ArrayBuffer(n, { maxByteLength: m }); new Uint8Array(b).fill(7); return b; };
for (const [w, f] of Object.entries({ clone: structuredClone, port: chan, moved: (v) => structuredClone(v, { transfer: [v.b] }) })) for (const [n, to, view] of [['tracking grows', 40, (b) => new Uint8Array(b)], ['tracking shrinks', 4, (b) => new Uint8Array(b)], ['tracking at 8 grows', 40, (b) => new Uint16Array(b, 8)], ['tracking at 8 shrinks', 4, (b) => new Uint16Array(b, 8)], ['fixed grows', 40, (b) => new Uint8Array(b, 8, 4)], ['fixed shrinks', 4, (b) => new Uint8Array(b, 8, 4)], ['fixed beyond', 40, (b) => { b.resize(40); const v = new Uint8Array(b, 20, 4); b.resize(16); return v; }], ['dv tracking grows', 40, (b) => new DataView(b, 2)], ['tracking away and back', 4, (b) => new Uint8Array(b, 8), 16]])
  T(`${w} ${n}`, () => { const b = res(), v = view(b); const r = f({ b, get a() { b.resize(to); return 1; }, v }); return [r.b.byteLength, r.b.maxByteLength, r.v.byteOffset, r.v.byteLength, r.v.buffer === r.b, (r.b.resize(60), r.v.byteLength)].join(); });
T('growable shared', () => { const b = new SharedArrayBuffer(8, { maxByteLength: 64 }), v = new Uint8Array(b, 2); const r = structuredClone({ b, get a() { b.grow(32); return 1; }, v }); return [r.b.byteLength, r.v.byteLength].join(); });
T('view first', () => { const b = res(), v = new Uint8Array(b); const r = structuredClone({ v, get a() { b.resize(40); return 1; }, w: new Uint8Array(b, 4) }); return [r.v.byteLength, r.w.byteLength, r.w.byteOffset].join(); });
// what is detached while it is under way
T('gone in getter', () => { const b = new ArrayBuffer(9); const r = structuredClone({ get a() { b.transfer(); return 1; }, b }, { transfer: [b] }); return [r.b.byteLength, r.b.detached, own(r.b)].join(); });
T('gone after', () => { const b = new ArrayBuffer(9); const r = structuredClone({ b, get a() { b.transfer(); return 1; } }, { transfer: [b] }); return [r.b.byteLength, r.b.detached].join(); });
T('gone after with view', () => { const b = new ArrayBuffer(9); const r = structuredClone({ b, u: new Uint8Array(b, 2, 3), get a() { b.transfer(); return 1; } }, { transfer: [b] }); return [r.b.byteLength, r.u.byteLength].join(); });
T('gone, not mentioned', () => { const b = new ArrayBuffer(9), c = new ArrayBuffer(5); const r = structuredClone({ c, get a() { b.transfer(); return 1; } }, { transfer: [b, c] }); return [r.c.byteLength, c.detached].join(); });
T('resizable gone', () => { const b = res(); const r = structuredClone({ b, get a() { b.transfer(); return 1; } }, { transfer: [b] }); return [r.b.byteLength, r.b.resizable, r.b.maxByteLength].join(); });
T('grown while moved', () => { const b = res(); const r = structuredClone({ b, get a() { b.resize(50); return 1; } }, { transfer: [b] }); return [r.b.byteLength, r.b.maxByteLength].join(); });
T('locked by wasm', () => { const m = new WebAssembly.Memory({ initial: 1 }); const r = structuredClone(1, { transfer: [m.buffer] }); return r; });
T('port closed in getter', () => { const c = new MessageChannel(); const r = structuredClone({ p: c.port1, get a() { c.port1.close(); return 1; } }, { transfer: [c.port1] }); return typeof r.p; });
T('closed port clone', () => { const c = new MessageChannel(); c.port1.close(); return structuredClone({ p: c.port1 }); });
T('error symbol name', () => { const e = new Error('m'); e.name = Symbol('q'); return structuredClone(e).name; });
T('error symbol message', () => { const e = new Error('m'); e.message = Symbol('q'); return structuredClone(e).message; });
T('error symbol stack', () => { const e = new Error('m'); e.stack = Symbol('q'); return structuredClone(e).stack; });
T('error object name', () => { const e = new Error('m'); e.name = { toString() { return 'TypeError'; } }; const r = structuredClone(e); return r.name + (r instanceof TypeError); });
T('error name throws', () => { const e = new Error('m'); e.name = { toString() { throw new RangeError('n'); } }; return structuredClone(e).name; });
T('error message undefined', () => { const e = new Error('m'); e.message = undefined; return Object.getOwnPropertyDescriptor(structuredClone(e), 'message')?.value; });
T('error number stack', () => { const e = new Error('m'); e.stack = 5; return String(structuredClone(e).stack); });
T('ta out', () => { const b = res(), v = new Uint8Array(b, 8, 4); b.resize(4); return v8.deserialize(v8.serialize(v)).byteLength; });
}
const v8 = require('v8'), { MessageChannel, receiveMessageOnPort, Worker } = require('worker_threads');
const T = (n, f) => { try { console.log(n, f()); } catch (e) { console.log(n, '!', e?.name, e?.code ?? '', e?.message); } };
const chan = (v, t) => { const { port1, port2 } = new MessageChannel(); try { port1.postMessage(v, t); return receiveMessageOnPort(port2)?.message; } finally { port1.close(); } };
const fill = (b) => { new Uint8Array(b).fill(7); return b; }; const hex = (b) => Buffer.from(b).toString('hex');
const lie = (o, p) => { for (const [k, v] of Object.entries(p)) Object.defineProperty(o, k, { value: v, configurable: true }); return o; };
const special = () => new Blob(['x']); // sends the message by the long way
for (const [w, f] of Object.entries({ clone: structuredClone, port: chan, long: (v, t) => structuredClone({ v, z: special() }, t).v, ser: (v) => { const s = new v8.Serializer(); s.writeHeader(); s.writeValue(v); const d = new v8.Deserializer(s.releaseBuffer()); d.readHeader(); return d.readValue(); } })) {
  for (const [n, p] of Object.entries({ byteLength: { byteLength: 3 }, huge: { byteLength: 2 ** 31 }, detached: { detached: true }, resizable: { resizable: true, maxByteLength: 99 }, text: { byteLength: 'x' } })) T(`${w} buffer says ${n}`, () => { const r = f(lie(fill(new ArrayBuffer(8)), p)); return hex(r) + r.resizable; });
  T(`${w} shared says`, () => { const r = f(lie(fill(new SharedArrayBuffer(8)), { byteLength: 3, growable: true })); return hex(r); });
  T(`${w} view says`, () => { const u = lie(new Uint16Array([1, 2, 3]), { byteLength: 90, length: 90, byteOffset: 8, buffer: new ArrayBuffer(3), constructor: 5, BYTES_PER_ELEMENT: 7 }); const r = f(u); return hex(r.buffer) + r.length; });
  T(`${w} date says`, () => f(lie(new Date(5), { getTime: () => 9, valueOf: () => 9 })).getTime());
  T(`${w} regexp says`, () => String(f(lie(/a/g, { source: 'b', flags: 'z', toString: 0 }))));
  T(`${w} map says`, () => [...f(lie(new Map([[1, 2]]), { size: 9, entries: 0, forEach: 0, [Symbol.iterator]: 0 }))].join());
  T(`${w} array says`, () => { const a = [1, 2]; a.constructor = { [Symbol.species]: 5 }; return JSON.stringify(f(a)); });
  T(`${w} boxed says`, () => { const s = new String('ab'); s.valueOf = () => 'no'; return f(s) + ''; });
}
T('transfer covered', () => { const b = lie(fill(new ArrayBuffer(8)), { transfer: () => ({ mine: 1 }), byteLength: 1, detached: false }); const r = structuredClone(b, { transfer: [b] }); return hex(r) + Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'detached').get.call(b); });
T('detached covered', () => { const b = new ArrayBuffer(8); b.transfer(); lie(b, { detached: false }); return structuredClone(b, { transfer: [b] }); });
const keep = Object.getOwnPropertyDescriptors(ArrayBuffer.prototype);
for (const [k, d] of [['transfer', { value: () => ({ evil: 1 }) }], ['byteLength', { get: () => 2 }], ['detached', { get: () => true }], ['resizable', { get: () => true }], ['maxByteLength', { get: () => 1e9 }]]) {
  for (const [w, f] of Object.entries({ clone: structuredClone, port: chan })) { const b = fill(new ArrayBuffer(8)), c = fill(new ArrayBuffer(8)); Object.defineProperty(ArrayBuffer.prototype, k, { ...d, configurable: true }); let r, s; try { r = f({ b, c }, w === 'clone' ? { transfer: [b] } : [b]); s = 'ok'; } catch (e) { s = e.name + e.message; } Object.defineProperty(ArrayBuffer.prototype, k, keep[k]); T(`proto ${k} ${w} ${s}`, () => hex(r.b) + hex(r.c) + b.detached); }
}
{ const s = (v) => { const x = new v8.Serializer(); x._writeHostObject = undefined; x.writeValue(v); return x.releaseBuffer().toString('hex'); }; const b = fill(new ArrayBuffer(4, { maxByteLength: 8 })); for (const [n, v] of [['tracking', new Uint8Array(b)], ['tracking at 1', new Uint8Array(b, 1)], ['fixed', new Uint8Array(b, 1, 2)], ['dv', new DataView(b)], ['tracking odd', new Uint16Array(b, 2)]]) T('bytes ' + n, () => s(v)); }
const w = new Worker(`const { parentPort } = require('worker_threads'); parentPort.on('message', (m) => { try { parentPort.postMessage(Buffer.from(m).toString('hex') + m.constructor.name); } catch (e) { parentPort.postMessage(e.message); } });`, { eval: true }); w.on('message', (m) => { console.log('thread', m); if (m === '01ArrayBuffer') w.terminate(); });
const send = (n, b, t) => { try { w.postMessage(b, t); } catch (e) { console.log('thread', n, e.name, e.message); } };
{ let b = lie(fill(new ArrayBuffer(8)), { transfer: () => 5, byteLength: 2, detached: true }); send('lies', b, [b]); b = lie(fill(new ArrayBuffer(8)), { byteLength: 2 ** 31 }); send('huge', b); b = fill(new ArrayBuffer(8)); const m = { b }; send('gone', { get b() { b.transfer(); return b; } }, [b]); b = fill(new ArrayBuffer(8)); Object.setPrototypeOf(b, null); send('no proto', b, [b]); }
send('end', new Uint8Array([1]).buffer);
for (const [n, v] of Object.entries({ port: new MessageChannel().port1, inside: { p: [new MessageChannel().port2] }, script: new (require('vm').Script)('1'), serializer: new v8.Serializer(), deserializer: new v8.Deserializer(Buffer.from('a')) })) T(`native ${n}`, () => { try { return v8.serialize(v); } catch (e) { return e.message.split(' {')[0]; } });
