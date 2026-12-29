// Arrays made of others: by spread, slice, concat, Array.from, splice, sort, split and so on, of all lengths and kinds, with what a program may change around them. Each line of
// copied_lists.txt has the sum of what Node 26 says for one of these ways. To see it: `node copied_lists.js WAY`, and to make the file anew: `node copied_lists.js --sums`.
'use strict';
const lines = new Map(), only = process.argv[2] === '--sums' ? undefined : process.argv[2];
const say = (name, f) => {
  let r;
  try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; }
  const way = name.split(' ')[0];
  if (!lines.has(way)) lines.set(way, []);
  lines.get(way).push(`${name} ${require('util').inspect(r, { depth: 4, maxArrayLength: 40, breakLength: Infinity })}`);
};
const L = (n) => Array.from({ length: n }, (_, i) => i);
const make = () => ({ e: [], a1: [1], a3: [1, 2, 3], a4: [1, 2, 3, 4], a8: L(8), a9: L(9), a12: L(12), a100: L(100), a128: L(128), a129: L(129), a300: L(300), mix: [1, 'x', { a: 1 }, null, undefined, NaN, -0, 1.5, true, 10n], hole: [1, , 3], holes: [1, 2, 3, 4, 5, , 7], end: (() => { const a = [1, 2, 3]; a.length = 5; return a; })(), big: L(2000) });
const ways = {
  spread: (a) => [...a], pre: (a) => [0, ...a], post: (a) => [...a, 'z'], two: (a) => [...a, ...a], mid: (a) => ['x', 'y', ...a, 'z', ...a, 'w'],
  slice: (a) => a.slice(), s1: (a) => a.slice(1), sm1: (a) => a.slice(-1), s2_5: (a) => a.slice(2, 5), s5_2: (a) => a.slice(5, 2),
  sm3m1: (a) => a.slice(-3, -1), s0big: (a) => a.slice(0, 1e6), sfar: (a) => a.slice(100, 200), sun: (a) => a.slice(undefined, 2),
  snan: (a) => a.slice(NaN), sfl: (a) => a.slice(1.7, 3.2), sneg: (a) => a.slice(-1e6, 3), sinf: (a) => a.slice(-Infinity, Infinity),
  cat: (a) => a.concat(), cat1: (a) => a.concat(7), catA: (a) => a.concat(a), catE: (a) => [].concat(a), cat2: (a) => a.concat('q', a),
  cat2b: (a) => a.concat(a, null), cat3: (a) => a.concat(a, 1, [2, 3], [[4]]), catO: (a) => a.concat({ length: 2 }), from: (a) => Array.from(a),
  fromf: (a) => Array.from(a, (x) => [x]), of: (a) => Array.of(...a), rest: (a) => { const [x, ...r] = a; return [x, r]; },
  rest3: (a) => { const [x, y, z, ...r] = a; return r; }, args: (a) => ((...r) => r)(...a), args2: (a) => ((x, ...r) => r)(5, ...a),
  rev: (a) => a.slice().reverse(), toRev: (a) => a.toReversed(), spl: (a) => { const b = [...a], r = b.splice(1, 2, 'n'); return [b, r]; },
  spl0: (a) => { const b = [...a], r = b.splice(1); return [b, r]; }, splin: (a) => { const b = [...a], r = b.splice(2, 0, 7, 8, 9); return [b, r]; },
  unsh: (a) => { const b = [...a]; return [b.unshift(9, 8), b]; }, toSpl: (a) => a.toSpliced(1, 1, 'p', 'q'), with: (a) => a.with(0, 'w'),
  withm: (a) => a.with(-1, 'w'), push: (a) => { const r = []; for (const x of a) r.push(x); return r; },
  grow: (a) => { const r = [...a]; for (let i = 0; i < 40; i++) r.push(i); return r; }, map: (a) => a.map((x) => x), filt: (a) => a.filter((x) => x),
  flat: (a) => [a, [a], 1].flat(), flat2: (a) => [a, [a], [[a]]].flat(Infinity), fmap: (a) => a.flatMap((x) => [x, x]), ctor: (a) => new Array(...a),
  sort: (a) => [...a].sort(), srt: (a) => a.toSorted((x, y) => (x > y ? -1 : 1)), join: (a) => a.map(String).join(),
  idx: (a) => [a.indexOf(3), a.includes(undefined), a.includes(NaN), a.lastIndexOf(3)], set: (a) => [...new Set(a)],
  sete: (a) => [...new Set(a).entries()],
  setv: (a) => { const s = new Set(a); s.delete(3); s.delete(undefined); const it = s.values(); it.next(); return [[...it], [...s], Array.from(s.keys())]; },
  mapd: (a) => { const m = new Map(a.map((x, i) => [i, x])); m.delete(1); return [[...m], Array.from(m), [0, ...m.values(), ...m.keys()]]; },
  setf: (a) => Array.from(new Set(a)), map2: (a) => [...new Map(a.map((x, i) => [i, x]))],
  mapv: (a) => [...new Map(a.map((x, i) => [i, x])).values()],
  mapk: (a) => { const it = new Map(a.map((x, i) => [i, x])).keys(); it.next(); return [[...it], [...it]]; }, ent: (a) => [...a.entries()],
  keys: (a) => Object.keys(a), vals: (a) => Object.values(a), ents: (a) => Object.entries(a), str: (a) => [...a.join('')],
  typ: (a) => [...Uint8Array.from(a.map(Number).filter(Number.isInteger))],
};
for (const [w, f] of Object.entries(ways)) {
  // the same code sees one kind for long, then the others
  const all = make();
  for (let i = 0; i < 300; i++) f(all.a9);
  for (const [n, a] of Object.entries(all)) { say(w + ' ' + n, () => f(a));
  for (let i = 0; i < 20; i++) { try { f(a); } catch {} } say(w + ' ' + n + ' again', () => f(a)); }
  // results are not shared with what they were made of
  const s = [1, 2, 3, 4, 5];
  let r; try { r = f(s); } catch {} if (Array.isArray(r)) { r[0] = 'changed'; r.push('more'); } say(w + ' source', () => s);
}
{
  class Sub extends Array { sum() { return this.length; } } const sub = Sub.from([1, 2, 3, 4, 5]);
  for (const w of ['slice', 's1', 'cat', 'cat1', 'catA', 'from', 'spread', 'rev', 'spl', 'map', 'filt', 'flat', 'toRev', 'with']) for (let i = 0; i < 2; i++) say('sub ' + w, () => { const r = ways[w](sub); return [r.constructor.name, r]; });
  const own = [1, 2, 3, 4]; own.x = 1;
  for (const w of Object.keys(ways)) say('prop ' + w, () => ways[w](own));
  const fz = Object.freeze([1, 2, 3, 4]);
  for (const w of Object.keys(ways)) say('frozen ' + w, () => ways[w](fz));
  for (const m of ['reverse', 'sort', 'pop', 'shift']) say('frozen ' + m, () => fz[m]());
  say('frozen splice', () => fz.splice(0, 1));
  say('frozen unshift', () => fz.unshift(1));
  say('frozen push', () => fz.push(1));
  const no = [1, 2]; no[Symbol.isConcatSpreadable] = false;
  say('not spreadable', () => [0, 9].concat(no));
  const yes = { length: 2, 0: 'a', [Symbol.isConcatSpreadable]: true };
  say('spreadable', () => [0, 9].concat(yes, 3));
  const log = [];
  const get = [1, 2, 3];
  Object.defineProperty(get, 1, { get() { log.push('get'); return 'g'; }, enumerable: true, configurable: true });
  for (const w of ['spread', 'slice', 'catA', 'from', 'rest', 'toRev', 'spl', 'flat']) say('getter ' + w, () => [ways[w](get), log.length]);
  const it = [1, 2, 3]; it[Symbol.iterator] = function* () { yield 'i'; };
  for (const w of ['spread', 'pre', 'from', 'args', 'rest', 'slice', 'catE', 'set']) say('own iterator ' + w, () => ways[w](it));
  // holes show the prototype
  Array.prototype[5] = 'proto';
  for (const w of Object.keys(ways)) say('proto ' + w, () => ways[w](make().holes));
  delete Array.prototype[5];
  Object.prototype[Symbol.isConcatSpreadable] = false;
  say('no concat', () => [1, 2, 3, 4].concat([5, 6]));
  delete Object.prototype[Symbol.isConcatSpreadable];
  say('concat', () => [1, 2, 3, 4].concat([5, 6]));
  const sp = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  Object.defineProperty(Array, Symbol.species, { value: Sub, configurable: true });
  for (const w of ['slice', 'catA', 'spl', 'map', 'flat', 'fmap']) say('species ' + w, () => { const r = ways[w]([1, 2, 3, 4]); return [r.constructor.name, r]; });
  Object.defineProperty(Array, Symbol.species, sp);
  const next = Object.getPrototypeOf([][Symbol.iterator]()), old = next.next;
  let calls = 0;
  next.next = function () { calls++; return old.call(this); };
  for (const w of ['spread', 'post', 'from', 'args', 'rest', 'rest3']) say('next ' + w, () => ways[w]([1, 2, 3, 4]));
  next.next = old;
  say('calls', () => calls);
}
// Object.assign, which notes what it did for two shapes
{
  const from = [{ a: 1, b: 2 }, { b: 3, c: 4, d: 5, e: 6 }, {}, null, 'ab', [7], { get a() { return 'got'; } }, { toString: 1 }, Object.create({ up: 1 }, { hid: { value: 1 }, seen: { value: 2, enumerable: true } }), { 1: 1, [Symbol.for('s')]: 2 }];
  const to = [() => ({}), () => ({ b: 0 }), () => ({ z: 1, y: 2, x: 3, w: 4 }), () => Object.freeze({ a: 0 }), () => ({ set a(v) { this.b = [v]; } }), () => Object.create(null), () => Object.create({ set c(v) { this.d = v; } }), () => [1], () => Object.preventExtensions({ a: 1 })];
  const all = (name) => { for (let i = 0; i < to.length; i++) for (const x of from) for (const y of from) for (let n = 0; n < 4; n++) say(`${name} ${i}`, () => { const o = to[i](), r = Object.assign(o, x, y); if (r !== o) throw new Error('another'); return r; }); };
  all('assign');
  Object.defineProperty(Object.prototype, 'c', { set(v) { this.caught = v; }, configurable: true });
  all('setter');
  delete Object.prototype.c;
  all('after');
}
// methods of arrays that were just made
{
  const made = [(x) => [], (x) => [x, 1], (x) => [...x], (x) => x.slice(1), (x) => x.map((v) => v), (x) => [].concat(x), (x) => 'b,a'.split(',')];
  const does = [(a) => a.push(5), (a) => a.pop(), (a) => a.shift(), (a) => a.join('-'), (a) => a.concat([1]), (a) => a.slice(-2), (a) => a.sort(), (a) => a.reverse(), (a) => a.none, (a) => a.length, (a) => a.indexOf(1), (a) => a.hasOwnProperty(0), (a) => { a.push(1, 2); a.push(3); return a; }];
  const run = made.map((m) => does.map((d) => new Function('x', `const a = (${m})(x); return (${d})(a);`)));
  const all = (name) => { for (const fs of run) for (const f of fs) for (let n = 0; n < 40; n++) { const r = f([3, 1, 2]); if (n % 13 === 0) say(name, () => r); } };
  all('fresh');
  Array.prototype.none = 'some';
  const old = Array.prototype.push;
  Array.prototype.push = function (...x) { return `push ${x}`; };
  all('changed');
  Array.prototype.push = old;
  delete Array.prototype.none;
  all('restored');
}
// a comparison that changes what it sorts
for (const change of [(a) => a.push(9), (a) => { a.length = 1; }, (a) => { a[0] = 'x'; }, (a) => { delete a[1]; }, (a) => { a.name = 1; }, (a) => Object.freeze(a)]) for (const n of [2, 3, 9, 20]) for (const how of ['sort', 'toSorted'])
  say('comparing', () => { const a = L(n).reverse(); let k = 0; let r; try { r = a[how]((x, y) => { if (k++ === 1) change(a); return x - y; }); } catch (e) { r = e.message; } return [a, r]; });
for (const list of [['b', 'a', 'c'], ['b', 1, 'a', undefined, null], [10, 9, 1], ['\u{1f600}', '\ufb01', 'z'], [, 'b', , 'a'], [undefined, 'a', undefined, 'B']]) say('sorting', () => [[...list].sort(), list.toSorted(), list.slice().sort()]);
for (const s of ['', 'a', 'ab', 'a,b', ',', ',,', 'a,,b,', 'h\u00e9\u4e00\u{1f600}!', 'x'.repeat(100), 'x,'.repeat(100), 'ab--cd--']) for (const by of ['', ',', '--', 'x', 'a,b', '\u4e00']) say('split', () => s.split(by));
for (const make of [() => new Set(L(5)), () => new Set([NaN, 0, -0, NaN]), () => new Set([1, , 1]), () => new Set(L(100)), () => new Map([[1, 2], [1, 3], [2, 4]]), () => new Map([[1]]), () => new Map([1]), () => new Map(new Map([['a', 1]])), () => new (class M extends Map {})([[1, 2]]), () => Reflect.construct(Map, [], Set), () => Map()]) say('making', make);

const sums = [...lines].map(([way, all]) => `${way} ${require('crypto').createHash('sha256').update(all.join('\n')).digest('hex').slice(0, 16)}`), file = require('path').join(__dirname, 'copied_lists.txt');
if (process.argv[2] === '--sums') require('fs').writeFileSync(file, sums.join('\n') + '\n');
else if (only) console.log(lines.get(only).join('\n'));
else {
  const want = require('fs').readFileSync(file, 'utf8').trim().split('\n'), off = want.filter((l, i) => l !== sums[i]);
  if (off.length > 0 || want.length !== sums.length) { console.log(`not like Node: ${off.map((l) => l.split(' ')[0]).join(', ')} (${sums.length} of ${want.length})`); process.exit(1); }
}
