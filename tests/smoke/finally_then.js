'use strict';
// What `finally` was given is called when a program has replaced Promise.prototype.then meanwhile: that is called for the promise of what the function
// gave, and for the promise that this makes, as in Node.
const assert = require('node:assert');
const { then } = Promise.prototype;
const functions = { value: () => 1, native: Array.isArray, promise: () => Promise.resolve(2), thenable: () => ({ then(f) { f(3); } }), object: () => ({}) };
(async () => {
  for (let round = 0; round < 40; round++) {
    for (const how of ['fulfilled', 'rejected']) for (const name in functions) {
      const seen = [], p = (how === 'fulfilled' ? Promise.resolve(5) : Promise.reject(6)).finally(functions[name]);
      p.then((v) => seen.push('fulfilled ' + v), (v) => seen.push('rejected ' + v));
      Promise.prototype.then = function(a, b) { seen.push(`then ${typeof a} ${typeof b}`); return then.call(this, a, b); };
      await new Promise((r) => setImmediate(r));
      Promise.prototype.then = then;
      assert.deepStrictEqual(seen, ['then function undefined', 'then function function', how === 'fulfilled' ? 'fulfilled 5' : 'rejected 6'], `${how} ${name} ${round}`);
    }
  }
  console.log('done');
})();
