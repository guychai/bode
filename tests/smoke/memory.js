// Code and names that nothing refers to any more are freed: memory does not grow with what was made in the past.
// (Node takes longer before it collects: --max-old-space-size=50 --max-semi-space-size=2)
'use strict';
const assert = require('node:assert');
const vm = require('node:vm');

const o = {};
const work = {
  'new Function': (i) => new Function('return ' + i)(),
  'eval': (i) => (0, eval)('(() => { class A { #x' + i + ' = 1; } return new A(); })()'),
  'vm.Script': (i) => new vm.Script('((x) => x + ' + i + ')', { importModuleDynamically() {} }).runInThisContext()(1),
  'property keys': (i) => { o['k' + i] = 1; delete o['k' + i]; },
  'JSON keys': (i) => JSON.parse('{"j' + i + '":{"n' + i + '":2}}'),
  'Symbol.for': (i) => Symbol.for('s' + i),
  'RegExp': (i) => new RegExp('a' + i + '|b').test('b'),
};

// What is still in use must survive all of this.
const kept = [];
for (let i = 0; i < 50; i++) {
  kept.push({
    f: new Function('a', `let s = 0; for (let i = 0; i < 9; i++) s += i; return { ['own${i}']: s + a, tag: ((t) => t)\`x${i}\${a}y\` }`),
    s: Symbol.for('kept' + i),
    g: new Function(`return function* () { yield 'one${i}'; yield 'two${i}'; }`)()(),
    r: new RegExp('^kept' + i + '$', 'u'),
    e: new Error('kept' + i),
  });
  assert.strictEqual(kept[i].g.next().value, 'one' + i);
}
const tags = kept.map((k) => k.f(1).tag);

function run(name, n) { for (let i = 0; i < n; i++) work[name](i); }
// (as much before the measurement as in it: until then memory still rises to the level where it stays)
for (const name in work) run(name, 40000);
const mb = () => process.memoryUsage.rss() / 1048576;
const before = mb();
for (const name in work) run(name, 40000);
const grown = mb() - before;
assert(grown < 40, `memory grew by ${grown.toFixed()} MB`);

// A few long ones are as much as many short ones.
const long = 'long'.repeat(12500);
for (const [name, make] of [['keys', (i) => o[long + i]], ['symbols', (i) => Symbol(long + i)]]) {
  const before = mb();
  for (let i = 0; i < 3000; i++) make(i);
  const grown = mb() - before;
  assert(grown < 120, `memory grew by ${grown.toFixed()} MB with long ${name}`);
}

kept.forEach((k, i) => {
  const { tag, ...rest } = k.f(1);
  assert.deepStrictEqual(rest, { ['own' + i]: 37 });
  assert.strictEqual(tag, tags[i]);
  assert.deepStrictEqual([...tag], ['x' + i, 'y']);
  assert.strictEqual(k.s, Symbol.for('kept' + i));
  assert.strictEqual(Symbol.keyFor(k.s), 'kept' + i);
  assert.strictEqual(k.g.next().value, 'two' + i);
  assert(k.r.test('kept' + i) && !k.r.test('kept'));
  assert(k.e.stack.includes('memory.js'));
});

// The target of a WeakRef stays while the code that made it runs.
for (let i = 0; i < 3000; i++) {
  const ref = new WeakRef({ i });
  let junk;
  for (let k = 0; k < 300; k++) junk = { k, junk: [] };
  assert.strictEqual(ref.deref()?.i, i);
}

// Nor does it grow in a loop that only goes round by way of jobs.
const thenable = { then(resolve) { resolve(1); } };
const rounds = {
  'await of a thenable': async (n) => { for (let i = 0; i < n; i++) await thenable; },
  'await of a job': async (n) => { for (let i = 0; i < n; i++) await new Promise((resolve) => queueMicrotask(resolve)); },
  'then': (n) => new Promise((resolve) => { const next = () => { if (n-- > 0) Promise.resolve(thenable).then(next); else resolve(); }; next(); }),
};
(async () => {
  for (const name in rounds) {
    const before = mb();
    await rounds[name](400000);
    const grown = mb() - before;
    assert(grown < 60, `memory grew by ${grown.toFixed()} MB with ${name}`);
  }
  console.log('ok');
})();
