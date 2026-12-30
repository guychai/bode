// Typed arrays made of others: `slice`, `from`, `of`, `set`, `sort` and `join`, and views on buffers. They have short ways where only the library has a say; this looks at
// both sides of each condition. What Node gives is in typed_copies.txt (`node tests/smoke/typed_copies.js --print`).
'use strict';
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const big = (K) => K === BigInt64Array || K === BigUint64Array;
const show = (x) => x === undefined ? 'undefined' : typeof x === 'object' && x !== null ? `${x.constructor?.name}(${[...x].map((v) => Object.is(v, -0) ? '-0' : String(v))})` : String(x);
const lines = [];
const attempt = (name, f) => { let r; try { r = f(); r = typeof r === 'string' ? r : show(r); } catch (e) { r = `${e.name}: ${e.message}`; } lines.push(`${name}: ${r}`); };
const hot = (f, times = 300) => { let r; for (let i = 0; i < times; i++) r = f(i); return r; };
const numbers = [0, -0, 1, -1, 127, 128, 255, 256, -129, 32768, 65535, 65536, 2147483647, 2147483648, -2147483649, 4294967295, 4294967296, 1.5, -1.5, 254.5, 0.5, 1e20, -1e20, NaN, Infinity, -Infinity];

// every kind into every other one, against one element at a time
for (const A of KINDS) attempt(`${A.name} into the others`, () => {
  const a = big(A) ? A.from([0n, 1n, -1n, 1n << 63n, 255n, -256n]) : new A(numbers), n = a.length, errors = [];
  for (const B of KINDS) {
    if (big(A) !== big(B)) { for (const f of [() => new B(a), () => B.from(a), () => new B(n).set(a)]) try { f(); errors.push('none'); } catch (e) { errors.push(`${e.name}: ${e.message}`); } continue; }
    const want = new B(n); for (let i = 0; i < n; i++) want[i] = a[i];
    const put = new B(n + 2); put.set(a, 1);
    // the two on one buffer
    const both = new ArrayBuffer(n * 8), x = new A(both, 0, n), y = new B(both, 0, n);
    x.set(a); y.set(x);
    for (const r of [new B(a), B.from(a), put.subarray(1, n + 1), y]) for (let i = 0; i < n; i++) if (r.length !== n || !Object.is(r[i], want[i])) return `${B.name} ${i}: ${String(r[i])}, not ${String(want[i])}`;
    if (put[0] || put[n + 1]) return `${B.name}: wrote beside it`;
  }
  return [...new Set(errors)].join('; ');
});

// which of two errors comes first
{
  const a = new Uint8Array(4), b = new BigInt64Array(8), none = new BigInt64Array(0);
  for (const [to, from, at] of [[a, b, 0], [a, b.subarray(6), 0], [a, b.subarray(6), 9], [a, b.subarray(6), -1], [a, none, 0], [a, none, 5], [b, a, 0], [b, a, 7], [b, new Uint8Array(0), 8]]) attempt(`set of ${from.length} at ${at}`, () => to.set(from, at));
}

// parts
for (const K of KINDS) {
  const a = big(K) ? new K([5n, 3n, 4n, 1n]) : new K([5, 3, 4, 1]);
  attempt(`${K.name} parts`, () => [a.slice(), a.slice(1), a.slice(-2), a.slice(1, 3), a.slice(3, 1), a.slice(9), a.slice(undefined, -1), a.slice('1', { valueOf: () => 2 })].map((s) => show(s) + (s.buffer !== a.buffer) + s.byteOffset + s.buffer.byteLength).join(' '));
  attempt(`${K.name} sorted`, () => [a.toSorted(), a.slice().sort(), a.toSorted((x, y) => x < y ? 1 : -1)].map(show).join(' ') + a.join() + a.join('') + a.join('--') + a.join(null));
}
attempt('sort', () => {
  let s = '', x = 12345;
  for (const K of KINDS) for (const n of [0, 1, 2, 23, 24, 25, 63, 64, 65, 300]) {
    const a = new K(n + 2);
    for (let i = 0; i < n + 2; i++) { x = Math.imul(x, 1103515245) + 12345 | 0; a[i] = big(K) ? BigInt(x) * 4294967311n : K === Float32Array || K === Float64Array ? [x / 7, NaN, -0, 0, -x, Infinity, -Infinity][(x >>> 8) % 7] : x >> 5; }
    const first = a[0], last = a[n + 1], w = a.subarray(1, n + 1), want = [...w].sort((p, q) => p !== p ? (q !== q ? 0 : 1) : q !== q ? -1 : p < q ? -1 : p > q ? 1 : p === 0 && q === 0 ? (Object.is(p, -0) ? 0 : 1) - (Object.is(q, -0) ? 0 : 1) : 0);
    const t = w.toSorted(); w.sort();
    for (let i = 0; i < n; i++) if (!Object.is(w[i], want[i]) || !Object.is(t[i], want[i])) return `${K.name} ${n} ${i}: ${String(w[i])} ${String(want[i])}`;
    if (!Object.is(a[0], first) || !Object.is(a[n + 1], last)) return `${K.name} ${n}: wrote beside it`;
    s += n;
  }
  return s;
});
attempt('join', () => [new Float64Array(numbers), new Float32Array([0.1, 1e21, 1e-7, NaN]), new Int8Array([-128, 0, 127]), new Uint32Array([4294967295, 1000000000, 999999999]), new Float64Array([1e9, -1e9, 123456789.5])].map((a) => a.join()).join(' | '));

// what `from` takes
attempt('from', () => [[1, 2, 3], [1, '2', null, undefined, true], [1, , 3], 'a12', '789', new Set([1, 2, 300]), new Map([[1, 2]]).keys(), new Map([[1, 2]]), { length: 2, 0: 7, 1: 8 }, {}, 5, new Uint16Array([256, 3]), (function* () { yield 1; yield 9; })(), Buffer.from('xyz'), [1, 2].values(), Object.assign([1, 2], { length: 4 }), arguments_(4, 5)].map((x) => show(Uint8Array.from(x))).join(' '));
function arguments_() { return arguments; }
attempt('from of nothing', () => Uint8Array.from(null));
attempt('from with symbols', () => Uint8Array.from([Symbol('x')]));
attempt('from of bigints', () => Uint8Array.from([1n]));
attempt('bigints from numbers', () => BigInt64Array.from([1]));
attempt('bigints from texts', () => BigInt64Array.from(['1', true, 5n]));
attempt('from mapped', () => [Uint8Array.from([1, 2], (x, i) => x * 2 + i), Uint8Array.from({ length: 3 }, (_, i) => i), Uint8Array.from(new Uint8Array([4, 5]), function (x) { return x + this.k; }, { k: 1 }), Uint8Array.from('123', Number)].map(show).join(' '));
attempt('from, order', () => { const log = []; const v = (n) => ({ valueOf() { log.push(n); return n; } }); const list = [v(1), v(2), { valueOf() { log.push('cut'); list.length = 0; return 3; } }, v(4)]; return show(Uint8Array.from(list)) + log; });
attempt('set, order', () => { const a = new Uint8Array(4), list = [1, { valueOf() { list[2] = 9; return 2; } }, 3]; a.set(list, 1); return a; });
attempt('of', () => [Uint8Array.of(1, 257, '3'), Float32Array.of(), BigInt64Array.of(1n)].map(show).join(' '));
attempt('of nothing', () => Uint8Array.of.call({}, 1));
attempt('new of', () => [new Uint8Array(new Set([1, 2])), new Uint8Array([1, , '3']), new Uint8Array('12'), new Uint8Array({ length: 2, 1: 4 }), new Uint8Array([[5], [6, 7]])].map(show).join(' '));

// classes of a program's own
class Mine extends Uint8Array { get mine() { return 1; } }
class Plain extends Uint8Array { static get [Symbol.species]() { return Uint8Array; } }
class Odd extends Uint8Array { static get [Symbol.species]() { return Uint16Array; } }
class Short extends Uint8Array { static get [Symbol.species]() { return function () { return new Uint8Array(1); }; } }
class Larger extends Uint8Array { static get [Symbol.species]() { return function (n) { return new Uint8Array(n + 2).fill(7); }; } }
for (const K of [Mine, Plain, Odd, Short, Larger]) attempt(K.name, () => { const a = K.from([3, 1, 2]); return [a, a.slice(1), a.map((x) => x + 1), a.filter((x) => x > 1), K.of(1)].map(show).join(' '); });
attempt('Buffer', () => { const b = Buffer.from([3, 1, 2]); return [b.map((x) => x + 1), b.filter((x) => x > 1), Uint8Array.prototype.slice.call(b, 1), b.toSorted()].map((x) => show(x) + Buffer.isBuffer(x)).join(' '); });
attempt('constructor of its own', () => { const a = new Uint8Array([1, 2, 3]); const before = show(a.slice(1)); a.constructor = { [Symbol.species]: Int16Array }; return before + show(a.slice(1)); });
attempt('constructor undefined', () => { const a = new Uint8Array([1, 2, 3]); a.constructor = undefined; const r = a.slice(1); return Object.getPrototypeOf(r) === Uint8Array.prototype; });
attempt('constructor null', () => { const a = new Uint8Array([1, 2, 3]); a.constructor = null; return a.slice(1); });
attempt('other prototype', () => { const a = new Uint8Array([1, 2, 3]); Object.setPrototypeOf(a, Int8Array.prototype); const r = a.slice(1); return Object.getPrototypeOf(r) === Int8Array.prototype && r.join(); });
attempt('a name of its own', () => { const a = new Uint8Array([1, 2, 3]); a.x = 1; const r = a.slice(1); return show(r) + r.x; });

// buffers that change
attempt('gone while a number is asked for', () => { const a = new Uint8Array([1, 2, 3]); return a.slice({ valueOf() { a.buffer.transfer(); return 1; } }); });
attempt('gone, but nothing to copy', () => { const a = new Uint8Array([1, 2, 3]); return a.slice({ valueOf() { a.buffer.transfer(); return 3; } }); });
attempt('gone before', () => { const a = new Uint8Array([1, 2, 3]); a.buffer.transfer(); return a.slice(); });
attempt('from what is gone', () => { const a = new Uint8Array([1, 2, 3]); a.buffer.transfer(); return Uint8Array.from(a); });
attempt('shorter', () => { const b = new ArrayBuffer(8, { maxByteLength: 16 }), a = new Uint8Array(b).fill(1); return show(a.slice({ valueOf() { b.resize(4); return 2; } })) + show(a); });
attempt('longer', () => { const b = new ArrayBuffer(4, { maxByteLength: 16 }), a = new Uint8Array(b).fill(1); const r = a.slice(0, { valueOf() { b.resize(8); return 9; } }); return show(r) + show(a) + show(a.subarray(2)) + show(a.toSorted()); });
attempt('join, shorter', () => { const b = new ArrayBuffer(4, { maxByteLength: 16 }), a = new Uint8Array(b).fill(1); return a.join({ toString() { b.resize(2); return '-'; } }); });
attempt('join, gone', () => { const a = new Uint8Array(3); return a.join({ toString() { a.buffer.transfer(); return '-'; } }); });

// views on buffers, in code that is hot
const buffer = new Uint8Array(64).map((_, i) => i * 7).buffer;
const LIST = [[], [0], [8], [64], [8, 2], [8, 0], [8, undefined], [undefined, 3], [undefined, undefined], [4, 2], [1, 1], [64, 0], [65], [-1], [-8, 1], [8, -1], [0, 65], [56, 2], [8.9, 1.9], ['8', '1'], [NaN, 1], [null, null], [2 ** 32, 1], [0, 2 ** 53], [2 ** 53], [0, 2 ** 61]];
for (const K of [...KINDS, DataView]) for (const more of LIST) {
  // each has code of its own
  const make = new Function('K', 'b', 'x', 'y', `return ${['new K(b)', 'new K(b, x)', 'new K(b, x, y)'][more.length]}`);
  attempt(`${K.name} on a buffer, ${more.map(String)}`, () => { const v = hot(() => make(K, buffer, ...more)); return `${v.byteOffset} ${v.byteLength} ${v.length} ${v.buffer === buffer} ${Object.getPrototypeOf(v) === K.prototype} ${Object.keys(v).length} ${K === DataView ? v.byteLength > 1 && v.getUint16(0) : show(v)}`; });
}
attempt('buffers that change, hot', () => {
  const view = (b, x, y) => new DataView(b, x, y), rest = (b, x) => new DataView(b, x), words = (b, x, y) => new Uint16Array(b, x, y), all = (b) => new Uint16Array(b);
  const say = (f) => { try { const v = f(); return `${v.byteOffset}+${v.byteLength}`; } catch (e) { return `${e.name}: ${e.message}`; } };
  const four = (b) => [say(() => view(b, 2, 4)), say(() => rest(b, 2)), say(() => words(b, 2, 2)), say(() => all(b))].join(', ');
  for (let i = 0; i < 400; i++) four(buffer);
  const b = new ArrayBuffer(8, { maxByteLength: 32 }), odd = new ArrayBuffer(9), gone = new ArrayBuffer(8), shared = new SharedArrayBuffer(8);
  gone.transfer();
  const v = rest(b, 2), w = all(b), before = `${v.byteLength} ${w.length}`;
  b.resize(16);
  return [four(b), `${before} -> ${v.byteLength} ${w.length}`, four(odd), four(gone), four(shared), four({}), four(new Uint8Array(4)), four(undefined)].join('\n');
});
class MyView extends DataView { two() { return this.getInt16(0); } }
attempt('a DataView of its own', () => hot((i) => new MyView(buffer, i % 8, 2).two()));
attempt('without new', () => DataView(buffer));
attempt('symbols', () => new DataView(buffer, Symbol('here')));
attempt('at', () => hot((i) => { const v = new DataView(buffer, i & 31, 8); v.setUint32(0, i); return `${v.getUint32(0)} ${new Uint8Array(buffer, i & 31, 4)}`; }));

// every kind into every other one in code that is hot and knows both
for (const A of KINDS) attempt(`${A.name}, hot`, () => KINDS.map((B) => {
  const a = big(A) ? new A([1n, -2n, 1n << 62n]) : new A([1.5, -2, 4e9]), work = new Function('K', 'a', 'd', 'd.set(a); return [d, new K(a), K.from(a)];');
  let r; for (let i = 0; i < 200; i++) try { r = work(B, a, new B(4)).map(String).join(' '); } catch (e) { r = e.message.slice(0, 10); }
  return r;
}).join('; '));
attempt('lengths that do not fit', () => [1.5, '2', '1.5', 2 ** 32 + 0.5, { valueOf() { return 7.5; } }, [3], true].map((n) => { try { return new Int32Array(new ArrayBuffer(40), 40, n).length; } catch (e) { return e.message; } }).join('; '));

// memory that is shared, by several views, by the pool of Buffer, or between threads
attempt('set over itself', () => {
  const out = [];
  for (const [A, B, at, from, n, to] of [[Uint8Array, Uint8Array, 0, 1, 8, 2], [Uint8Array, Uint8Array, 3, 0, 8, 0], [Int32Array, Uint32Array, 4, 0, 5, 0], [Uint32Array, Int32Array, 0, 8, 5, 0], [Int8Array, Uint8Array, 1, 0, 9, 0], [Uint8ClampedArray, Uint8Array, 0, 2, 9, 1], [Uint8ClampedArray, Int8Array, 0, 2, 9, 1],
    [Uint16Array, Uint8Array, 0, 3, 6, 0], [Uint8Array, Uint16Array, 5, 0, 8, 0], [Float32Array, Int32Array, 0, 4, 5, 1], [Float64Array, Float32Array, 0, 8, 3, 1], [BigInt64Array, BigUint64Array, 0, 8, 3, 0]]) {
    const bytes = new Uint8Array(64).map((_, i) => i * 37 + 130), d = new A(bytes.buffer, at), s = new B(bytes.buffer, from, n);
    // once cold and then hot, with bytes that are not the same each time
    const put = new Function('d', 's', 'to', 'd.set(s, to)');
    for (let i = 0; i < 200; i++) { put(d, s, to); bytes[i & 63] ^= i; }
    out.push(bytes.join(''));
  }
  return out.join('\n');
});
attempt('shared buffers', () => {
  const b = new SharedArrayBuffer(16), a = new Uint8Array(b), g = new SharedArrayBuffer(8, { maxByteLength: 16 }), t = new Uint8Array(g);
  a.set([1, 2, 3, 4]); t.set([5, 6]);
  const work = new Function('a', 'return [a.slice(1, 4), Uint8Array.from(a), new Uint8Array(a), new Uint8Array(a.buffer, 1, 2), new Uint8Array(a.buffer), new DataView(a.buffer, 1, 2)]');
  const r = [hot(() => work(a)), hot(() => work(t))];
  g.grow(12); t[9] = 9;
  r.push(work(t));
  return r.map((l) => l.map((x) => `${x.byteLength} ${x.byteOffset} ${x.buffer.constructor.name} ${x.buffer === b || x.buffer === g} ${x.join?.() ?? x.getUint8(0)}`).join('; ')).join('\n') + t.length;
});
attempt('Buffers', () => {
  const pooled = Buffer.from('hello world'), whole = Buffer.alloc(6, 'xyz'), u = Uint8Array.prototype;
  const work = new Function('b', 'u', 'return [u.slice.call(b, 1, 4), u.subarray.call(b, 1, 4), b.slice(1, 4), Uint8Array.from(b), new Uint8Array(b), new Uint8Array(b.buffer, b.byteOffset, b.length), u.map.call(b, (x) => x + 1), u.filter.call(b, (x) => x > 110), u.toSorted.call(b), Buffer.from(b)]');
  return [pooled, whole].map((b) => hot(() => work(b, u)).map((x) => `${x.constructor.name} ${Buffer.isBuffer(x)} ${x.buffer === b.buffer} ${x.length} ${[...x]}`).join('; ')).join('\n');
});
attempt('a source that changes the target', () => {
  const out = [];
  for (const how of [(b) => b.resize(2), (b) => b.resize(12), (b) => b.transfer(), (b) => new Uint8Array(b).fill(9)]) for (const list of [
    (act) => [1, 2, { valueOf() { act(); return 3; } }, 4, 5], (act) => ({ length: 5, 0: 1, get 1() { act(); return 2; }, 3: 7 }), (act) => ({ get length() { act(); return 3; }, 0: 1, 1: 2, 2: 3 })]) {
    const b = new ArrayBuffer(8, { maxByteLength: 16 }), t = new Uint8Array(b), f = new Uint8Array(b, 1, 6), say = (g) => { try { g(); return 'ok'; } catch (e) { return e.message; } };
    out.push(say(() => t.set(list(() => how(b)), 1)) + t + '/' + f);
    const c = new ArrayBuffer(8, { maxByteLength: 16 }), v = new Uint8Array(c, 0, 8);
    out.push(say(() => v.set(list(() => how(c)), { valueOf() { return 2; } })) + v);
    const d = new ArrayBuffer(8, { maxByteLength: 16 }), w = new Uint8Array(d).fill(1), x = new Uint8Array(8).fill(2);
    out.push(say(() => x.set(w, { valueOf() { how(d); return 1; } })) + x);
    const e = new ArrayBuffer(8, { maxByteLength: 16 }), y = new Uint8Array(e).fill(1);
    out.push(say(() => y.set(x, { valueOf() { how(e); return 0; } })) + y);
  }
  return out.join('\n');
});
attempt('a species that changes the source', () => {
  const out = [];
  for (const how of [(b) => b.resize(2), (b) => b.resize(12), (b) => b.transfer(), (b) => new Uint8Array(b).fill(9)]) for (const m of ['slice', 'map', 'filter', 'subarray']) {
    const b = new ArrayBuffer(8, { maxByteLength: 16 }), a = new Uint8Array(b).map((_, i) => i), t = new Uint8Array(b);
    t.set([1, 2, 3, 4, 5, 6, 7, 8]);
    t.constructor = { [Symbol.species]: function (...l) { how(b); return new Uint8Array(...l); } };
    try { const r = m === 'slice' ? t.slice(1) : m === 'subarray' ? t.subarray(0, 1) : t[m]((x) => x); out.push(`${m} ${r} ${t.length}`); } catch (e) { out.push(`${m} ${e.name}: ${e.message}`); }
  }
  return out.join('\n');
});
attempt('a species that gives the source itself', () => {
  const t = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  t.constructor = { [Symbol.species]: function (n) { return new Uint8Array(t.buffer, 1, 7); } };
  return show(t.slice(0, 5)) + [...t];
});
attempt('views that follow their buffer, hot', () => {
  const b = new ArrayBuffer(8, { maxByteLength: 32 }), t = new Uint8Array(b, 2), f = new Uint8Array(b, 2, 4), out = [];
  const work = new Function('a', 'return [a.slice(), a.slice(1, 3), a.subarray(1), Uint8Array.from(a), new Uint8Array(a)].map((x) => x.length + ":" + x.byteOffset + ":" + x).join(" ")');
  const say = (x) => { try { return work(x); } catch (e) { return `${e.name}: ${e.message}`; } };
  for (const n of [8, 5, 20, 1, 2, 8]) { b.resize(n); new Uint8Array(b).fill(n); for (let i = 0; i < 120; i++) { say(t); say(f); } out.push(say(t), say(f)); }
  return out.join('\n');
});

// what is said when something is wrong
{
  const t = (f) => attempt(f.toString().slice(6), f);
  const b = new ArrayBuffer(64);
  for (const v of [null, undefined, 5]) { t(() => Uint8Array.from(v)); t(() => Array.from(v)); }
  t(() => Uint8Array.from.call({}, [])); t(() => Uint8Array.from.call(undefined, [])); t(() => Uint8Array.from.call(() => 1, [])); t(() => Uint8Array.of.call(5)); t(() => Uint8Array.from([], 5)); t(() => Uint8Array.from([], {})); t(() => Uint8Array.from.call(Array, [1])); t(() => Uint8Array.from.call(function () { return new Uint8Array(0); }, [1]));
  for (const c of [null, 5, 'x']) { const a = new Uint8Array(3); a.constructor = c; t(() => a.slice()); t(() => a.map((x) => x)); t(() => a.subarray(1)); const r = /a/; r.constructor = c; t(() => r[Symbol.split]('a')); t(() => r[Symbol.matchAll]('a')); const p = Promise.resolve(); p.constructor = c; t(() => p.then()); t(() => p.finally(() => {})); const q = new ArrayBuffer(3); q.constructor = c; t(() => q.slice(1)); const s = [1]; s.constructor = c; t(() => s.map((x) => x)); }
  for (const c of [{ [Symbol.species]: 5 }, { [Symbol.species]: {} }, { [Symbol.species]: () => 1 }]) { const a = new Uint8Array(3); a.constructor = c; t(() => a.slice()); const p = Promise.resolve(); p.constructor = c; t(() => p.then()); const q = new ArrayBuffer(3); q.constructor = c; t(() => q.slice(1)); const r = /a/; r.constructor = c; t(() => r[Symbol.split]('a')); const s = [1]; s.constructor = c; t(() => s.map((x) => x)); const S = new SharedArrayBuffer(3); S.constructor = c; t(() => S.slice(1)); }
  for (const x of [-1, -8.9, '-3', -Infinity, 2 ** 60, { valueOf: () => -1 }, [-1]]) { t(() => new Uint8Array(b, x)); t(() => new Uint16Array(b, 0, x)); t(() => new DataView(b, x)); t(() => new DataView(b, 0, x)); t(() => new DataView(b, 65, x)); }
  t(() => new Uint16Array(b, 1)); t(() => new Uint16Array(b, '1')); t(() => new Uint16Array(b, 66)); t(() => new Uint16Array(b, 0, '99')); t(() => new Uint16Array(new ArrayBuffer(3))); t(() => new DataView(b, 1, '99')); t(() => new DataView(b, 99)); t(() => new DataView(b, '99'));
  { const g = new ArrayBuffer(8); g.transfer(); t(() => new Uint8Array(g)); t(() => new Uint8Array(g, -1)); t(() => new Uint8Array(g, 0, -1)); t(() => new DataView(g)); t(() => new DataView(g, -1)); t(() => new DataView(g, 0, -1)); }
  t(() => BigInt.asIntN(-1, 1n)); t(() => new ArrayBuffer(1, { maxByteLength: -1 }));
}

// and when the library's own things are other ones: last, as it stays so
const plain = new Uint8Array([1, 2, 3]);
const four = () => { const s = [], f = [() => plain.slice(1), () => Uint8Array.from(plain), () => Uint8Array.from([4, 5]), () => new Uint8Array(new Set([1]))]; for (let i = 0; i < 4; i++) { try { s.push(show2(f[i]())); } catch (e) { s.push(`${e.name}: ${e.message}`); } } return s.join(' '); };
const show2 = (x) => `${Object.getPrototypeOf(x).constructor.name}(${Array.prototype.join.call(x)})`;
attempt('before', () => hot(four));
const next = Object.getPrototypeOf([][Symbol.iterator]()).next;
Object.getPrototypeOf([][Symbol.iterator]()).next = function () { const r = next.call(this); return r.done ? r : { done: false, value: r.value + 10 }; };
attempt('another next', () => hot(four));
Object.getPrototypeOf([][Symbol.iterator]()).next = next;
attempt('the old next', () => hot(four));
const of = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array), Symbol.species);
Object.defineProperty(Object.getPrototypeOf(Uint8Array), Symbol.species, { configurable: true, get() { return Int16Array; } });
attempt('another species', () => hot(four));
Object.defineProperty(Object.getPrototypeOf(Uint8Array), Symbol.species, of);
attempt('the old species', () => hot(four));
Object.defineProperty(Uint8Array, Symbol.species, { configurable: true, value: Float32Array });
attempt('a species of Uint8Array', () => hot(four));
delete Uint8Array[Symbol.species];
Uint8Array.prototype.constructor = Uint8ClampedArray;
attempt('another constructor', () => hot(four));
Uint8Array.prototype.constructor = Uint8Array;
attempt('the old constructor', () => hot(four));

if (process.argv.includes('--print')) console.log(lines.join('\n')); else {
  const want = require('fs').readFileSync(__dirname + '/typed_copies.txt', 'utf8').trimEnd().split('\n'), got = lines.join('\n').split('\n');
  for (let i = 0; i < Math.max(want.length, got.length); i++) if (want[i] !== got[i]) { console.log(`line ${i + 1}\n  want ${want[i]}\n  got  ${got[i]}`); process.exitCode = 1; }
}
