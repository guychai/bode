// What machine code knows of a prototype stays right while other properties come and go there: those that stay may move, as the third one of an
// array does when there is a fourth.
'use strict';
const assert = require('node:assert');

const kinds = { Array: () => [], Object: () => ({}), Function: () => function () {}, Bound: () => (() => 1).bind(null), Promise: () => Promise.resolve(1), Map: () => new Map(), RegExp: () => /x/, Date: () => new Date(0),
  Class: () => class { static s = 1; }, Null: () => ({ __proto__: null }), Iterator: () => [].values().map(String) };
let seed = 11;
const any = (n) => (seed = (seed * 48271) % 2147483647) % n;

for (const [kind, make] of Object.entries(kinds)) {
  // each has its own functions, so that they are compiled for this kind
  const read = new Function('o', 'return [o.k0, o.k1, o.k2, o.k3, o.k4, o.nobody];'), add = new Function('o', 'v', 'o.mine = v; return o.mine;'), again = new Function('o', 'return o.k2;');
  for (let round = 0; round < 60; round++) {
    const p = make(), has = 1 + any(5), told = [], names = [];
    for (let i = 0; i < 5; i++) { told.push(i < has ? `${kind}${i}` : undefined); if (i < has) p[`k${i}`] = told[i]; }
    told.push(undefined);
    const look = (what) => {
      for (let i = 0; i < 25; i++) {
        const o = { __proto__: p };
        assert.deepStrictEqual(read(o), told, `${kind} ${round}: ${what}`);
        assert.strictEqual(again(p), told[2], `${kind} ${round}: ${what}`);
        assert.strictEqual(add(o, i), i);
        assert.ok(Object.hasOwn(o, 'mine'));
      }
    };
    look('new');
    for (let step = 0; step < 6; step++) {
      if (names.length === 0 || any(3)) { const n = any(4) ? `n${round}x${step}` : Symbol('n'); names.push(n); p[n] = step; look(`${String(n)} came`); }
      else { const [n] = names.splice(any(2) ? names.length - 1 : any(names.length), 1); delete p[n]; look(`${String(n)} went`); }
    }
    // what is asked for comes, goes, and is in the way
    if (round % 5 === 0) {
      p.nobody = 'here'; told[5] = 'here'; look('nobody came');
      delete p.nobody; told[5] = undefined; look('nobody went');
      Object.defineProperty(p, 'mine', { value: 0, configurable: true });
      assert.throws(() => { const o = { __proto__: p }; new Function('o', '"use strict"; o.mine = 1;')(o); }, TypeError);
      const o = { __proto__: p }; try { add(o, 1); } catch { /* strict or not */ }
      assert.ok(!Object.hasOwn(o, 'mine'));
      delete p.mine; look('mine went');
    }
  }
}
