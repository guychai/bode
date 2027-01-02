// What a program lets go of with `= null` is gone, also where machine code runs and nobody reads the variable again.
const assert = require('assert');
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');

const used = () => { gc(); return process.memoryUsage().heapUsed; };
const before = used();
const gone = (what) => { const more = used() - before; assert(more < 2e7, `${what}: ${more} bytes more`); };

let list = [];
for (let i = 0; i < 300000; i++) list.push({ i, t: [i] });
list = null;
gone('a list');

let chain = {};
for (let i = 0; i < 300000; i++) chain = { i, chain, t: [i] };
chain = undefined;
gone('a chain');

let text = [];
for (let i = 0; i < 300000; i++) text[i] = `number ${i} of many texts`;
text = 0;
gone('texts');

function within(n, all) {
  let a = [], b = [];
  for (let i = 0; i < n; i++) { a.push([i]); b.push([i, i]); }
  const sum = a.length + b.length;
  a = null;
  if (all) b = null;
  for (let i = 0; i < 10; i++) if (i === 9 && all) gone('two lists');
  return sum;
}
for (let i = 0; i < 300; i++) assert.strictEqual(within(10, false), 20);
assert.strictEqual(within(300000, true), 600000);

// one that is read later stays
let kept = [];
for (let i = 0; i < 100000; i++) kept.push([i]);
let also = kept;
kept = null;
gc();
assert.strictEqual(also.length, 100000);
assert.strictEqual(also[99999][0], 99999);
also = null;
gone('a list with two names');
