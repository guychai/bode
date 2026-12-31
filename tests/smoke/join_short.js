'use strict';
// join of short lists, which machine code does if they hold texts and numbers: every kind of element, separators, what is long, and all that a program can change.
const lines = [];
const join = (l, s) => l.join(s), plain = (l) => l.join(), dot = (l) => l.join('.'), none = (l) => l.join(''), undef = (l) => l.join(undefined);
const big = 'x'.repeat(600), rope = ('ab'.repeat(70) + lines.length) + 'cd'.repeat(70), wide = '\u{1F600}\u4e00';
const lists = [
  [], [''], ['a'], ['', ''], ['a', ''], ['', 'a'], ['a', 'b'], ['one', 'two', 'three'], [1, 2, 3], [0, -0, -1, 10, 1e6, 123456789, -2147483648, 4294967296], [0.5, -1.25, 1 / 3, 1e21, 1e-7, NaN, Infinity, -Infinity, 2 ** 53],
  [undefined], [null], [undefined, null], ['a', undefined, 'b', null], [true, false], [1n, 2n], [[1, 2], [3, [4]]], [{}, { toString: () => 'own' }], [7], [1.5], [, 'a'], ['a', , 'b'], ['a', 'b', , ], [big, big], [big], [rope, 'q', rope], [wide, 'z', wide],
  Array.from({ length: 32 }, (_, i) => i), Array.from({ length: 33 }, (_, i) => i), Array.from({ length: 32 }, () => 'word'), Array.from({ length: 200 }, (_, i) => `n${i}`), Array(5), ['a'.repeat(1023), ''], ['a'.repeat(1023), 'b'], ['a'.repeat(1022), 'bc'],
  Object.freeze(['f', 1]), Object.seal(['s', 2]), [String.fromCharCode(200), 'é'], ['a,b', 'c'],
];
const separators = [',', '', '.', ', ', '\n', 'é', '\u{1F601}', 'separator '.repeat(3), big, 0, null, undefined, { toString: () => '-' }];
const show = (f) => { try { const s = f(); return typeof s + s.length + ':' + (s.length > 90 ? s.slice(0, 40) + '…' + s.slice(-40) : s); } catch (e) { return `${e}`; } };
const round = () => { const r = []; for (const l of lists) { for (const s of separators) r.push(show(() => join(l, s))); for (const f of [plain, dot, none, undef]) r.push(show(() => f(l))); } return r; };
const cold = round();
// each of the functions with one kind of list until it is hot, then with all
for (const l of lists) { for (let i = 0; i < 300; i++) { join(l, '-'); plain(l); dot(l); none(l); undef(l); } const now = round(); for (let i = 0; i < now.length; i++) if (now[i] !== cold[i]) { lines.push(`differs at ${i}: ${cold[i]} ${now[i]}`); break; } }
lines.push(...cold);
// what comes of it is an ordinary text
{ const seen = new Map(); for (let i = 0; i < 2000; i++) { const k = [i % 7, 'k', i % 3].join('_'); seen.set(k, (seen.get(k) ?? 0) + 1); } lines.push(JSON.stringify([...seen])); const o = { a_1: 'found' }; let n = 0; for (let i = 0; i < 500; i++) if (o[['a', i & 1].join('_')] === 'found') n++; lines.push(n); }
{ let s = ''; for (let i = 0; i < 300; i++) s += [i, s.length].join(':') + ';'; lines.push(s.length, s.slice(-30)); }
// while an array is being joined it is empty, whoever asks
{ const a = ['x', 'y'], inner = []; const ask = () => a.join('+'); for (let i = 0; i < 300; i++) ask(); a.push({ toString() { a.length = 2; inner.push(ask(), [1, 2].join('+')); return 'z'; } }); lines.push(a.join('+'), JSON.stringify(inner), ask()); }
// the list grows and changes its kind
{ const l = []; const r = []; for (let i = 0; i < 100; i++) { l.push(i & 1 ? i : `t${i}`); if (i % 9 === 0) r.push(dot(l).length); if (i === 50) l[3] = { toString: () => 'object' }; } lines.push(r.join()); }
class Own extends Array { join(s) { return `own ${super.join(s)}`; } }
{ const o = Own.of('a', 'b'), r = []; for (let i = 0; i < 200; i++) r.push(join(i & 1 ? o : ['c', 'd'], '/')); lines.push(r.slice(-2).join(' | ')); }
// others than arrays
lines.push(show(() => Array.prototype.join.call({ length: 2, 0: 'like', 1: 1 }, '+')), show(() => Array.prototype.join.call('text', '+')), show(() => new Uint8Array([1, 2]).join('+')), show(() => (function () { return [].join.call(arguments, '+'); })(1, 'b')));
// a hole shows what the prototype has
{ const l = ['a', , 'b']; for (let i = 0; i < 200; i++) dot(l); Array.prototype[1] = 'proto'; lines.push(dot(l), dot(['a', undefined, 'b'])); delete Array.prototype[1]; lines.push(dot(l)); }
{ const was = Array.prototype.join; for (let i = 0; i < 200; i++) dot(['a', 'b']); Array.prototype.join = function (s) { return `mine ${this.length} ${s}`; }; const r = dot(['a', 'b']); Array.prototype.join = was; lines.push(r, dot(['a', 'b'])); }
{ const l = ['a', 'b']; for (let i = 0; i < 200; i++) dot(l); l.join = () => 'its own'; lines.push(dot(l), dot(['a', 'b'])); }
lines.push(show(() => [Symbol('s')].join()), show(() => ['a', Symbol('s')].join()), show(() => ['a'].join(Symbol('s'))), show(() => [Object.create(null)].join()));
for (const l of lines) console.log(l);
