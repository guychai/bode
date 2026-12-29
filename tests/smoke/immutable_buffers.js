'use strict';
// ArrayBuffers that nobody can change (--js-immutable-arraybuffer). Each way to write is first made hot with ordinary memory, so that machine code does it, and
// then gets immutable memory: it has to do what the slow way does, and the bytes have to stay. What Node says is in immutable_buffers.txt, which
// `node tests/smoke/immutable_buffers.js --print` makes. (An element that is not there is refused, too, as test262 has it; V8 says nothing then.)
const FLAG = '--js-immutable-arraybuffer';
if (!process.execArgv.includes(FLAG)) {
  if (['immutable', 'transferToImmutable', 'sliceToImmutable'].some((name) => name in ArrayBuffer.prototype)) throw new Error('there without the flag');
  const r = require('node:child_process').spawnSync(process.execPath, [FLAG, __filename], { encoding: 'utf8' });
  if (process.argv[2] === '--print') process.stdout.write(r.stdout);
  else require('node:assert').strictEqual(r.stdout + r.stderr, require('node:fs').readFileSync(__filename.replace(/js$/, 'txt'), 'utf8'));
  process.exit(r.status ?? 1);
}
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');
const crypto = require('node:crypto'), v8 = require('node:v8'), vm = require('node:vm');

const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const big = (C) => C.name.startsWith('Big');
/** `n` elements 1, 2, 3, ... of immutable memory. */
const fixed = (n = 8, C = Uint8Array, as = C) => new as(C.from({ length: n }, (_, i) => (big(C) ? BigInt(i + 1) : i + 1)).buffer.transferToImmutable());
const show = (v) => (typeof v === 'bigint' ? `${v}n` : ArrayBuffer.isView(v) ? `${v.constructor.name}[${v}]` : v instanceof ArrayBuffer ? `buffer of ${v.byteLength}` : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
const caught = (f) => { try { return show(f()); } catch (e) { return `${e.name}: ${e.message}`; } };
const say = (name, f) => console.log(`${name}: ${caught(f)}`);

/** Makes `f` hot with what `ordinary` makes, then calls it with immutable memory. */
function hot(name, f, ordinary, special, rounds = 3000) {
  for (let i = 0; i < rounds; i++) f(ordinary(i));
  const x = special(), before = Buffer.from(x.buffer).toString('hex');
  const said = caught(() => f(x)), again = caught(() => f(x));
  const after = Buffer.from(x.buffer).toString('hex');
  console.log(`${name}: ${said}${again === said ? '' : ` / ${again}`}${before === after ? '' : ' WRITTEN'}`);
  f(ordinary(1)); // it goes on as before
}
for (const C of KINDS) {
  const one = big(C) ? 9n : 9, plain = () => new C(8);
  hot(`${C.name} []=`, new Function('one', '"use strict"; return (a) => { a[1] = one; return a[1]; }')(one), plain, () => fixed(8, C));
  hot(`${C.name} sloppy`, new Function('one', 'return (a) => { for (let i = 0; i < a.length; i++) a[i] = one; return a[3]; }')(one), plain, () => fixed(8, C));
  hot(`${C.name} ++`, new Function('"use strict"; return (a) => a[2]++;')(), plain, () => fixed(8, C));
  hot(`${C.name} fill`, new Function('one', 'return (a) => a.fill(one);')(one), plain, () => fixed(8, C));
  hot(`${C.name} sum`, new Function('zero', 'return (a) => { let s = zero; for (let i = 0; i < a.length; i++) s += a[i]; for (const x of a) s += x; return s; }')(big(C) ? 0n : 0), plain, () => fixed(8, C));
}
const bytes = () => new Uint8Array(16), buffer = () => Buffer.alloc(16), still = () => fixed(16), stillBuffer = () => Buffer.from(fixed(16).buffer), list = [3, 1, 2], other = Uint8Array.of(9, 8, 7);
for (const [name, f] of Object.entries({
  set: (a) => a.set(list), setAt: (a) => a.set(list, 2), setTyped: (a) => a.set(other, 1), copyWithin: (a) => a.copyWithin(1, 0, 3), sort: (a) => a.sort(), reverse: (a) => a.reverse(), subarray: (a) => a.subarray(2, 5), partWrite: (a) => { a.subarray(2, 5)[0] = 1; },
  slice: (a) => a.slice(1, 3), at: (a) => a.at(-1), indexOf: (a) => a.indexOf(200), length: (a) => a.length + a.byteLength + a.byteOffset, spread: (a) => [...a].length, define: (a) => Reflect.defineProperty(a, 0, { value: 200 }), delete: (a) => Reflect.deleteProperty(a, 0),
  store: (a) => Atomics.store(a, 0, 1), add: (a) => Atomics.add(a, 0, 1), load: (a) => Atomics.load(a, 15), viewSet: (a) => new DataView(a.buffer).setInt16(0, 1), viewGet: (a) => new DataView(a.buffer).getInt16(14), random: (a) => crypto.getRandomValues(a).length,
})) hot(name, f, bytes, still, 1500);
for (const [name, f] of Object.entries({
  copy: (b) => Buffer.from('xyz').copy(b), copyAt: (b) => Buffer.from('xyz').copy(b, 1, 1), writeUInt8: (b) => b.writeUInt8(1, 2), writeInt32LE: (b) => b.writeInt32LE(1, 4), writeUInt16BE: (b) => b.writeUInt16BE(1), writeDoubleLE: (b) => b.writeDoubleLE(1.5), writeUIntBE: (b) => b.writeUIntBE(1, 0, 6), fill: (b) => b.fill(1), fillLetter: (b) => b.fill('a'), swap16: (b) => b.swap16(),
  toString: (b) => b.toString('hex'), latin1: (b) => b.latin1Slice(0, 3).length, equals: (b) => b.equals(Buffer.alloc(16)), readInt32LE: (b) => b.readInt32LE(1), readDoubleBE: (b) => b.readDoubleBE(0), subarray: (b) => b.subarray(1, 3), compare: (b) => b.compare(Buffer.alloc(16)), concat: (b) => Buffer.concat([b, b]).length, hash: (b) => crypto.createHash('sha1').update(b).digest('hex').length,
})) hot(`Buffer ${name}`, f, buffer, stillBuffer, 1500);

// native code of Node writes all the same
for (const [name, f] of Object.entries({ write: (b) => b.write('abc'), hexWrite: (b) => b.write('abcd', 'hex'), fillText: (b) => b.fill('ab', 1, 6), encodeInto: (b) => new TextEncoder().encodeInto('é', b), read: (b) => { const fs = require('node:fs'), fd = fs.openSync(__filename); try { return fs.readSync(fd, b, 0, 4, 0); } finally { fs.closeSync(fd); } } }))
  hot(`Buffer ${name}`, f, buffer, stillBuffer, 300);

// the buffers themselves
const u = fixed(), i = u.buffer;
say('properties', () => [i.byteLength, i.maxByteLength, i.resizable, i.detached, i.immutable].join());
for (const f of ['resize', 'transfer', 'transferToFixedLength', 'transferToImmutable']) say(f, () => i[f](4));
say('slice', () => [i.slice(1, 3).immutable, new Uint8Array(i.slice(1, 3))].join());
say('sliceToImmutable', () => [i.sliceToImmutable(1, 3).immutable, new Uint8Array(i.sliceToImmutable(1, -5))].join());
say('from a resizable one', () => { const b = new ArrayBuffer(4, { maxByteLength: 9 }), v = new Uint8Array(b); v[0] = 7; const m = b.transferToImmutable(6); return [b.detached, v.length, m.resizable, m.maxByteLength, new Uint8Array(m)].join(); });
say('descriptor', () => Object.getOwnPropertyDescriptor(u, 1));
say('defined as it is', () => Reflect.defineProperty(u, 1, { value: 2, writable: false, enumerable: true, configurable: false }));
say('defined writable', () => Reflect.defineProperty(u, 1, { writable: true }));
for (const f of ['freeze', 'seal']) say(f, () => Object[f](fixed()));
say('frozen when empty', () => Object.isFrozen(Object.freeze(fixed(0))));
say('inherited', () => { Object.create(u)[1] = 5; });
say('Array.prototype.fill', () => Array.prototype.fill.call(u, 1));
class Same extends Uint8Array { static get [Symbol.species]() { return function() { return u; }; } }
for (const f of ['slice', 'map', 'filter', 'subarray']) say(`species of ${f}`, () => new Same(3)[f]((x) => x) === u);
say('of', () => Uint8Array.of.call(function() { return u; }, 1));
say('from', () => Uint8Array.from.call(function() { return u; }, [1]));
say('detached', () => { const v = new Uint8Array(4); v.buffer.transferToImmutable(); v.fill(1); });
say('own keys', () => Reflect.ownKeys(ArrayBuffer.prototype).map(String).join());
say('untouched', () => u);

// copies, messages, contexts and threads
say('structuredClone', () => { const c = structuredClone({ a: u, b: i }); return [c.a.buffer === c.b, c.b.immutable, c.a !== u, c.a].join(); });
say('clone with transfer', () => structuredClone(1, { transfer: [i] }));
say('serialized', () => v8.serialize(i).toString('hex'));
say('and back', () => { const b = v8.deserialize(v8.serialize([i, i])); return [b[0] === b[1], b[0].immutable, new Uint8Array(b[0])].join(); });
say('message', () => { const { port1, port2 } = new MessageChannel(); port1.postMessage(u); const { message } = receiveMessageOnPort(port2); port1.close(); return [message.buffer.immutable, message].join(); });
say('message with transfer', () => { const { port1 } = new MessageChannel(); try { port1.postMessage(1, [i]); } finally { port1.close(); } });
say('context', () => vm.runInNewContext('const b = new ArrayBuffer(3).transferToImmutable(); [b.immutable, b.byteLength, Reflect.set(new Uint8Array(b), 0, 1)].join()'));
v8.setFlagsFromString(`--no-${FLAG.slice(2)}`);
say('context without', () => vm.runInNewContext('"transferToImmutable" in ArrayBuffer.prototype'));
v8.setFlagsFromString(FLAG);
let kept = 0;
for (let n = 0; n < 200; n++) kept += new Uint8Array(new ArrayBuffer(1 << 16).transferToImmutable()).length; // they are let go of like others
say('many', () => kept);
const w = new Worker(`const { parentPort } = require('node:worker_threads'); parentPort.once('message', (m) => { let said; try { m.fill(1); } catch (e) { said = e.message; } parentPort.postMessage([m.buffer.immutable, said, m, new ArrayBuffer(2).transferToImmutable()]); });`, { eval: true });
w.postMessage(u);
w.once('message', (m) => { say('worker', () => [m[0], m[1], m[2], m[3].immutable].join()); say('at the end', () => u); w.terminate(); });
