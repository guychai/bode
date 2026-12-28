// Strings that are joined and not yet put together: comparing them and looking at their ends tells the same as for flat ones, and takes no memory where the
// first units decide. And all ways to take a string, a map or a set apart at once give what going through it step by step gives.
//   bode tests/smoke/strings.js
'use strict';
const bad = {};
const check = (name, ok) => { if (!ok) bad[name] = (bad[name] ?? 0) + 1; };
const rope = (...parts) => parts.reduce((a, b) => a + b);
const flat = (s) => [s].join('') && Buffer.from(s, 'utf16le').toString('utf16le');

// ---- order, equality, starts and ends
const long = (c, n = 600) => c.repeat(n), A = long('a'), B = long('b');
const texts = [() => 'a', () => 'b', () => '', () => A, () => rope(A, B), () => rope(A, A), () => rope(A, A, 'b'), () => rope('b', A, B), () => rope(A, B, A), () => rope(rope(A, 'x'), rope(B, A)),
  () => rope(A, rope(B, A)), () => rope(A, B, A).slice(0, 1200), () => rope(A, B, A).slice(5), () => rope('é', A, B), () => rope('\ud83d', '\ude00' + A, B), () => { let s = A; for (let i = 0; i < 60; i++) s += B; return s; },
  () => { let s = A; for (let i = 0; i < 60; i++) s = B + s; return s; }, () => { let s = rope(A, B); for (let i = 0; i < 6; i++) s += s; return s; }];
const ways = { lt: (a, b) => a < b, gt: (a, b) => a > b, le: (a, b) => a <= b, ge: (a, b) => a >= b, eq: (a, b) => a === b, ne: (a, b) => a != b, starts: (a, b) => a.startsWith(b), ends: (a, b) => a.endsWith(b),
  startsAt: (a, b) => a.startsWith(b, 1), endsAt: (a, b) => a.endsWith(b, 599), first: (a, b) => a[0] === b[0], last: (a, b) => a.at(-1) === b.at(-1), charAt: (a, b) => a.charAt(0) + b.charAt(b.length - 1),
  code: (a, b) => a.charCodeAt(0) - b.charCodeAt(b.length - 1), point: (a, b) => a.codePointAt(0) === b.codePointAt(0), slice: (a, b) => a.slice(0, 5) + b.slice(-5), part: (a, b) => a.slice(0, 550).length + b.slice(-550), cut: (a, b) => a.slice(1) === b.slice(1),
  sub: (a, b) => a.substring(3, 0) + b.substring(b.length - 2), same: (a, b) => Object.is(a, b), includes: (a, b) => [a].includes(b), sort: (a, b) => [a, b].sort()[0] === a };
for (let round = 0; round < 30; round++) for (const [name, f] of Object.entries(ways)) for (const x of texts) for (const y of texts) {
  if (round > 0 && (texts.indexOf(x) + texts.indexOf(y) + round) % 9) continue;
  check(name, Object.is(f(x(), y()), f(flat(x()) || '', flat(y()) || '')));
}

// ---- taken apart at once
const steps = (x) => { const r = [], it = x[Symbol.iterator](); for (let s; !(s = it.next()).done;) r.push(s.value); return r; };
const same = (a, b) => a.length === b.length && a.every((v, i) => Array.isArray(v) ? same(v, b[i]) : Object.is(v, b[i]));
const sources = { ascii: () => 'plain', wide: () => 'aé漢😀x\ud83d', lead: () => '\ud83d\ud83d\ude00', rope: () => rope(A, '😀', B), empty: () => '', array: () => [1, , 'x', undefined], set: () => { const s = new Set([1, 2, -0, NaN]); s.delete(1); return s; },
  map: () => { const m = new Map([[1, 'a'], [2, 'b'], [3, 'c']]); m.delete(2); return m; }, keys: () => sources.map().keys(), values: () => { const it = sources.map().values(); it.next(); return it; }, entries: () => sources.map().entries(), setValues: () => sources.set().values(),
  setEntries: () => sources.set().entries(), typed: () => new Float32Array([1.5, 2]), big: () => new BigInt64Array(2), done: () => { const it = new Set([1]).values(); it.next(); it.next(); return it; } };
const apart = { spread: (x) => [...x], after: (x) => [0, ...x].slice(1), from: (x) => Array.from(x), mapped: (x) => Array.from(x, (v) => v), args: (x) => ((...a) => a)(...x), set: (x) => [...new Set(x)] };
for (const [name, x] of Object.entries(sources)) for (const [way, f] of Object.entries(apart)) for (let i = 0; i < 40; i++) {
  const want = way === 'set' ? steps(new Set(steps(x()))) : steps(x());
  check(`${way} of ${name}`, same(f(x()), want));
}
{ const it = new Map([[1, 2]]).keys(); check('used up', [...it].length === 1 && it.next().done && [...it].length === 0); }
{ const m = new Map([[1, 2], [3, 4]]), it = m.values(); void [...it]; m.set(5, 6); check('stays used up', it.next().done); }
check('split', same('aé漢'.split(''), ['a', 'é', '漢']) && same('😀'.split(''), ['\ud83d', '\ude00']));
check('new Map', same([...new Map([[1, 2], [-0, 3], [1, 4]])], [[1, 4], [0, 3]]) && same([...new Map(new Map([[1, 2]]))], [[1, 2]]));
try { new Map([[1, 2], 3]); check('new Map of 3', false); } catch (e) { check('new Map of 3', e instanceof TypeError); }
// a program's own way to go through it is taken
{ const it = new Set([1, 2]).values(); it[Symbol.iterator] = function* () { yield 'own'; }; check('own iterator', [...it][0] === 'own'); }
{ const up = Object.getPrototypeOf(Object.getPrototypeOf(new Set().values())), was = up[Symbol.iterator]; Object.defineProperty(up, Symbol.iterator, { value: function* () { yield 'up'; }, configurable: true, writable: true });
  check('iterator above', [...new Set([1]).values()][0] === 'up'); Object.defineProperty(up, Symbol.iterator, { value: was }); }
{ const add = Set.prototype.add; let n = 0; Set.prototype.add = function (v) { n++; return add.call(this, v); }; new Set('abc'); Set.prototype.add = add; check('own add', n === 3); }
{ const up = Object.getPrototypeOf(''[Symbol.iterator]()), next = up.next; up.next = function () { return { done: true }; }; check('own next', [...'abc'].length === 0 && Array.from('abc').length === 0); up.next = next; }
{ const was = String.prototype[Symbol.iterator]; String.prototype[Symbol.iterator] = function* () { yield 1; }; check('own string iterator', [...'abc'][0] === 1 && new Set('abc').has(1)); String.prototype[Symbol.iterator] = was; }

// ---- memory: each of these would have to put 128 million units together
let huge = long('abcdefgh', 128); while (huge.length < 2 ** 27) huge += huge;
const before = process.resourceUsage().maxRSS;
check('huge', huge > 'aa' && !(huge < 'aa') && huge <= 'b' && huge !== 'x' + huge.slice(0, 0) && huge.startsWith('abc') && !huge.endsWith('abc') && (() => { for (let i = 0; i < 3000; i++) if (!(huge < 'string') || huge > huge || !(huge >= huge)) return false; return true; })());
// (what is joined and added to in turns lies deeper)
let deep = long('string', 100); while (deep.length < 2 ** 27) { deep += deep; deep += typeof deep; deep = deep + 'x'; check('deep', deep > 'str' && deep >= typeof deep && deep !== deep + deep); }
if (process.versions.bode) check('memory', process.resourceUsage().maxRSS - before < 100000);
console.log(Object.keys(bad).length ? bad : 'fine');
process.exitCode = Object.keys(bad).length ? 1 : 0;

// an array of one text gives that text, not a copy: here it would be 700 MB
{
  const add = (a, b) => (a > b ? a - b : a + b);
  let a = 'abc', failed = '';
  const before = process.memoryUsage().rss;
  try { for (let i = 0; i < 40; i++) a = add(a, [a]); } catch (e) { failed = e.message; }
  require('node:assert').strictEqual(failed, 'Invalid string length');
  require('node:assert').strictEqual(a.length, 402653184);
  require('node:assert').ok(process.memoryUsage().rss - before < 200e6);
}
