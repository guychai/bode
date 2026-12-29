// Values of every kind in objects, arrays, scopes and Maps, with NaNs of all bits. kinds_of_values.txt is what Node prints.
//   bode tests/smoke/kinds_of_values.js
const out = []; const say = (...a) => out.push(a.map(x => typeof x === 'bigint' ? x + 'n' : typeof x === 'symbol' ? x.toString() : Object.is(x, -0) ? '-0' : typeof x === 'object' && x ? JSON.stringify(x) : String(x)).join(' '));
const raw = new DataView(new ArrayBuffer(32));
const nans = [[0xfff90006, 5], [0xffffffff, 0xffffffff], [0x7ff80000, 0], [0xfff80000, 0], [0xfff90003, 7], [0xfff90004, 1], [0x7ff00000, 1], [0xfff00000, 1], [0xfff90008, 0]];
function each(f, n = 400) { let r; for (let i = 0; i < n; i++) r = f(i); return r; }
for (const [hi, lo] of nans) {
  raw.setUint32(0, hi); raw.setUint32(4, lo); raw.setUint32(8, hi);
  const bytes = new Uint8Array(raw.buffer); const swapped = Uint8Array.from(bytes.slice(0, 8)).reverse();
  const f64 = new Float64Array(swapped.buffer), f32 = new Float32Array(Uint8Array.from(bytes.slice(8, 12)).reverse().buffer);
  each(i => { const o = { a: raw.getFloat64(0), b: raw.getFloat32(8), c: f64[0], d: f32[0] }; const l = [o.a, o.b, o.c, o.d, f64[0]]; l.push(f32[0], raw.getFloat64(0)); o.a = f64[0]; l[0] = f64[0];
    for (const x of l) if (typeof x !== 'number') throw new Error('type ' + typeof x + ' ' + hi.toString(16));
    if (typeof o.a !== 'number' || o.a === o.a && hi !== 0xffffffff) say('number', o.a);
    if (i === 399) say(hi.toString(16), l.map(Number.isNaN).join()); });
}
const sym = Symbol('s');
const all = [undefined, null, true, false, 0, -0, 1, -1, 2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 32, 2 ** 53, 0.5, -1e300, Infinity, -Infinity, NaN, 'text', '', sym, 12345678901234567890n, -1n, { x: 1 }, [1, 2]];
function Box(v) { this.v = v; this.w = v; this.x = 1; this.y = v; this.z = v; }
each(i => { const v = all[i % all.length]; const b = new Box(v); const l = [v, v]; l[2] = v; l[7] = v; const m = new Map([[v, v]]); const s = () => v;
  const { v: p, ...rest } = b; let c = v; const inc = () => { c = v; return c; };
  for (const [n, y] of Object.entries({ p, w: b.w, z: b.z, r: rest.y, l0: l[0], l2: l[2], l7: l[7], m: m.get(v), s: s(), c: inc(), sp: [...l][1], sl: l.slice(1)[0], cc: [].concat(l, v)[8], b: s.bind(null, v)() })) if (!Object.is(y, v)) say('wrong', n, i % all.length, y);
  if (typeof b.v !== typeof v || l.length !== 8 || 3 in l || l[4] !== undefined) say('wrong list', i); if (i < all.length) say(typeof b.v, b.v); }, 5000);
// integers that machine code writes, read by the library and the other way round
const c = { n: 0, d: 0.5, neg: 0, big: 2 ** 31 - 3 }; const a = [0, 1, 2, 3];
function step(o, l, i) { o.n++; o.n += 1; o.d += 1; o.neg = -o.neg; o.big++; l[0]++; l[1] += l[0]; l[2] = l[2] * 3 | 0; l[3] = o.n / 2; return o.n; }
for (let i = 0; i < 3000; i++) step(c, a, i);
say(JSON.stringify(c), JSON.stringify(a), Object.is(c.neg, -0), a.join(), Object.values(c).join(), a.indexOf(3000), a.includes(3000), a.sort((x, y) => x - y).join());
say(structuredClone(c), Math.max(...a), a.map(x => x + 1).join(), a.reduce((x, y) => x + y), Object.is(c.n, 6000), c.n === 6000, new Set([c.n, 6000]).size, new Map([[c.n, 1]]).get(6000), [c.n].lastIndexOf(6000), `${c.n}`, c.n + '');
const cnt = []; for (let i = 0; i < 500; i++) { cnt.push(i); cnt[i] = cnt[i] - 250; } say(cnt.reduce((x, y) => x + y), cnt.filter(x => x > 0).length, cnt.slice(0, 3).join(), cnt.reverse()[0], Array.from(cnt).pop(), cnt.fill(7, 3, 5)[4], cnt.splice(1, 2).join());
switch (c.n) { case 6000: say('case'); break; default: say('no case'); }
class P { #p = 0; static s = 0; bump() { this.#p++; P.s += 2; return this.#p; } get p() { return this.#p; } }
const pp = new P(); each(() => pp.bump(), 2000); say(pp.p, P.s, pp);
function* g(n) { let i = 0; while (i < n) yield i++; } say([...g(5)].join(), Object.freeze([1, c.n]).join());
(async () => { const r = await Promise.all([1, Promise.resolve(c.n), 'x', null, undefined, 0.5, -0]); say(r, Object.is(r[6], -0)); let t = 0; for (let i = 0; i < 3000; i++) { const [x, y] = await Promise.all([i, Promise.resolve(i + 1)]); t += x * y; } say(t); say((await Promise.allSettled([1, Promise.reject(2)]))); try { await Promise.any([Promise.reject(1), Promise.reject(2)]); } catch (e) { say(e.errors.join()); } const text = out.join('\n') + '\n', right = require('node:fs').readFileSync(require('node:path').join(__dirname, 'kinds_of_values.txt'), 'utf8'); if (text !== right) { const [a, b] = [text.split('\n'), right.split('\n')], k = a.findIndex((l, i) => l !== b[i]); console.log(`line ${k + 1}: ${a[k]}\nand in Node: ${b[k]}`); process.exit(1); } })();
