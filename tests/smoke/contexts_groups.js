'use strict';
// Contexts that stay beside others that live for a moment: their code is outdated apart from each other (src/epochs.blood). Hot functions of one are called from others while its
// built-ins change, then it dies, and the next one gets its number. Whoever still believes something about the one before says so here.
const vm = require('node:vm');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

const source = `({
  Object, Array, String, Math, Map, global: globalThis,
  Kin: class Kin { constructor(k) { this.k = k; } up() { return this.k + 1; } get twice() { return this.k * 2; } },
  run: (text) => (0, eval)(text),
  // what it says of its own, and what others say of its objects
  own: (n) => { let t = 0; for (let i = 0; i < n; i++) { t += 'ab'.mark + (3).mark + Math.max(i, 1) + [1, 2, 3].sum() + shared + ({}).late; for (const x of [1, 2]) t += x; } return t; },
  sees: (o, n) => { let t = 0; for (let i = 0; i < n; i++) t += o.kin.up() + o.kin.twice + o.list.sum() + (o.kin.extra ?? 0) + o.plain.late; return t; },
  calls: (f, n, k) => { let t = 0; for (let i = 0; i < n; i++) t += f(k); return t; },
  heirs: (list, n) => { let t = 0; for (let i = 0; i < n; i++) { const o = list[i % list.length]; t += o.a * 3 + o.b * 5 + o.m() * 7 + (o.late2 ?? 0); } return t; },
  makes: (o, n) => { let t = 0; for (let i = 0; i < n; i++) { const x = new o.Kin(i); t += x.up() + x.twice; x.extra = 1; t += x.extra; } return t; },
})`;
/** What is set in a context, and with these numbers what its functions have to say. */
function dress(r, v) {
  r.v = { ...v };
  r.run(`String.prototype.mark = ${v.text}; Number.prototype.mark = ${v.number}; Object.defineProperty(Array.prototype, 'sum', { value() { return ${v.sum}; }, writable: true, configurable: true });
    globalThis.shared = ${v.shared}; Object.defineProperty(Object.prototype, 'late', { value: ${v.late}, writable: true, configurable: true });`);
}
function make(v) {
  const r = vm.runInContext(source, vm.createContext({}));
  dress(r, v);
  r.up = (k) => k + 1; r.twice = (k) => k * 2; r.extra = 0;
  r.o = { kin: new r.Kin(5), list: r.run('[1, 2]'), plain: r.run('({})') };
  return r;
}
const changes = [
  (r, n) => { r.run(`String.prototype.mark = ${n}`); r.v.text = n; },
  (r, n) => { r.run(`Number.prototype.mark = ${n}`); r.v.number = n; },
  (r, n) => { r.run(`Array.prototype.sum = () => ${n}`); r.v.sum = n; },
  (r, n) => { r.run(`globalThis.shared = ${n}`); r.v.shared = n; },
  (r, n) => { r.run(`Object.prototype.late = ${n}`); r.v.late = n; },
  (r, n) => { r.Kin.prototype.up = () => n; r.up = () => n; },
  (r, n) => { Object.defineProperty(r.Kin.prototype, 'twice', { get: () => n, configurable: true }); r.twice = () => n; },
  (r, n) => { Object.defineProperty(r.Kin.prototype, 'extra', { value: n, writable: true, configurable: true }); r.extra = n; },
  (r, n) => { r.Array.prototype[Symbol.iterator] = function* () { yield n; }; r.looped = n; },
  (r, n) => { r.Math.max = () => n; r.most = n; },
];
const own = (r, n) => { let t = 0; for (let i = 0; i < n; i++) t += r.v.text + r.v.number + (r.most ?? Math.max(i, 1)) + r.v.sum + r.v.shared + r.v.late + (r.looped ?? 3); return t; };
const sees = (r, n) => n * (r.up(5) + r.twice(5) + r.v.sum + r.extra + r.v.late);
const makes = (r, n) => { let t = 0; for (let i = 0; i < n; i++) t += r.up(i) + r.twice(i) + 1; return t; };

/** Objects whose prototypes have the same names at other places each time, and die with the context: others take the places of these. */
const LAYOUTS = [
  (v) => `{ a: ${v}, b: ${v + 1}, m() { return ${v + 2}; } }`, (v) => `{ b: ${v + 1}, a: ${v}, m() { return ${v + 2}; } }`, (v) => `{ x: -7, y: -8, b: ${v + 1}, a: ${v}, m() { return ${v + 2}; } }`,
  (v) => `{ x: -9, m() { return ${v + 2}; }, get a() { return ${v}; }, get b() { return ${v + 1}; } }`, (v) => `{ m() { return ${v + 2}; }, late2: ${v}, a: ${v}, b: ${v + 1} }`,
];
const heirs = (r, n) => Array.from({ length: 6 }, (_, i) => r.run(`({ __proto__: ${LAYOUTS[(n + i) % 5](n + i)} })`));
const told = (v, n) => { let t = 0; for (let i = 0; i < n; i++) { const w = v + i % 6; t += w * 3 + (w + 1) * 5 + (w + 2) * 7 + (w % 5 === 4 ? w : 0); } return t; };

let wrong = 0, looked = 0;
function expect(got, want, what) { looked++; if (got !== want && wrong++ < 10) console.log(`${what}: ${got}, not ${want}`); }
function look(r, by, n, what) {
  expect(r.own(n), own(r, n), `${what}, itself`);
  expect(by.sees(r.o, n), sees(r, n), `${what}, its objects seen from another`);
  expect(by.calls(r.own, 9, 7), 9 * own(r, 7), `${what}, called from another`);
  expect(by.makes(r, n), makes(r, n), `${what}, its class used by another`);
}
const main = (0, eval)(source);
const values = (n) => ({ text: n + 1, number: n + 2, sum: n + 3, shared: n + 4, late: n + 5 });
const stay = [];
for (let round = 0; round < 90; round++) {
  // three that stay, from different times
  if (round % 30 === 0) { stay.push(make(values(1000 * (round + 1)))); }
  const r = make(values(round * 10)), by = round % 4 === 3 ? main : stay[round % stay.length];
  for (let k = 0; k < 2; k++) look(r, by, 150, `round ${round}`);
  const how = changes[round % changes.length];
  how(r, 7000 + round);
  look(r, by, 60, `round ${round}, changed`);
  const list = heirs(r, round);
  for (const s of [by, main]) expect(s.heirs(list, 300), told(round, 300), `round ${round}, heirs`);
  // those that stay are not touched by that, and the change of one of them is seen by the others and by what lives for a moment
  for (const [i, s] of stay.entries()) look(s, i % 2 ? main : r, 40, `round ${round}, number ${i} that stays`);
  if (round % 7 === 6) { const s = stay[(round + 1) % stay.length]; changes[(round + 3) % 5](s, 9000 + round); for (const b of [r, main, ...stay]) look(s, b, 40, `round ${round}, one that stays changed`); }
  if (round % 3 === 2) gc();
}
console.log(looked, 'looked at, wrong:', wrong);
