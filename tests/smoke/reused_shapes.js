'use strict';
// Shapes that no object has any more are let go when there are very many, and their numbers are used again. What machine code knows of the shapes of
// promises, and of objects with and without a `then`, has to go with them. BODE_JIT=check ends a program in which an object has another shape than its
// properties say.
const assert = require('node:assert');
if (process.argv[2] !== 'child') {
  const { spawnSync } = require('node:child_process');
  for (const mode of ['check', undefined]) {
    const env = { ...process.env };
    if (mode) env.BODE_JIT = mode; else delete env.BODE_JIT;
    const r = spawnSync(process.execPath, ['--expose-gc', __filename, 'child'], { env, encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.signal, r.stderr], [0, null, ''], `${mode}`);
  }
  return;
}

const passes = async (x) => x;
const waits = async (x) => await x;
// each with a prototype of its own, so that no two share a shape
const many = (n, then) => {
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = Object.create({});
    o.a = i; o.b = i;
    if (then && i % 8 === 0) o.then = then;
    all.push(o);
  }
  return all;
};
// (nothing of the library is called on the way: that could change a prototype, after which machine code asks for the shapes anew)
(async () => {
  let sum = 0, called = 0, wrong = 0;
  const then = (f) => { called++; f(7); };
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 3000; i++) sum += (await waits({ plain: i })).plain;
    for (let k = 0; k < 10; k++) {
      const some = many(10000);
      for (let i = 1; i <= 100; i++) await waits(some[some.length - i]);
    }
    gc();
    const held = many(30000);
    const made = [];
    for (let i = 0; i < 2000; i++) made.push(passes(i), Promise.resolve(i).then((v) => v + 1));
    for (const p of made) if ('a' in p || p.b !== undefined) wrong++;
    await Promise.all(made);
    const odd = many(8000, then);
    for (let i = 0; i < odd.length; i += 4) if (await waits(odd[i]) !== (i % 8 === 0 ? 7 : odd[i])) wrong++;
    sum += held.length;
    gc();
  }
  assert.deepStrictEqual([sum, called, wrong], [3 * (4498500 + 30000), 3000, 0]);
})();
