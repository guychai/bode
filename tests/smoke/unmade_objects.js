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

// variables that are assigned to before they are there
function early(n) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    try { if (i === 700 || i === 701) { ({ p: sum, q: late } = swap(i, 5)); } } catch (e) { say(e.name, e.message, sum); }
    let late = 1, later;
    ({ p: late, q: later } = swap(late, i));
    ({ later, late } = { later: late, late: later });
    sum += late * 2 + later;
  }
  return sum;
}
say(early(900));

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

// a round of blake2 with halves of 64 bits, whose functions are properties: they are known only once they have run
const u64 = {
  low: (a, b, c) => (a >>> 0) + (b >>> 0) + (c >>> 0), high: (l, a, b, c) => (a + b + c + ((l / 2 ** 32) | 0)) | 0,
  rotH: (h, l, n) => (h >>> n) | (l << (32 - n)), rotL: (h, l, n) => (h << (32 - n)) | (l >>> n), bigH: (h, l, n) => (h << (64 - n)) | (l >>> (n - 32)), bigL: (h, l, n) => (h >>> (n - 32)) | (l << (64 - n)),
};
const V = Uint32Array.from({ length: 32 }, (_, i) => i * 0x9e3779b1), W = Uint32Array.from({ length: 32 }, (_, i) => i * 0x85ebca77);
function G(a, b, c, d, x) {
  const Xl = W[x], Xh = W[x + 1];
  let Al = V[2 * a], Ah = V[2 * a + 1], Bl = V[2 * b], Bh = V[2 * b + 1], Cl = V[2 * c], Ch = V[2 * c + 1], Dl = V[2 * d], Dh = V[2 * d + 1];
  const ll = u64.low(Al, Bl, Xl);
  Ah = u64.high(ll, Ah, Bh, Xh); Al = ll | 0;
  ({ Dh, Dl } = { Dh: Dl ^ Al, Dl: Dh ^ Ah });
  ({ h: Ch, l: Cl } = add(Ch, Cl, Dh, Dl));
  ({ Bh, Bl } = { Bh: Bh ^ Ch, Bl: Bl ^ Cl });
  ({ Bh, Bl } = { Bh: u64.rotH(Bh, Bl, 24), Bl: u64.rotL(Bh, Bl, 24) });
  ({ Dh, Dl } = { Dh: u64.bigH(Dh, Dl, 63), Dl: u64.bigL(Dh, Dl, 63) });
  V[2 * a] = Al; V[2 * a + 1] = Ah; V[2 * b] = Bl; V[2 * b + 1] = Bh; V[2 * c] = Cl; V[2 * c + 1] = Ch; V[2 * d] = Dl; V[2 * d + 1] = Dh;
}
for (let i = 0; i < 3000; i++) { G(i & 3, 4 + (i & 3), 8 + (i & 3), 12 + (i & 3), i % 31); if (i === 2 || i === 700) say(V.join()); }
say(V.join());

console.log(seen.join('\n'));
