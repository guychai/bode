'use strict';
// Contexts whose callbacks of forEach, map and others ran often go away, with all of their code. Functions that are compiled afterwards get the places of that: each its own.
const assert = require('node:assert');
const vm = require('node:vm');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

const often = `(() => { let s = 0; const list = [1, 2, 3, 4, 5];
  const each = [(x) => { s += x; }, (x) => { s += x * 2; }, (x) => { s -= x; }];
  for (let i = 0; i < 3000; i++) { list.forEach(each[i % 3]); s += list.map((x) => x + 1).length + list.filter((x) => x > 2).length + (list.some((x) => x > 9) ? 1 : 0); }
  return s; })()`;
const make = (k) => [
  new Function('a', `let s = ${k}; for (let i = 0; i < a; i++) { s = s + i * ${k % 7 + 1}; if (s > 1e6) s -= 1e6; } return s;`),
  new Function('a', `const o = { x: ${k}, y: a }; const f = (b) => o.x + o.y * b; return f(2) + f(3);`),
  new Function('a', `function* g(n) { for (let i = 0; i < n; i++) yield i + ${k}; } let t = ''; for (const v of g(a)) t += v + ','; return t;`),
];
const expected = (k, a) => {
  let s = k, t = '';
  for (let i = 0; i < a; i++) { s = s + i * (k % 7 + 1); if (s > 1e6) s -= 1e6; t += i + k + ','; }
  return [s, 2 * k + a * 5, t];
};
const kept = [], sum = vm.runInThisContext(often);
(async () => {
  for (let round = 0; round < 12; round++) {
    for (let i = 0; i < 3; i++) assert.strictEqual(vm.runInContext(often, vm.createContext({})), sum);
    await new Promise((r) => setTimeout(r, 0));
    gc();
    for (let k = 0; k < 60; k++) kept.push([make(round * 100 + k), round * 100 + k]);
    for (const [functions, k] of kept) assert.deepStrictEqual(functions.map((f) => f(5)), expected(k, 5), `${round} ${k}`);
  }
  // what all contexts share lives on when the first that asked for it is gone
  const { runInContext, createContext } = vm, tag = () => runInContext('WebAssembly.JSTag', createContext({}));
  tag();
  for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 0)); gc(); kept.push(Array.from({ length: 3000 }, () => ({}))); }
  assert.strictEqual(Object.prototype.toString.call(tag()), '[object WebAssembly.Tag]');
  assert.notStrictEqual(new WebAssembly.Tag({ parameters: [] }), WebAssembly.JSTag);
  console.log('done');
})();
