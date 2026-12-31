// `for…in`, Object.keys, values and entries where the names are numbers: arrays with holes, objects with indexes among their names, and what changes on the way.
'use strict';
const assert = require('node:assert');
const loop = () => new Function('o', 'f', 'const r = []; for (const k in o) { r.push(k); if (f) f(k, r); } return r;');
const sum = () => new Function('o', 'let s = 0; for (const k in o) s += o[k]; return s;');
const list = () => new Function('o', 'return [Object.keys(o), Object.values(o), Object.entries(o)]');
const same = (a, b, why) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) assert.fail(`${why}: ${x}, not ${y}`); };

const objects = {
  list: [() => [7, 8, 9], ['0', '1', '2']],
  empty: [() => [], []],
  holes: [() => [1, , 3, , ,], ['0', '2']],
  'only holes': [() => new Array(5), []],
  long: [() => Array.from({ length: 1200 }, (_, i) => i), Array.from({ length: 1200 }, (_, i) => String(i))],
  'with a name': [() => Object.assign([1, 2], { x: 3 }), ['0', '1', 'x']],
  'with a hidden name': [() => Object.defineProperty([1, 2], 'x', { value: 3 }), ['0', '1']],
  'with a hidden element': [() => Object.defineProperty([1, 2, 4], 1, { enumerable: false }), ['0', '2']],
  frozen: [() => Object.freeze([1, 2]), ['0', '1']],
  indexes: [() => ({ 7: 7, 1: 1, 30: 3 }), ['1', '7', '30']],
  mixed: [() => ({ b: 1, 9: 2, a: 3, 0: 4, 10: 5, '01': 6, '-1': 7 }), ['0', '9', '10', 'b', 'a', '01', '-1']],
  'largest': [() => ({ 4294967295: 1, 4294967294: 2, 4294967296: 3 }), ['4294967294', '4294967295', '4294967296']],
  'hidden index': [() => Object.defineProperty({ 1: 1, x: 2 }, 5, { value: 5, configurable: true }), ['1', 'x']],
  getter: [() => ({ x: 1, get 3() { return 33; } }), ['3', 'x']],
  dictionary: [() => { const o = {}; for (let i = 40; i > 0; i--) o[i * 3] = i; o.z = 1; delete o[30]; return o; }, [...Array.from({ length: 40 }, (_, i) => String((i + 1) * 3)).filter((n) => n !== '30'), 'z']],
  bytes: [() => new Uint8Array([5, 6]), ['0', '1']],
  text: [() => Object('ab'), ['0', '1']],
  subclass: [() => (class Rows extends Array {}).from([4, 5]), ['0', '1']],
  arguments: [() => (function () { return arguments; })(6, 7), ['0', '1']],
};
for (let round = 0; round < 3; round++) {
  const l = loop(), s = sum(), k = list();
  for (const [name, [make, want]] of Object.entries(objects)) {
    const o = make(), own = loop(), few = list(), values = want.map((n) => o[n]);
    for (let i = 0; i < (want.length > 100 ? 20 : 400); i++) {
      if (i % 50 === 0) { same(l(o), want, `for…in over ${name}`); same(own(o), want, `for…in over ${name} alone`); same(k(o), [want, values, want.map((n) => [n, o[n]])], `lists of ${name}`); same(few(o), [want, values, want.map((n) => [n, o[n]])], `lists of ${name} alone`); }
      else { l(o); own(o); k(o); few(o); }
      if (name !== 'text' && s(o) !== values.reduce((a, b) => a + b, 0)) assert.fail(`sum of ${name}`);
    }
  }
}
// names are texts, and good as keys of another object and of the same
{
  const l = loop(), o = { 5: 1, 6: 2, x: 3 }, to = {};
  for (let i = 0; i < 2000; i++) for (const k of l(o)) { if (typeof k !== 'string') assert.fail(typeof k); to[k] = (to[k] ?? 0) + o[k]; }
  same(to, { 5: 2000, 6: 4000, x: 6000 }, 'as keys');
}
// what goes away during the loop is not shown, what comes is not either
for (const warm of [0, 500]) {
  const l = loop();
  for (let i = 0; i < warm; i++) { l([1, 2, 3, 4]); l({ 1: 1, 2: 2, 3: 3, x: 4 }); }
  for (let i = 0; i < 20; i++) {
    let a = [1, 2, 3, 4]; same(l(a, (k) => { if (k === '1') a.length = 3; }), ['0', '1', '2'], 'shortened');
    a = [1, 2, 3, 4]; same(l(a, (k) => { if (k === '1') delete a[2]; }), ['0', '1', '3'], 'an element deleted');
    a = [1, 2]; same(l(a, (k) => a.push(5)), ['0', '1'], 'grown'); assert.strictEqual(a.length, 4);
    a = [1, 2, 3]; same(l(a, (k) => { a[2] = undefined; }), ['0', '1', '2'], 'undefined is there');
    a = [1, 2, 3]; same(l(a, (k) => { if (k === '0') a.shift(); }), ['0', '1'], 'moved');
    let o = { 1: 1, 2: 2, 3: 3, x: 4 }; same(l(o, (k) => { if (k === '1') delete o[3]; }), ['1', '2', 'x'], 'an index deleted');
    o = { 1: 1, 2: 2, 3: 3, x: 4 }; same(l(o, (k) => { if (k === '2') { delete o[3]; o[3] = 5; o[9] = 1; delete o.x; } }), ['1', '2', '3'], 'an index deleted and back');
    o = { 1: 1, 2: 2 }; same(l(o, (k) => { o.y = 1; o[k] = 0; }), ['1', '2'], 'a name added');
  }
}
// elements and names above: hidden behind own ones, and there only for as long as they are
{
  const l = loop();
  for (let i = 0; i < 600; i++) { l([1, 2]); l({ 1: 1 }); }
  Array.prototype[1] = 'up'; Array.prototype[3] = 'up';
  try { same(l([1, 2]), ['0', '1', '3'], 'elements above'); same(l([1, , 2]), ['0', '2', '1', '3'], 'an element above fills a hole'); } finally { delete Array.prototype[3]; delete Array.prototype[1]; Array.prototype.length = 0; }
  same(l([1, 2]), ['0', '1'], 'they are gone');
  Array.prototype.extra = 1;
  try { same(l([1, 2]), ['0', '1', 'extra'], 'a name above'); same(l({ 1: 1 }), ['1'], 'not for objects'); } finally { delete Array.prototype.extra; }
  Object.prototype[4] = 1;
  try { same(l([1, 2]), ['0', '1', '4'], 'an index above all'); same(l({ 1: 1 }), ['1', '4'], 'an index above all'); same(l({ 4: 1, 2: 1 }), ['2', '4'], 'once'); } finally { delete Object.prototype[4]; }
  same(l([1, 2]), ['0', '1'], 'as before'); same(l({ 1: 1 }), ['1'], 'as before');
  const heir = Object.create({ 2: 'up', a: 'up' }, { 1: { value: 1, enumerable: true }, 2: { value: 2, enumerable: false } });
  for (let i = 0; i < 300; i++) same(l(heir), ['1', 'a'], 'a hidden own one hides that above');
}
// collections in the midst: the texts of numbers are held by whoever has them
{
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc'), l = loop(), k = list(), o = { 123: 1, 456: 2, 789: 3, x: 4 }, a = Array.from({ length: 30 }, (_, i) => i), kept = [];
  for (let i = 0; i < 300; i++) { l(o); l(a); }
  for (let i = 0; i < 12; i++) {
    kept.push(l(o, () => { gc(); String(i * 1000 + 17); }), k(o)[0]); gc();
    let n = 0; for (const x in a) { if (n % 10 === 0) gc(); if (x !== String(n)) assert.fail(`${x}, not ${n}`); n++; } assert.strictEqual(n, 30);
  }
  for (const r of kept) same(r, ['123', '456', '789', 'x'], 'kept');
}
console.log('keys_of_lists: ok');
