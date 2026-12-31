// What is read of a text for one declaration does not depend on how much text follows: with a long comment at the end, many declarations cost what they cost without it, and the comment once.
const vm = require('node:vm');
const cost = (s) => { let least = Infinity; for (let i = 0; i < 3; i++) { const t = process.cpuUsage(); new vm.Script(s + `\n// ${i}`); const u = process.cpuUsage(t); least = Math.min(least, (u.user + u.system) / 1000); } return least; };
const tail = `/*${' some text'.repeat(4e5)}*/`, kinds = {
  function: (i) => `function f${i}(a, b) { let c = a; return c + b; }`, expression: (i) => `x = function f${i}(a, [b], { c = 1 }) { var d; return a; };`, generator: (i) => `async function* g${i}(a = 1) { yield a; }`,
  class: (i) => `class C${i} extends Object { #p = 1; static { let q; { let r; } } get a() { return this.#p; } set a(v) {} [x]() {} }`, arrow: (i) => `x = (a, { b }) => { let c; return a; };`, block: (i) => `{ let a, b; const [c] = []; { var v${i}; } function f() {} }`,
  loop: (i) => `for (let i = 0, j; i < 1; i++) { let k; } for (const { a } of []) { let b; }`, catch: (i) => `try { x; } catch ({ a, b }) { let c; var d; } try {} catch (e) { var e; }`, switch: (i) => `switch (x) { case 1: let a; case 2: function f() {} }`,
  pattern: (i) => `({ a: x, b: y = 1, ...z } = x); [x, y = 2] = [];`, object: (i) => `x = { __proto__: null, a: 1, 'b': 2, [x]: 3, m(a) {}, get g() { return 1; } };`, label: (i) => `l${i}: for (;;) { break l${i}; }`,
};
let bad = 0;
const empty = cost(tail);
for (const mode of ['', '"use strict";']) for (const [name, make] of Object.entries(kinds)) {
  if (mode && name === 'catch') continue;
  const text = `${mode} var x, y, z;\n${Array.from({ length: 1500 }, (_, i) => make(i)).join('\n')}\n`;
  const short = cost(text), long = cost(text + tail);
  if (long > 4 * (short + empty) + 60) { bad++; console.log(`${mode} ${name}: ${long.toFixed()} ms with a comment behind it, ${short.toFixed()} without, ${empty.toFixed()} for the comment`); }
}
// functions that are called at once, each with a name of its own: four times as many of them take four times as long, not sixteen times
const fresh = { inside: (i) => `(() => { x = () => { q${i}; }; })();`, declared: (i) => `(() => { let q${i}; })();`, called: (i) => `(function (a) { x = function q${i}() { return a; }; })();`, property: (i) => `(() => { x.q${i} = () => {}; })();`, private: (i) => `(() => { class C { #q${i}; } })();` };
for (const [name, make] of Object.entries(fresh)) {
  const [few, many] = [4000, 16000].map((n) => cost(`var x;\n${Array.from({ length: n }, (_, i) => make(i)).join('\n')}`));
  if (many > 8 * few + 60) { bad++; console.log(`names ${name}: ${many.toFixed()} ms for 16000 functions, ${few.toFixed()} for 4000`); }
}
// a file of some MB with all of that takes about twice the time of its half to load and to run. (Not where a collection is forced every so many allocations: each costs what the heap has,
// so that twice the program takes four times as long, whatever the parser does.)
const forced = /^(always|dead|\d)/.test(process.env.BODE_GC ?? '');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-cost-'));
const load = (n) => {
  let least = Infinity;
  for (let k = 0; k < 3; k++) {
    const file = path.join(dir, `${n}-${k}.js`), all = Object.entries(kinds).filter(([name]) => name !== 'catch').map(([, make]) => make);
    fs.writeFileSync(file, `"use strict"; var x = null, y, z;\n${Array.from({ length: n }, (_, i) => `(() => { if (x) { ${all[i % all.length](i)} } })();`).join('\n')}\nmodule.exports = ${n};`);
    const t = process.cpuUsage(); require(file); const u = process.cpuUsage(t); least = Math.min(least, (u.user + u.system) / 1000);
  }
  return least;
};
try { const half = forced ? 0 : load(12000), whole = forced ? 0 : load(24000); if (whole > 3 * half + 20) { bad++; console.log(`a file takes ${whole.toFixed()} ms, its half ${half.toFixed()}`); } } finally { fs.rmSync(dir, { recursive: true }); }
if (bad === 0) console.log('ok');
process.exitCode = bad > 0 ? 1 : 0;
