// Lengths of arrays have 32 bits without a sign, but loops count on 31 until one of them needs more.
const sum = (a, from) => { let s = 0, n = 0; for (let i = from; i < a.length; i++) { s += a[i] ?? i; if (++n > 40) break; } return [s, n]; };
const last = (a) => a.length - 1;
const next = (a) => a.length + 1;
const ends = (s) => { let n = 0; for (let i = 0; i < s.length; i++) n += s.charCodeAt(i); return n; };
const small = [1, 2, 3, 4, 5];
const long = []; long.length = 4294967295;
const half = []; half.length = 2147483648;
const most = []; most.length = 2147483647;
const show = [];
for (let r = 0; r < 4; r++) {
  for (let i = 0; i < 3000; i++) { sum(small, 0); last(small); next(small); ends('some text'); }
  show.push(sum(small, 0), last(small), next(small), ends('some text'), last([]), next([]));
  if (r > 0) show.push(sum(most, 2147483640), last(most), next(most));
  if (r > 1) show.push(sum(half, 2147483640), sum(long, 2147483640), sum(long, 4294967290), last(half), next(half), last(long), next(long));
}
console.log(JSON.stringify(show));
// a length that grows past 31 bits while a loop goes on
const grow = [7, 7, 7];
let at = [];
for (let i = 0; i < grow.length; i++) { if (i === 2) { grow.length = 3000000000; i = 2147483645; } if (i > 2147483640) at.push(i, grow.length); if (at.length > 12) break; }
console.log(at.join());
for (let r = 0; r < 2000; r++) { const g = [1, 2]; let n = 0; for (let i = 0; i < g.length; i++) { n++; if (r === 1990 && i === 1) { g.length = 2147483650; i = 2147483645; } if (n > 9) break; } if (n !== 2) console.log(r, n, g.length); }
