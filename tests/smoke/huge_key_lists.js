// The names of the elements of a very large typed array do not fit into a list: that is an error, and nobody has to wait or run out of memory for it.
'use strict';
const assert = require('assert');
let a;
try { a = new Uint8Array(2 ** 32); } catch { process.exit(0); }
for (const f of [() => Object.keys(a), () => { for (const k in a) throw k; }, () => Reflect.ownKeys(a), () => Object.getOwnPropertyNames(a), () => Object.entries(a), () => ({ ...a }), () => Object.assign({}, a)]) {
  assert.throws(f, RangeError, String(f));
}
