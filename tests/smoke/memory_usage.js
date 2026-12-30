// What process.memoryUsage() costs does not grow with the heap: pools of workers ask after each task. And it still sees what is made and let go.
'use strict';
const assert = require('assert'), v8 = require('v8');
const used = () => process.memoryUsage().heapUsed;
const start = used();
let kept = Array.from({ length: 100000 }, (_, i) => ({ i, list: [i, i + 1] }));
const full = used();
assert.ok(full - start > 5e6, `objects: ${full - start}`);
const t = performance.now();
for (let i = 0; i < 2000; i++) { process.memoryUsage(); v8.getHeapStatistics(); }
const took = performance.now() - t;
assert.ok(took < 2000, `took ${took} ms`); // it was ten seconds
let texts = Array.from({ length: 2000 }, (_, i) => String(i).repeat(1000));
for (const s of texts) s.charCodeAt(5);
assert.ok(used() - full > 3e6, `texts: ${used() - full}`);
const before = used();
let long = Array(3e5).fill('x'.repeat(99)).join('y');
assert.ok(used() - before > 2.5e7, `a long one: ${used() - before}`);
assert.strictEqual(long.length + kept.length + texts.length, 3e7 - 1 + 102000);
kept = texts = long = undefined;
v8.setFlagsFromString('--expose-gc');
require('vm').runInNewContext('gc')();
assert.ok(used() < full, `after a collection: ${used()} of ${full}`);
const { rss, heapTotal, heapUsed } = process.memoryUsage();
assert.ok(rss > 1e7 && process.memoryUsage.rss() > 1e7 && heapUsed <= heapTotal);
