// Symbols that only WebAssembly holds, in tables and globals, stay the same when gc() collects names and symbols too.
'use strict';
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const table = new WebAssembly.Table({ element: 'externref', initial: 100 });
const cells = [];
(function fill() {
  for (let i = 0; i < 100; i++) {
    table.set(i, Symbol(`table ${i}`));
    cells.push(new WebAssembly.Global({ value: 'externref', mutable: true }, Symbol(`global ${i}`)));
  }
})();
(function deep(n) { if (n) deep(n - 1); })(50);
gc(); gc();
const others = [];
for (let i = 0; i < 5000; i++) others.push(Symbol(`other ${i}`));
const known = new Set(others);
for (let i = 0; i < 100; i++) {
  const a = table.get(i), b = cells[i].value;
  if (String(a) !== `Symbol(table ${i})` || String(b) !== `Symbol(global ${i})`) throw new Error(`${String(a)}, ${String(b)}`);
  if (known.has(a) || known.has(b)) throw new Error('a symbol is there twice');
}
console.log('ok');
