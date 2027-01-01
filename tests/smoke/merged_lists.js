// Lists that change places while they are merged, with more of them than there are registers: what machine code knows of their elements has to be so on all paths, also where one of them gets longer
'use strict';
const sorts = (a, f, late) => {
  const n = a.length, b = [], c = [], lows = [0], highs = [n], steps = [0];
  for (let i = 0; i < n; i++) { const x = a[i]; b.push(x); c.push(x); }
  for (let k = 0; k >= 0;) {
    const low = lows[k], high = highs[k], mid = low + ((high - low) >> 1), step = steps[k]++;
    if (step === 2) {
      const from = k & 1 ? b : c, to = k & 1 ? c : b;
      let l = low, r = mid;
      for (let i = low; i < high; i++) {
        if (late && i === late) { a[i] = from[i]; to.length = i; }
        if (l < mid) { const x = from[l]; if (r < high) { const y = from[r]; if (+f(x, y) > 0) { to[i] = y; r++; continue; } } to[i] = x; l++; } else to[i] = from[r++];
      }
      k--;
    } else if (step === 0 ? mid - low > 1 : high - mid > 1) { k++; lows[k] = step === 0 ? low : mid; highs[k] = step === 0 ? mid : high; steps[k] = 0; }
  }
  return b;
};
const sum = (l) => { let h = l.length; for (const x of l) h = (Math.imul(h, 31) + (typeof x === 'number' ? x * 8 : String(x).length)) | 0; return h; };
const kinds = { whole: (i) => i * 37 % 101, parts: (i) => i * 37 % 101 / 2, texts: (i) => 't' + i * 37 % 101, mixed: (i) => i % 9 === 8 ? { valueOf: () => i } : i * 7 % 50 };
for (const n of [2, 3, 20, 65, 300]) for (const k in kinds) for (const make of [(f) => Array.from({ length: n }, (_, i) => f(i)), (f) => Float64Array.from({ length: n }, (_, i) => Number.parseInt(String(f(i)).replace(/\D/g, '0')))]) {
  const l = make(kinds[k]), said = [];
  for (let i = 0; i < 40; i++) for (const t of [sum(sorts(l, (x, y) => x > y ? 1 : x < y ? -1 : 0)), sum(sorts(l, (x, y) => x - y)), i % 20 === 19 ? sum(sorts(l.slice(), (x, y) => x - y, n >> 1)) : 0]) if (!said.includes(t)) said.push(t);
  console.log(n, k, ...said);
}
// lists that are partly in order, which the loops of a sort come to on many paths: each with a function of its own, and the same one for all
{
  const kinds = { threes: (i) => i * 37 % 101, falls: (i) => -i * 37 % 101, saw: (i) => i % 50, steps: (i) => i >> 5, mixed: (i) => i & 64 ? i : Math.imul(i, 7919) % 1009, halves: (i) => i * 37 % 101 / 2, late: (i) => i < 900 ? i : -i };
  const ordered = (a, by) => a.every((x, i) => i === 0 || by(a[i - 1], x) <= 0), all = (x, y) => x - y;
  for (const k in kinds) for (const n of [3, 40, 63, 64, 100, 1000, 1999]) {
    const a = Array.from({ length: n }, (_, i) => kinds[k](i)), by = new Function('x', 'y', 'return x - y'), sum = a.reduce((p, x) => p + x);
    let good = 0;
    for (let r = 0; r < 20000 / n; r++) { const b = a.slice().sort(r & 1 ? by : all); if (b.length === n && ordered(b, all) && b.reduce((p, x) => p + x) === sum) good++; }
    const o = a.map((v, i) => ({ v, i })).sort((x, y) => x.v - y.v);
    console.log(k, n, good, ordered(o, (x, y) => x.v - y.v || x.i - y.i));
  }
}
