// `...(more && { a })` and its like: sources that are often nothing, or are made on the spot.
'use strict';
const assert = require('node:assert');
const sym = Symbol('s');
const text = (o) => Reflect.ownKeys(o).map((k) => `${String(k)}:${String(o[k])}`).join();

function and(c, b) { return { a: 1, ...(c && { b }) }; }
function either(c, b) { return { a: 1, ...(c ? { b, c: 2 } : {}), z: 3 }; }
function over(c, b) { const o = { a: 1, b: 0, ...(c && { a: b, [sym]: 4 }) }; o.a += 1; return o; }
function some(a, more) { return { a, ...more, last: 1 }; }
function made(b) { const from = { b, get twice() { return b * 2; } }; return { a: 1, ...from }; }
function dig(b) { return { a: 1, ...{ 1: b, x: b } }; }
function proto(b) { return { a: 1, ...{ __proto__: { hidden: 1 }, b } }; }
function kept(b) { const from = { b }; const to = { ...from }; from.b = 'other'; to.c = from.b; return to; }
function wide(c, b) { return { a: 1, b: 2, c: 3, ...(c && { d: b, e: b, f: b, g: b, h: b }), ...(c && { a: b, i: 1 }) }; }

const sources = [undefined, null, false, true, 0, 1.5, 7, 10n, '', 'xy', { p: 1 }, { q: 2, p: 1 }, {}, [5, 6], sym, () => 1, { a: 9 }, new Map([[1, 2]]), Object.create({ no: 1 }, { yes: { value: 1, enumerable: true } })];
for (let i = 0; i < 40000; i++) {
  const c = i % 3 === 0;
  let r = and(c, i);
  if (r.a !== 1 || r.b !== (c ? i : undefined) || 'b' in r !== c) assert.fail(text(r));
  r = either(c, i);
  if (text(r) !== (c ? `a:1,b:${i},c:2,z:3` : 'a:1,z:3')) assert.fail(text(r));
  r = over(i % 2 && 'x' !== i, i);
  if (text(r) !== (i % 2 ? `a:${i + 1},b:0,Symbol(s):4` : 'a:2,b:0')) assert.fail(text(r));
  if (text(r = made(i)) !== `a:1,b:${i},twice:${i * 2}`) assert.fail(text(r));
  if (text(r = dig(i)) !== `1:${i},a:1,x:${i}`) assert.fail(text(r));
  if (text(r = proto(i)) !== `a:1,b:${i}` || r.hidden) assert.fail(text(r));
  if (text(r = kept(i)) !== `b:${i},c:other`) assert.fail(text(r));
  r = wide(c, i);
  if (text(r) !== (c ? `a:${i},b:2,c:3,d:${i},e:${i},f:${i},g:${i},h:${i},i:1` : 'a:1,b:2,c:3')) assert.fail(text(r));
}
// first one kind for long, and then all of them
const want = ['', '', '', '', '', '', '', '', '', '0:x,1:y,', 'p:1,', 'q:2,p:1,', '', '0:5,1:6,', '', '', '', '', 'yes:1,'];
for (const [few, many] of [[1, 5000], [sources.length, 60000], [2, 1000], [sources.length, 2000]]) {
  for (let i = 0; i < many; i++) {
    const k = i % few;
    const r = text(some(i, sources[k]));
    const own = want[k];
    const right = own.startsWith('0:') ? `${own}a:${i},last:1` : k === 16 ? 'a:9,last:1' : `a:${i},${own}last:1`;
    if (r !== right) assert.fail(`${k}: ${r} is not ${right}`);
  }
}
console.log('spread_perhaps: ok');
