'use strict';
// Async functions and generators that machine code suspended go on after a collection has freed functions which that code has in it.
// All machine code is given up then, and nobody may still go to an address in it.
//
//   BODE_GC=always,500 ./bode tests/smoke/resume_dropped.js
const assert = require('assert');

/** Functions with a life of their own: machine code calls them directly, and nothing holds them afterwards. */
const make = (i) => new Function('x', `return x + ${i} - ${i};`);

async function wait(rounds, box) {
  let sum = 0;
  for (let i = 0; i < rounds; i++) {
    sum += box.f(1);
    const kept = { i, text: `${i}` };
    await null;
    sum += kept.i - Number(kept.text);
  }
  return sum;
}
function* give(rounds, box) {
  for (let i = 0; i < rounds; i++) yield box.f(i);
}

(async () => {
  for (let turn = 0; turn < 40; turn++) {
    const box = { f: make(turn) };
    const all = Array.from({ length: 4 }, () => wait(120, box));
    // its functions go while the others are in the middle
    for (let k = 0; k < 3; k++) {
      const other = { f: make(turn * 100 + k) };
      let n = 0;
      for (let i = 0; i < 3000; i++) n += other.f(1);
      assert.strictEqual(n, 3000);
      await null;
    }
    assert.deepStrictEqual(await Promise.all(all), [120, 120, 120, 120]);
    const it = give(200, box);
    let n = 0;
    for (let i = 0; i < 100; i++) { n += it.next().value; if (i % 10 === 0) make(i)(1); }
    for (const v of it) n += v;
    assert.strictEqual(n, 19900);
  }
  console.log('ok');
})();
