// Objects with so many fields that each has a table of keys of its own (more than 128) are much memory for few objects: collections must come in time.
const assert = require('node:assert');
const Big = new Function(`return class { constructor(i) { ${Array.from({ length: 200 }, (_, k) => `this.f${k} = i;`).join(' ')} } }`)();
const kept = new Array(32);
const before = process.memoryUsage().rss;
for (let i = 0; i < 60000; i++) kept[i & 31] = new Big(i);
const grown = (process.memoryUsage().rss - before) / 1e6;
assert.ok(grown < 120, `${grown} MB more`); // 200 to 400 without that, 45 with it
assert.strictEqual(kept[5].f199, 59973);
console.log('ok');
