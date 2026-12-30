'use strict';
// What a typed array has itself, asked for in a loop that becomes machine code: names, indexes as numbers and as texts, texts that are numbers but no indexes, symbols.
const assert = require('assert');
const HAS = Object.prototype.hasOwnProperty;
const mark = Symbol('mark');

const direct = (o, k) => o.hasOwnProperty(k);
const called = (o, k) => HAS.call(o, k);
const has = (o, k) => Object.hasOwn(o, k);

const keys = ['length', 'buffer', 'byteOffset', 'byteLength', 'extra', 'none', '', '0', '3', '4', '00', '-0', '-1', '1.5', '1e3', '4294967295', '4294967296',
  'Infinity', '-Infinity', 'NaN', 'constructor', 0, 3, 4, -1, 1.5, NaN, mark, Symbol.toStringTag, 'le' + 'ngth'.slice(0), String(3)];

function views() {
  const plain = new Uint8Array(4);
  const more = new Float64Array(4);
  more.extra = 1;
  more[mark] = 2;
  const large = new Int16Array(4);
  for (let i = 0; i < 200; i++) large['name' + i] = i;
  large.extra = 3;
  class Own extends Uint32Array { constructor(n) { super(n); this.length2 = n; Object.defineProperty(this, 'length', { value: 'own' }); } }
  const tracking = new Uint8Array(new ArrayBuffer(4, { maxByteLength: 16 }));
  const gone = new Uint8Array(4);
  structuredClone(gone.buffer, { transfer: [gone.buffer] });
  return { plain, more, large, own: new Own(4), buffer: Buffer.alloc(4), big: new BigInt64Array(4), tracking, gone, view: new DataView(new ArrayBuffer(4)), array: [1, 2, 3, 4], map: new Map() };
}

// what is so, asked in another way
const listed = (o, k) => Reflect.ownKeys(o).includes(typeof k === 'symbol' ? k : String(k));

for (const [name, o] of Object.entries(views())) {
  for (const k of keys) {
    const want = listed(o, k);
    for (let i = 0; i < 400; i++) {
      if (direct(o, k) !== want || called(o, k) !== want || has(o, k) !== want) assert.fail(`${name} ${String(k)} after ${i}: ${direct(o, k)} ${called(o, k)} ${has(o, k)}, not ${want}`);
    }
  }
}

// one that changes while the loop is hot
{
  const a = new Uint8Array(2);
  let n = 0;
  for (let i = 0; i < 6000; i++) {
    if (i === 3000) a.late = 1;
    if (i === 4000) delete a.late;
    if (i === 5000) Object.defineProperty(a, 'late', { get() { throw new Error('read'); }, configurable: true });
    if (HAS.call(a, 'late')) n++;
  }
  assert.strictEqual(n, 2000);
}
{
  const a = new Uint8Array(new ArrayBuffer(2, { maxByteLength: 8 }));
  let n = 0;
  for (let i = 0; i < 6000; i++) {
    if (i === 3000) a.buffer.resize(4);
    if (i === 5000) a.buffer.resize(1);
    if (HAS.call(a, 3)) n++;
    if (HAS.call(a, '1')) n++;
  }
  assert.strictEqual(n, 7000);
}
console.log('ok');
