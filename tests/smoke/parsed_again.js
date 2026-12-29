// Arrow functions that are called for the first time after the syntax tree around them was let go (src/defer.blood), and are parsed again alone:
// new.target, super, arguments, this and eval belong to functions around them. Each is a program of its own, large enough that its tree is let go;
// what is in it decides which functions are compiled at once.
const assert = require('node:assert'), vm = require('node:vm');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const programs = [
  ['(function outer() { const a = () => { const b = () => { const c = () => { const d = () => typeof new.target; return d(); }; return c(); }; return b(); }; return a; })()', 'undefined'],
  ['(function outer() { return () => () => [() => () => typeof new.target][0]()(); })()()', 'undefined'],
  ['(function outer(x) { return () => (() => () => arguments[0] + x)()(); })(7)', 14],
  ['(function outer(x) { return () => (() => () => eval("(() => new.target === undefined && this.k + arguments[0])()"))()(); }).call({ k: "k" }, 7)', 'k7'],
  ['(function outer() { class K { m() { return 5; } } class L extends K { m() { const x = () => () => super.m() + 1; return x()(); } } return () => new L().m(); })()', 6],
  ['(function outer() { class K { m() { return 5; } } class L extends K { f = () => (() => super.m())(); static c = 1; } return () => new L().f(); })()', 5],
  ['(function outer() { class K { v() { return 11; } } class M extends K { constructor() { const a = () => (() => new.target.name + super.v())(); super(); this.r = a; } } return () => new M().r(); })()', 'M11'],
  ['(function outer() { const o = { __proto__: { p() { return "p"; } }, p() { return (() => () => super.p() + "q")()(); } }; return () => o.p(); })()', 'pq'],
];
for (const filler of [(i) => `function f${i}(a, b) { return (() => a + b + ${i})(); }`, (i) => `var a${i} = ${i};`]) {
  const fill = Array.from({ length: 3000 }, (_, i) => filler(i)).join('\n');
  const made = programs.map(([code]) => vm.runInThisContext(`${fill}\n${code}`));
  for (let i = 0; i < 6; i++) gc();
  made.forEach((f, i) => assert.strictEqual(f(), programs[i][1], programs[i][0]));
}
assert.strictEqual(f77(1, 2), 80);
