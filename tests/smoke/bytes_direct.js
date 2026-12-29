'use strict';
// What machine code does with bytes itself: texts to bytes and back, copies, comparisons, lists of numbers. The results must be those of the slow way, whatever the
// sizes, the places and what is in them, and however hot the code is.
const { createHash } = require('node:crypto');
const out = [];
const list = (b) => Array.from(b).join();
const caught = (f) => { try { return f(); } catch (e) { return e.name + ':' + (e.code ?? e.message); } };

// one function for each, so that each is compiled for itself
const DO = {
  byteLength: (s) => Buffer.byteLength(s),
  byteLengthAs: (s, e) => Buffer.byteLength(s, e),
  from: (s) => Buffer.from(s),
  hex: (b) => b.toString('hex'),
  base64: (b) => b.toString('base64'),
  base64url: (b) => b.toString('base64url'),
  latin1: (b) => b.toString('latin1'),
  part: (b, e, from, to) => b.toString(e, from, to),
  fromHex: (s) => Buffer.from(s, 'hex'),
  fromBase64: (s) => Buffer.from(s, 'base64'),
  fromBase64url: (s) => Buffer.from(s, 'base64url'),
  fromLatin1: (s) => Buffer.from(s, 'latin1'),
  write: (b, s) => b.write(s),
  writeAt: (b, s, at) => b.write(s, at),
  writeSome: (b, s, at, n) => b.write(s, at, n),
  writeAs: (b, s, at, e) => b.write(s, at, e),
  set: (a, b, at) => a.set(b, at),
  setStart: (a, b) => a.set(b),
  compare: (a, b) => Buffer.compare(a, b),
  equals: (a, b) => a.equals(b),
  compareSome: (a, b, c, d, e, f) => a.compare(b, c, d, e, f),
  copy: (a, b, at, from, to) => a.copy(b, at, from, to),
  fromList: (l) => Buffer.from(l),
  u8: (l) => new Uint8Array(l),
  i8: (l) => new Int8Array(l),
  clamped: (l) => new Uint8ClampedArray(l),
  u16: (l) => new Uint16Array(l),
  i16: (l) => new Int16Array(l),
  i32: (l) => new Int32Array(l),
  u32: (l) => new Uint32Array(l),
  f32: (l) => new Float32Array(l),
  f64: (l) => new Float64Array(l),
  alloc: (n) => Buffer.alloc(n),
  concat: (l) => Buffer.concat(l),
};
const encoder = new TextEncoder();
DO.encode = (s) => encoder.encode(s);
DO.encodeInto = (s, b) => encoder.encodeInto(s, b);

const plain = new TextDecoder(), fatal = new TextDecoder('utf-8', { fatal: true }), marked = new TextDecoder('utf-8', { ignoreBOM: true }), utf16 = new TextDecoder('utf-16le');
DO.decode = (b) => plain.decode(b);
DO.decodeFatal = (b) => fatal.decode(b);
DO.decodeMarked = (b) => marked.decode(b);
DO.decodeSixteen = (b) => utf16.decode(b);
DO.decodeStream = (a, b) => plain.decode(a, { stream: true }) + '/' + plain.decode(b);

/** Calls it for every list of arguments, again and again, and notes what the last time gave. */
function all(name, cases, show = String) {
  const f = DO[name];
  let last;
  for (let round = 0; round < 40; round++) last = cases.map((c) => caught(() => show(f(...c), c)));
  out.push(name + ' ' + last.join('|'));
}

const bytes = (n, k = 7) => Buffer.from(Array.from({ length: n }, (_, i) => (i * k + n * 31) & 255));
const sizes = [...Array(36).keys(), 47, 48, 49, 63, 64, 65, 100, 127, 128, 200, 1000, 3000, 5000];
const texts = [...sizes.map((n) => 'The quick brown fox, 0123456789.'.repeat(200).slice(0, n)), 'é', 'aé', 'abcdefghé', 'ÿ'.repeat(40), '€', 'a€b', '\u{1F600}', 'x\u{1F600}', '\ud83d', '\ude00a', 'a'.repeat(33) + 'ü' + 'b'.repeat(33), 'a'.repeat(50) + '日本', '\0\x01\x7f\x80'];
const one = texts.map((s) => [s]);
all('byteLength', one);
for (const e of ['utf8', 'latin1', 'hex', 'base64', 'utf16le', 'ascii']) all('byteLengthAs', texts.map((s) => [s, e]));
all('from', one, list);
all('fromLatin1', one, list);
all('encode', one, list);
all('encodeInto', texts.flatMap((s) => [0, 1, 5, 16, 100, 6000].map((n) => [s, new Uint8Array(n)])), (r, [, b]) => r.read + ':' + r.written + ':' + list(b.subarray(0, 60)));
all('write', texts.flatMap((s) => [0, 1, 7, 16, 100].map((n) => [Buffer.alloc(n, 1), s])), (r, [b]) => r + ':' + list(b));
all('writeAt', texts.slice(0, 40).flatMap((s) => [0, 1, 3, 15, 20].map((at) => [Buffer.alloc(20, 1), s, at])), (r, [b]) => r + ':' + list(b));
all('writeSome', texts.slice(20, 45).flatMap((s) => [[0, 5], [3, 0], [3, 40], [20, 0], [0, 20]].map(([at, n]) => [Buffer.alloc(20, 1), s, at, n])), (r, [b]) => r + ':' + list(b));
for (const e of ['utf8', 'latin1', 'hex', 'base64', 'ucs2']) all('writeAs', [...texts.slice(0, 20), 'abcdef0123', 'YWJj', 'zz'].map((s) => [Buffer.alloc(20, 1), s, 2, e]), (r, [b]) => r + ':' + list(b));

const blobs = sizes.map((n) => [bytes(n)]);
for (const name of ['hex', 'base64', 'base64url', 'latin1']) {
  all(name, blobs);
  all('part', sizes.slice(0, 50).flatMap((n) => [[0, n], [1, n], [2, n - 3], [-1, 2 * n], [n, 0]].map(([a, b]) => [bytes(n), name, a, b])));
}
all('hex', [[bytes(256, 1)]]);
all('base64', [[Buffer.from(Array.from({ length: 192 }, (_, i) => (i * 4 + (i >> 6)) & 255))], [bytes(256, 1)]]);
const digits = sizes.map((n) => bytes(n).toString('hex'));
all('fromHex', [...digits, ...digits.map((s) => s.toUpperCase()), ...digits.map((s) => s.slice(1)), 'abxy', 'xy', 'a', '0g', '0', 'ab cd', 'abcdefghij', '0123456789abcdef0123456789abcdeF0:', 'é0', '00é0', '@`GgFf', '€€', '/0:9'].map((s) => [s]), list);
const letters = sizes.map((n) => bytes(n).toString('base64'));
const oddly = ['=', '==', 'A', 'AA', 'AAA', 'AAAA=', 'AA=A', 'AA==AAAA', 'A A A A', 'AAAA\nAAAA', ' AAAA', '-_-_', '+/+/', '+_-/', 'AAA*', 'é', 'AAAAé', 'AA€A', 'YWJj\r\nZGVm\r\n', 'YWJjZGVmZ2hpamtsbW5vcA', 'YWJjZGVmZ2hpamtsbW5vcA=', 'YWJjZGVmZ2hpamtsbW5vcA===', 'AB', 'ABC', '//', '//8'];
all('fromBase64', [...letters, ...letters.map((s) => s.replaceAll('=', '')), ...letters.map((s) => s.replaceAll('+', '-').replaceAll('/', '_')), ...letters.map((s) => s.slice(1)), ...oddly].map((s) => [s]), list);
all('fromBase64url', [...letters, ...oddly].map((s) => [s]), list);

// texts of bytes: ASCII, characters that are cut off, marks, wrong bytes, views of all kinds
{
  const utf8 = texts.map((s) => Buffer.from(s)), odd = ['efbbbf', 'efbbbf61', 'efbb', '61efbbbf', 'c3', 'ff61', 'eda080', 'f09f98', '6162c328', '80'].map((h) => Buffer.from(h, 'hex'));
  const gone = new Uint8Array(5); structuredClone(gone.buffer, { transfer: [gone.buffer] });
  const growing = new Uint8Array(new ArrayBuffer(6, { maxByteLength: 9 })).fill(66), shared = new Uint8Array(new SharedArrayBuffer(4)).fill(67);
  const views = [...utf8, ...odd, ...utf8.slice(0, 40).map((b) => new Uint8Array([1, ...b, 2]).subarray(1, b.length + 1)), gone, gone.buffer, growing, shared, new Uint16Array([0x6161, 0x6262]), new Int8Array([97, -1]),
    new DataView(new ArrayBuffer(9), 2, 5), new ArrayBuffer(3), new ArrayBuffer(0), undefined].map((v) => [v]);
  for (const name of ['decode', 'decodeFatal', 'decodeMarked']) all(name, [...views, [1], ['ab'], [null]], (t) => t.length + ':' + escape(t));
  for (const name of ['decode', 'decodeFatal']) { all(name, utf8.map((v) => [v]), escape); all(name, [[new Uint8Array(0)], [gone]], escape); }
  all('decodeSixteen', views.slice(0, 50), escape);
  all('decodeStream', utf8.slice(-12).map((b) => [b.subarray(0, 2), b.subarray(2)]), escape);
  all('decode', utf8.slice(0, 30).map((v) => [v]), escape);
}

// copies between arrays of all kinds, and within one
const kinds = [Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
for (const A of kinds) for (const B of kinds) all('set', [[0, 0], [5, 0], [16, 8], [40, 3], [64, 1], [65, 0], [70, 0], [3, -1], [3, 65], [2, 1.7], [2, NaN]].map(([n, at]) => [new A(68), B.from(bytes(n)), at]), (r, [a]) => r + ':' + list(a));
for (const A of [Uint8Array, Uint16Array, Float64Array]) all('set', [[0, 9, 3], [3, 12, 0], [0, 40, 1], [1, 41, 0], [0, 64, 0], [8, 24, 9]].map(([a, b, at]) => { const x = A.from(bytes(64)); return [x, x.subarray(a, b), at]; }), (r, [a]) => r + ':' + list(a));
all('setStart', [[new Uint8Array(4), new Uint8Array(4).fill(9)], [new Uint8Array(4), new Uint8Array(5)], [new Uint8Array(4), [1, 2, 300]], [new Uint8Array(4), '123'], [new Uint8Array(4), 5], [new Uint8Array(4), null], [new BigInt64Array(2), new BigInt64Array(2).fill(3n)], [new BigInt64Array(2), new Uint8Array(2)]], (r, [a]) => r + ':' + list(a));

// comparisons: equal, longer, different in each place
const pairs = sizes.slice(0, 48).flatMap((n) => { const a = bytes(n), l = [[a, bytes(n)], [a, bytes(n + 1).subarray(0, n)], [a, Buffer.concat([a, a])]]; for (const i of [0, 1, 7, 8, 15, 16, n - 1]) if (i >= 0 && i < n) { const b = Buffer.from(a); b[i] ^= 128; l.push([a, b], [b, a]); } return l; });
all('compare', [...pairs, [new Uint8Array(3), new Uint8Array(2)], [1, new Uint8Array(2)], [new Uint8Array(2), 'a'], [new Uint16Array(2), new Uint8Array(4)]]);
all('equals', [...pairs, [bytes(3), 'a'], [bytes(0), new Uint8Array(0)]]);
all('compareSome', [[], [0], [0, 5], [2, 9, 2, 9], [2, 9, 3, 9], [9, 2], [0, 20, 0, 20], [0, 0, 5, 5], [0, 21], [undefined, 4, undefined, 4]].map((r) => [bytes(20), Buffer.from(bytes(20)), ...r]));
all('copy', [[0, 0, 20], [5, 0, 20], [0, 5, 9], [19, 0, 20], [20, 0, 20], [21, 0, 20], [0, 9, 5], [0, 20, 20], [0, 21, 22], [-1, 0, 5], [2, -1, 5], [1, 2], [3]].map((r) => [bytes(20), Buffer.alloc(20), ...r]), (r, [, b]) => r + ':' + list(b));

// lists of numbers of every kind
const some = [0, -0, 1, -1, 127, 128, 255, 256, 257, -129, 32768, 65536, 1.5, 2.5, 0.5, -0.5, 254.5, 255.5, 1e9, 2 ** 31, 2 ** 32, 2 ** 32 + 5, -(2 ** 31) - 1, 2 ** 53, 1e20, -1e20, 1e300, NaN, Infinity, -Infinity, 1e-300, 3.4e38, 3.5e38];
const lists = [[], [1], [1, 2, 3], some, sizes, Array.from({ length: 100 }, (_, i) => i * 1.25), Array(5), [1, , 3], [1, '2', 3], [1, null, undefined, true], [{ valueOf: () => 7 }], Array.from({ length: 700 }, (_, i) => i), Array.from({ length: 1025 }, (_, i) => -i)];
for (const name of ['u8', 'i8', 'clamped', 'u16', 'i16', 'i32', 'u32', 'f32', 'f64']) all(name, lists.map((l) => [l]), (a) => a.length + ':' + Array.from(a, (x) => Object.is(x, -0) ? '-0' : x));
all('fromList', [...lists.map((l) => [l]), [[1n]], [{ length: 3, 0: 1, 2: 5 }], [new Uint16Array([1, 300])], [[Symbol.iterator]]], list);
all('u8', [[5], [0], [-1], [1.5], [undefined], ['3'], [new Set([1, 2])], [new Uint16Array([1, 300])], [new ArrayBuffer(3)], [{ length: 2 }]], list);
all('alloc', sizes.map((n) => [n]), (b) => b.length + ':' + b.every((x) => x === 0));
all('concat', [[[]], [[bytes(3)]], [[bytes(3), bytes(0), bytes(40)]], [[new Uint8Array(2), bytes(9)]], [[1]]], list);

// an iterator of its own takes over
{
  const l = [1, 2, 3];
  l[Symbol.iterator] = function* () { yield 9; };
  all('u8', [[l], [[1, 2]]], list);
  all('fromList', [[l]], list);
}
// detached, shared, growing
{
  const gone = new Uint8Array(8); structuredClone(gone.buffer, { transfer: [gone.buffer] });
  const grows = new ArrayBuffer(8, { maxByteLength: 32 }), view = new Uint8Array(grows), fixed = new Uint8Array(grows, 2, 4);
  const shared = new Uint8Array(new SharedArrayBuffer(8));
  for (let i = 0; i < 100; i++) {
    grows.resize(i % 32);
    const line = [caught(() => DO.setStart(gone, bytes(2))), caught(() => DO.setStart(bytes(9), gone)), caught(() => DO.setStart(view, bytes(9))), caught(() => DO.setStart(fixed, bytes(3))), caught(() => DO.setStart(shared, bytes(8))), caught(() => DO.compare(gone, bytes(1))), caught(() => DO.encodeInto('abcdefghijk', view).written), caught(() => DO.encodeInto('abc', gone).written), list(view), fixed.length ? list(fixed) : 'none', list(shared)];
    if (i > 80) out.push(line.join('|'));
  }
}
// memory of dead buffers is used again: it must be empty, or belong to one alone
{
  const kept = [];
  for (let i = 0; i < 60000; i++) {
    const a = Buffer.alloc(40 + i % 100), b = new Uint8Array(i % 700), c = new Uint8Array([i, i + 1, i + 2]);
    if (a[i % 40] !== 0 || (b.length > 0 && b[b.length - 1] !== 0)) throw new Error('not empty ' + i);
    a.fill(i); b.fill(i);
    if (i % 100 === 0) kept.push([i, a, b, c]);
  }
  for (const [i, a, b, c] of kept) if (!a.every((x) => x === (i & 255)) || !b.every((x) => x === (i & 255)) || c[2] !== (i + 2 & 255)) throw new Error('not its own ' + i);
}

const text = out.join('\n');
if (process.argv[2] === 'show') console.log(text);
const hash = createHash('sha256').update(text).digest('hex');
if (hash !== '0cdf090a564e2665d23fbacfcb4529b617ab07bfd8578d7f45907c338e69a261') { console.log(hash); process.exitCode = 1; } // what Node gives
