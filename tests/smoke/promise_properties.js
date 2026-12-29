// A promise keeps more than three properties of its own, also where the same code has added them to other objects before.
'use strict';
const assert = require('node:assert');
const names = ['on', 'once', 'off', 'json', 'buffer', 'text'];
const kinds = [() => ({}), () => new Map(), () => class {}, () => [], () => ({ a: 1 }), () => ({ b: 1 }), () => ({ c: 1 }), () => ({ d: 1, e: 2 }), () => function () {}.bind()];
const dress = (o) => { o.on = 'on'; o.once = 'once'; o.off = 'off'; o.json = 'json'; o.buffer = 'buffer'; o.text = 'text'; return o; };
let done = false;
process.on('exit', () => assert.ok(done, 'an await never ended'));
(async () => {
  for (let i = 0; i < 3000; i++) {
    for (const make of kinds) dress(make());
    let resolve;
    const p = dress(new Promise((r) => { resolve = r; })), seen = [];
    p.then(() => seen.push(1));
    p.then(() => seen.push(2));
    resolve();
    await p;
    assert.deepStrictEqual([...names.map((name) => p[name]), ...seen], [...names, 1, 2]);
  }
  done = true;
})();
