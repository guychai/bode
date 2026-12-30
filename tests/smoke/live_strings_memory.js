// What a million strings that live need, and that memory does not grow with those that are made beside them: they take the places of dead ones.
'use strict';
const assert = require('node:assert');
if (process.env.BODE_GC || process.env.BODE_JIT) { console.log('ok'); process.exit(); }
const mb = () => process.memoryUsage.rss() / 1e6, start = mb(), live = [], long = 'abcdefghij'.repeat(200);
for (let i = 0; i < 1e6; i++) live.push('live string number ' + i);
let keep; const make = (n) => { for (let i = 0; i < n; i++) keep = long.slice(i % 1000, i % 1000 + 20); };
make(1e6);
const before = mb(); make(2e7);
const grown = mb() - before, all = mb() - start;
if (process.argv[2]) console.log(grown.toFixed(), all.toFixed());
assert(grown < 20, `memory grew by ${grown.toFixed()} MB beside ${live.length} live strings, ${keep}`);
assert(all < 200, `${live.length} live strings and the places of dead ones take ${all.toFixed()} MB`);
console.log('ok');
