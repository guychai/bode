// Constructors that copy field after field from what they get: with another kind of argument the code goes on in one new piece, not in one more for each field.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const names = Array.from({ length: 12 }, (_, i) => `f${i}`);
const make = () => new Function(`return function Copied(from) { this.z = 0; ${names.map((n) => `this.${n} = from.${n};`).join(' ')} }`)();
const literal = (...keys) => new Function('i', `return { ${keys.map((k) => `${k}: i`).join()} }`);
const kinds = [literal('f0', 'f1', 'f2'), literal(...names), literal('q', ...names), literal(...names.toReversed())];
const run = () => {
  const Copied = make();
  let last = new Copied({ f3: 1 });
  for (const kind of [...kinds, () => last, ...kinds]) for (let i = 0; i < 400; i++) {
    const from = kind(i);
    last = new Copied(from);
    assert.deepStrictEqual(Object.entries(last), [['z', 0], ...names.map((n) => [n, from[n]])]);
  }
};
run();
if (process.argv[2] !== 'child') {
  const { stderr } = spawnSync(process.execPath, [__filename, 'child'], { env: { ...process.env, BODE_JIT: 'log' }, encoding: 'utf8' });
  const left = stderr.split('\n').filter((l) => /^ +\d+ shape SetProp in Copied/.test(l));
  assert.ok(left.length < 4, left.join('\n'));
}
console.log('ok');
