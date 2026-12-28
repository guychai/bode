'use strict';
// An async function that returns a fulfilled promise asks the value of that once more for `then`: a getter runs, and what became a thenable since is called.
const assert = require('node:assert');

let asked = 0;
const kinds = {
  getter: () => Object.create({ get then() { asked++; return 1; } }),
  own: () => ({ get then() { asked++; return undefined; } }),
  proxy: () => new Proxy({}, { get(o, k) { if (k === 'then') asked++; return o[k]; } }),
};
const returns = {
  plain: async (x) => x,
  awaited: async (x) => { await x; return x; },
  finally: async (x) => { try { await null; } finally { asked += 0; } return x; },
  nested: async (x) => returns.plain(x),
  arrow: async (x) => { for (const y of [x]) return y; },
  tried: async (x) => { try { return x; } catch { return 1; } },
  made: async (x) => Promise.resolve(x),
  waits: async (x) => await x,
};
const right = { plain: 1, awaited: 1, finally: 1, nested: 2, arrow: 1, tried: 1, made: 1, waits: 1 };

(async () => {
  for (const name in returns) {
    const f = returns[name];
    for (let i = 0; i < 3000; i++) {
      for (const kind in kinds) {
        const p = Promise.resolve(kinds[kind]());
        asked = 0;
        const v = await f(p);
        assert.strictEqual(typeof v, 'object');
        assert.strictEqual(asked, right[name], `${name}, ${kind}, round ${i}: asked ${asked} times`);
      }
      // a thenable only after its promise was fulfilled
      const late = {}, p = Promise.resolve(late);
      late.then = (f) => { delete late.then; f(i); };
      assert.strictEqual(await f(p), i, `${name}, late, round ${i}`);
      // and what is nothing special
      const plain = { i };
      assert.strictEqual(await f(Promise.resolve(plain)), plain);
    }
  }
})();
