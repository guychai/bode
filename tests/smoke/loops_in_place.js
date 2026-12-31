// Loops whose variables are calculated where they are: counters up to the end of 32 bits, values that change their type midway, copies that must keep the old value, and branches within.
const ints = new Int32Array(1000).map((_, i) => (i * 2654435761) | 0), list = Array.from({ length: 1000 }, (_, i) => i % 7), mixed = list.map((x, i) => i === 777 ? 'x' : i === 900 ? 0.5 : x);
const hot = (f, ...a) => { let r; for (let k = 0; k < 60; k++) r = f(...a); return r; };
const up = (from, to) => { let n = 0; for (let i = from; i < to; i++) n++; return n; }, upTo = (from, to) => { let last = 0; for (let i = from; i <= to; i++) last = i; return last; };
const down = (from, to) => { let last = 0; for (let i = from; i > to; i--) last = i; return last; }, downTo = (from, to) => { let last = 0, n = 0; for (let i = from; i >= to && n < 3000; i--) { last = i; n++; } return [last, n]; };
const past = (from) => { let i = from; for (let k = 0; k < 2000; k++) if (i < 2147483647) i++; else i += 2; return i; }, back = (from) => { let i = from; for (let k = 0; k < 2000; k++) i > -2147483648 ? i-- : i -= 1; return i; };
hot(up, 0, 900); hot(upTo, 0, 900); hot(down, 900, 0); hot(downTo, 900, 0); hot(past, 0); hot(back, 0);
console.log(up(2147483000, 2147483647), up(2147483000, 2147483650), upTo(2147483000, 2147483647), upTo(2147483000, 2147483646), down(-2147483000, -2147483648), down(-2147483000, -2147483650), downTo(-2147483000, -2147483648), downTo(5, -Infinity));
console.log(past(2147483000), back(-2147483000), past(0.5), back('7'));
const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }, or = (a) => { let s = 1; for (let i = 0; i < a.length; i++) s = (s + a[i]) | 0; return s; }, most = (a) => { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };
const turned = (a) => { let h = 7; for (let i = 0; i < a.length; i++) { h = (h << 5) | (h >>> 27); h ^= a[i]; h = ~h; h >>>= 1; h = -h; } return h; }, both = (a) => { let x = 1, y = 2, t = 0; for (let i = 0; i < a.length; i++) { const old = x; x = (x + a[i]) | 0; t = (t ^ old) + (x - old) | 0; y = x; y = y * 1.5; x = x - 1; t += y > 9 ? old : x; } return [x, y, t]; };
for (const f of [sum, or, most, turned, both]) { console.log(f.name, hot(f, ints), hot(f, list), hot(f, mixed), hot(f, ints)); }
// the old value is still wanted: by a copy, by what is on the stack, by the way out
const old = (a) => { const out = []; let v = 3, w = 0; for (let i = 0; i < a.length; i++) { w = v; v = v + a[i]; w = [v, w, v = v + 1, v -= 2][i & 3]; if (i % 250 === 9) out.push(v, w); } return out.join(); };
console.log(hot(old, list), hot(old, ints), hot(old, mixed));
const thrown = (a, end) => { let n = 0, i = 0; try { for (; i < 1000; i++) { n = n + a[i]; if (i === end) a = null; } } catch (e) { return [e.name, n, i]; } return [n, i]; };
hot(thrown, list, -1); console.log(thrown(list, 500), thrown(mixed, 990), thrown(list, -1));
const pair = (a) => { let h = 1, l = 2; for (let i = 0; i < a.length; i++) { ({ h, l } = { h: (h + l) | 0, l: (h ^ a[i]) | 0 }); h = h + 1; l = l + h; if (l > 1e9 || l < -1e9) l = l | 0; } return [h, l]; };
console.log(hot(pair, list), hot(pair, ints), hot(pair, mixed));
const steps = (o) => { let n = 0, i = 0; while (i < 500) { n = n + o.step; i = i + 1; } return n; };
hot(steps, { step: 1 }); let told = 0; console.log(steps({ get step() { return told++ % 3 ? 1 : '2'; } }).length, told, steps({ step: 0.25 }), steps({ step: { valueOf: () => 2 } }));
const early = (k) => { let n = 0; for (let i = 0; i < 100; i++) { if (i === k) x = x + 1; n = n + 1; } let x = 5; for (let i = 0; i < 100; i++) x = x + n; return x; };
console.log(hot(early, -1)); try { early(50); } catch (e) { console.log(e.name); }
const nested = (n) => { let c = 0; for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { if (j % 3 === 0) { c = c + Math.max(i, j); continue; } if (j > 40) break; c = c - 1; } return c; };
console.log(hot(nested, 60), nested(61.5));
// `x++` whose value nobody wants, and where somebody does
{
  const said = [], p = new Proxy({ n: 5, m: '7' }, { get: (t, k) => (said.push('get ' + String(k)), t[k]), set: (t, k, v) => { said.push(`set ${String(k)} ${typeof v} ${v}`); t[k] = v; return true; } });
  p.n++; p['m']--; p.n++, p.n--; for (p.n++; p.n < 8; p.n++); const q = (p.n++, p.n--); console.log(said.join(), q);
  let i = 1, s = '5', b = 3n, u, o = { valueOf() { said.push('valueOf'); return 9; } }; i++; (s++); b++; u--; o++; console.log(i, s, b, u, o, said.length);
  console.log(eval('i++'), eval('i++; '), eval('for (var z = 0; z < 3; z++) z; '), eval('if (i) { i-- }'), eval('(i++, i--)'), i, (i++, i++), i, [i++, i], (() => i--)());
  class A { #x = 1; static y = 1; #get = 0; get w() { this.#get++; return 3; } set w(v) { this.#x += v; } go() { this.#x++; A.y--; this.w++; super.v++; return [this.#x, A.y, this.#get, this.v]; } }
  console.log(new A().go().join());
  const c = 1; try { c++; } catch (e) { console.log(e.message); } try { t++; let t = 1; } catch (e) { console.log(e.name); } try { Symbol.iterator++; void 0; } catch (e) { console.log(e.name); } try { null.x++; } catch (e) { console.log(e.message); }
  'use strict'; const f = Object.freeze({ a: 1 }); f.a++; console.log(f.a); (function () { arguments[0]++; console.log(arguments[0]); })(4);
  const g = function* () { let k = 0; (yield k)[k++]++; yield k; }, h = g(); h.next(); console.log(h.next([1]).value);
}
