// ns per call of sort, for short lists of kinds; the copy that is sorted is counted in "copy".
const N = process.argv[3] ? process.argv[3].split(',').map(Number) : [2, 3, 5, 10, 20, 50, 200], rnd = (() => { let s = 7; return () => (s = (s * 48271) % 2147483647); })();
const kinds = { numbers: [(n) => Array.from({ length: n }, () => rnd() % 1000), (a, b) => a - b], objects: [(n) => Array.from({ length: n }, () => ({ k: rnd() % 1000 })), (a, b) => a.k - b.k],
  texts: [(n) => Array.from({ length: n }, () => 't' + rnd() % 1000), undefined], 'texts <': [(n) => Array.from({ length: n }, () => 't' + rnd() % 1000), (a, b) => (a < b ? -1 : a > b ? 1 : 0)], 'locale': [(n) => Array.from({ length: n }, () => 't' + rnd() % 1000), (a, b) => a.localeCompare(b)],
  'in order': [(n) => Array.from({ length: n }, (_, i) => i), (a, b) => a - b], 'by default': [(n) => Array.from({ length: n }, () => rnd() % 1000), undefined], copy: [(n) => Array.from({ length: n }, () => rnd() % 1000), null] };
for (const k in kinds) { if (process.argv[2] && process.argv[2] !== k) continue; const [make, cmp] = kinds[k]; const row = [];
  for (const n of N) { const lists = Array.from({ length: 32 }, () => make(n)); const f = cmp === null ? (m) => { let s = 0; for (let i = 0; i < m; i++) s += lists[i & 31].slice().length; return s; } : (m) => { let s = 0; for (let i = 0; i < m; i++) s += lists[i & 31].slice().sort(cmp).length; return s; };
    let m = 200, best = Infinity; f(3000); for (;;) { const t = process.hrtime.bigint(); f(m); if (Number(process.hrtime.bigint() - t) > 3e6) break; m *= 2; }
    for (let r = 0; r < 25; r++) { const t = process.hrtime.bigint(); f(m); best = Math.min(best, Number(process.hrtime.bigint() - t) / m); } row.push(best.toFixed(0)); }
  console.log(k.padEnd(12), row.map((x) => x.padStart(8)).join('')); }
