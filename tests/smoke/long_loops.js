// One call whose loop runs long while its function starts over: what was called from the old code returns to the right place with the right result, whatever kind of call it was.
const mk = (k) => k & 1 ? { a: k, b: 1 } : { b: 2, a: k };
class Base { constructor(a) { this.a = a; if (a % 5 === 4) this.more = pick(a); } sum() { return this.a + (this.more ?? 0); } }
class Part extends Base { constructor(a) { super(a); this.b = pick(a + 1); } get half() { return pick(this.a) / 2; } set half(v) { this.a = pick(v); } }
function Old(a) { this.a = pick(a); if (a % 7 === 6) return { a: -1 }; }
function pick(w) { let t = w; if (typeof w === 'object' && w) t = w.v; if (typeof t === 'string') return t.length; return t | 0; }
const odd = (i) => i % 11 === 10 ? { v: i } : i % 13 === 12 ? 'text' : i;
function risky(i) { try { if (i % 97 === 96) throw new Error(String(pick(i))); return pick(odd(i)); } catch (e) { return e.message.length; } finally { done += pick(1); } }
function* some(i) { yield pick(i); const x = yield pick(odd(i)); return x; }
function many(i) { let s = 0; for (const x of some(i)) s += x; return s; }
const spread = (...a) => pick(a[a.length - 1]) + a.length;
let done = 0;
function inner(i) {
  const o = mk(i), p = new Part(i & 1023), q = new Old(i & 255);
  p.half = odd(i & 511);
  return pick(odd(i)) + o.a + p.sum() + p.half + q.a + risky(i) + spread(i, ...[1, odd(i)]) + (i % 50 === 0 ? many(i) : 0);
}
function loop(n) { let s = 0; for (let i = 0; i < n; i++) { s = (s + inner(i)) % 1000000007; if (i % 25000 === 24999) console.log(i, s, done); } return s; }
console.log(loop(100000));
// loops within loops, where the inner one's function starts over while the outer one waits, and one that calls itself
function nested(n) { let s = 0; for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < 50; j++) t += pick(odd(i + j)) & 7; s += t; } return s; }
console.log(nested(6000), nested(6000));
function deep(n, k) { let s = k; for (let i = 0; i < n; i++) s = (s + (k > 0 && i % 64 === 0 ? deep(n >> 1, k - 1) : pick(odd(i)))) % 1000003; return s; }
console.log(deep(6000, 2));
// an error that leaves several of these calls at once, caught in the long loop
function thrower(i) { if (pick(odd(i)) % 1000 === 999) throw i; return new Part(i & 15).sum(); }
function catching(n) { let s = 0, c = 0; for (let i = 0; i < n; i++) try { s += thrower(i); } catch (e) { c += e === i ? 1 : 1e9; } return [s, c].join(); }
console.log(catching(100000));
