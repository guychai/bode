'use strict';
// indexOf, lastIndexOf and includes of a Buffer for text give what they give for the bytes of that text.
const assert = require('assert');
let seed = 7;
const r = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const pieces = ['a', 'b', 'ab', 'é', '€', '😀', '\ud800', '\0', 'abc', ' '];
const text = (n) => { let s = ''; for (let i = r(n); i >= 0; i--) s += pieces[r(pieces.length)]; return s; };
const kinds = [(b) => b, (b) => Buffer.concat([Buffer.from('ab'), b]).subarray(2), (b) => b.subarray(0, b.length >> 1)];
for (let i = 0; i < 20000; i++) {
  const buffer = kinds[r(3)](Buffer.from(text(20))), what = r(9) === 0 ? '' : text(4), bytes = Buffer.from(what);
  for (const name of ['indexOf', 'lastIndexOf', 'includes']) assert.strictEqual(buffer[name](what), buffer[name](bytes), `${name} ${JSON.stringify(what)}`);
}
const long = Buffer.from(`${'a'.repeat(5000)}b${'a'.repeat(5000)}`);
assert.strictEqual(long.indexOf(`${'a'.repeat(2000)}b`), 3000);
assert.strictEqual(long.lastIndexOf(`b${'a'.repeat(2000)}`), 5000);
const gone = Buffer.from(new ArrayBuffer(8));
structuredClone(gone.buffer, { transfer: [gone.buffer] });
assert.strictEqual(gone.indexOf('ab'), -1);
const shadowed = Buffer.from('xxab');
Object.defineProperty(shadowed, 'length', { value: 2 });
console.log(shadowed.indexOf('ab'), shadowed.lastIndexOf('x'), Uint8Array.prototype.indexOf.call(shadowed, 97));
console.log('ok');
