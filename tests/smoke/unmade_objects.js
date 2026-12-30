// Functions that return a small object which the caller takes apart at once: machine code does not make these objects. What goes wrong on the way, and whoever does look at one, must not notice.
'use strict';
const seen = [];
const say = (...a) => seen.push(a.map((x) => (typeof x === 'object' && x ? JSON.stringify(x) : typeof x === 'bigint' ? `${x}n` : Object.is(x, -0) ? '-0' : String(x))).join(' '));
const add = (ah, al, bh, bl) => { const l = (al >>> 0) + (bl >>> 0); return { h: (ah + bh + ((l / 2 ** 32) | 0)) | 0, l: l | 0 }; };
const turned = (x, n) => (x << (32 - n)) | (x >>> n);
function mixed(a, b, c, d, x) { a = (a + b + x) | 0; d = turned(d ^ a, 16); c = (c + d) | 0; b = turned(b ^ c, 12); return { a, b, c, d }; }

function sums(rounds, odd) {
  let h = 1, l = 2, x = 3, y = 4;
  for (let i = 0; i < rounds; i++) {
    ({ h, l } = add(h, l, x, y));
    ({ h: x, l: y } = add(x, y, h, i === odd ? undefined : l));
    ({ h, l } = { h: l ^ x, l: h ^ y }); // each from what the others were before
  }
  return [h, l, x, y];
}
function rounds(n, odd) {
  let a = 1, b = 2, c = 3, d = 4;
  for (let i = 0; i < n; i++) {
    ({ a, b, c, d } = mixed(a, b, c, d, i));
    ({ a: b, b: c, c: d, d: a } = mixed(a, b, c, d, i === odd ? '7' : i));
  }
  return [a, b, c, d];
}
for (const odd of [-1, 5, 900, 1500]) { say(sums(2000, odd)); say(rounds(2000, odd)); }

// what is in the object stays what it was when the object was made
const pair = (a, b) => { const o = { p: a, q: b }; return o; };
const swap = (a, b) => ({ p: b, q: a });
function order(n) { let a = 1, b = 2.5; for (let i = 0; i < n; i++) { ({ p: a, q: b } = swap(a, b)); if (i % 100 === 7) { const { p, q } = pair(b, a); a = q + p; b = p; } a %= 1000; } return [a, b]; }
say(order(1000));

// something goes wrong in the middle of the literal, after a part of it was worked out: it happens once
let calls = 0;
const counted = (x) => { calls++; return x; };
const half = (a, o) => ({ p: a + 1, q: o.v, r: a * 2 });
const twice = (a, o) => ({ p: counted(a), q: o.v });
function reads(n, at, other) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const from = i === at ? other : { v: i };
    try { const { p, q, r } = half(i, from); sum += p + r; if (q !== i) say('q', q); } catch (e) { say(e.constructor.name, i); }
    try { const { p, q } = twice(i, from); sum += p; if (q !== i) say('q', q); } catch (e) { say(e.constructor.name, i); }
  }
  return sum;
}
let got = 0;
for (const other of [{ v: 1, w: 2 }, { get v() { got++; return 'g'; } }, null, undefined, 5, { v: { valueOf: () => 1 } }]) say(reads(600, 500, other), calls, got);

// numbers that become something else, and the other way
const kinds = (x, i) => ({ sum: x + i, both: x, none: undefined });
function typed(list) { const out = []; let last; for (let i = 0; i < 800; i++) { const { sum, both, none = 'd' } = kinds(list[i % 400 === 399 ? 1 : 0], i); last = sum; if (i % 400 >= 398) out.push(sum, both, none); } return [...out, last]; }
for (const list of [[1, 1.5], [1.5, 'x'], [2 ** 31 - 5, -0], ['a', null], [1, true], [0, 2 ** 53]]) say(typed(list));

// names that the object does not have, and those that all objects have
const none = (a) => ({ a });
function missing(n) { let out = 0; for (let i = 0; i < n; i++) { const { a, b = 3, toString: t } = none(i); out += a + b + (t === Object.prototype.toString ? 1 : 0); } return out; }
say(missing(500));
Object.prototype.b = 10;
say(missing(500));
delete Object.prototype.b;
Object.defineProperty(Object.prototype, 'a', { set() { say('never'); }, get() { return 'never'; }, configurable: true });
say(missing(500));
delete Object.prototype.a;

// objects that are looked at after all, some of the time
const keep = [];
const same = (o) => o;
function kept(n) { let sum = 0; for (let i = 0; i < n; i++) { const o = i % 200 === 199 ? same(swap(i, 1)) : swap(1, i); if (i % 200 >= 198) keep.push(o); sum += o.p; let r; const whole = { p: r } = swap(i, i + 1); if (i === 450) keep.push(whole); sum += r; } return sum; }
say(kept(600), keep);
keep[0].p = 'changed';
say(keep[0], keep[1]);

// `return` in several places, texts and objects as values, and memory that is collected meanwhile
const either = (i) => { if (i % 3 === 0) return { s: `t${i}`, o: [i] }; return { s: 'u', o: { i } }; };
function many(n) { let len = 0, last; for (let i = 0; i < n; i++) { const { s, o } = either(i); len += s.length; last = o; if (i % 5000 === 0 && typeof gc === 'function') gc(); } return [len, last]; }
say(many(20000));

console.log(seen.join('\n'));
