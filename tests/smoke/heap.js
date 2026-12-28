// Objects of every kind that live and die while places are used again: what lives keeps its contents, and memory does not grow.
// Also worth running with BODE_GC=2000, BODE_GC=always,2000 and BODE_GC=dead,2000.
//   bode tests/smoke/heap.js
'use strict';
const small = !!process.env.BODE_GC;
const ROUNDS = small ? 40 : 400;
const kept = new Array(2000);
let seed = 7;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;

function* count(n) { for (let i = 0; i < n; i++) yield i; }
class Shape { constructor(n) { this.n = n; this.twice = n * 2; this.name = 'shape ' + n; this.list = [n, n + 1, n + 2, n + 3, n + 4]; } get sum() { return this.n + this.twice; } }

const makers = [
  (n) => { const o = { a: n, b: 'b' + n }; return () => o.a === n && o.b === 'b' + n; },
  (n) => { const o = {}; for (let i = 0; i < 12; i++) o['k' + i] = n + i; return () => { for (let i = 0; i < 12; i++) if (o['k' + i] !== n + i) return false; return Object.keys(o).length === 12; }; },
  (n) => { const a = [n, n + 1]; const b = Array.from({ length: n % 90 }, (_, i) => i ^ n); return () => a[1] === n + 1 && b.every((x, i) => x === (i ^ n)); },
  (n) => { const m = new Map([[n, 'x' + n], ['k', { n }]]); const s = new Set([n, n + 1]); return () => m.get(n) === 'x' + n && m.get('k').n === n && s.has(n + 1) && s.size === 2; },
  (n) => { const g = count(n % 7 + 2); g.next(); return () => { const r = g.next(); return r.done || typeof r.value === 'number'; }; },
  (n) => { var never, later; const get = () => never === undefined && later === n; if (n < 0) never = n; const early = later === undefined; later = n; return () => early && get(); },
  (n) => { const u = new Uint32Array(n % 50 + 1).fill(n); return () => u.every((x) => x === n); },
  (n) => { const b = Buffer.alloc(n % 3000 + 1, n & 255); return () => b[b.length - 1] === (n & 255) && b[0] === (n & 255); },
  (n) => { const o = new Shape(n); return () => o.sum === n * 3 && o.name === 'shape ' + n && o.list[4] === n + 4; },
  (n) => { const p = { n, get v() { return this.n; }, set v(x) { this.n = x; } }; const o = Object.create(p); return () => o.v === n; },
  (n) => { const e = new RangeError('e' + n); return () => e.message === 'e' + n && e instanceof RangeError; },
  (n) => { let t = ''; for (let i = 0; i < 40; i++) t += 'part ' + (n + i) + ' of a long text;'; const u = t + '!'; return () => u.length === t.length + 1 && u.startsWith('part ' + n) && u.endsWith((n + 39) + ' of a long text;!'); },
  (n) => { const d = { n }; for (let i = 0; i < 40; i++) d[(n * 31 + i) + '_'] = i; delete d.n; return () => d[(n * 31 + 39) + '_'] === 39 && !('n' in d); },
  (n) => { const f = ((x) => (y) => x + y)(n); const g = f.bind(null, 1); return () => g() === n + 1; },
  (n) => { const w = new WeakMap(); const k = {}; w.set(k, { n }); return () => w.get(k).n === n; },
  (n) => { const o = { proto: true }; const c = { __proto__: o, n }; Object.setPrototypeOf(c, { m() { return this.n; } }); return () => c.m() === n; },
  (n) => { const a = async (x) => { await null; return x + 1; }; let got; a(n).then((v) => { got = v; }); return () => got === undefined || got === n + 1; },
];

let checked = 0;
let most = 0;
function round(r) {
  const turns = small ? 1500 : 5000;
  for (let i = 0; i < turns; i++) {
    const n = rnd(100000);
    const test = makers[(r + i) % makers.length](n);
    if (rnd(10) === 0) {
      const at = rnd(kept.length);
      if (kept[at] !== undefined) { checked++; if (!kept[at]()) throw new Error('changed: ' + (r + i) % makers.length); }
      kept[at] = test;
    }
  }
}

(async () => {
  let early = 0;
  for (let r = 0; r < ROUNDS; r++) {
    round(r);
    await null;
    if (r === ROUNDS >> 2) early = process.memoryUsage().rss;
    if (r > ROUNDS >> 2) most = Math.max(most, process.memoryUsage().rss);
  }
  for (const t of kept) if (t !== undefined && !t()) throw new Error('changed at the end');
  if (checked < ROUNDS * 20) throw new Error('too few checks: ' + checked);
  if (most > early * 1.5 + 5e7) throw new Error(`memory grew from ${early >> 20} to ${most >> 20} MB`);
  console.log('ok');
})();
