// A table of strings that was long once: the places of which a program needs no more rest, until there are many strings again. None may be given to two strings, nor to one that a sweep takes for dead.
const assert = require('assert');

const { heapUsed } = process.memoryUsage();
const kept = new Map();
let seed = 7;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
let made = 0;
const text = (n) => (n % 3 === 0 ? `t${n}` : n % 3 === 1 ? 'u'.concat(n, ',', 'long enough for memory of its own'.slice(n % 30)) : String(n * 1.5));

/** `n` strings at once, of which every `each`th stays. */
const burst = (n, each) => {
  const all = [];
  for (let i = 0; i < n; i++) all.push([made, text(made++)]);
  for (let i = 0; i < n; i += each) kept.set(all[i][0], all[i][1]);
  return all.length;
};
/** Short-lived ones, and a few that take the turns of others. */
const quiet = (n) => {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = text(made);
    sum += s.length;
    if (i % 50 === 0) {
      kept.set(made, s);
      const old = random(made);
      if (kept.size > 3000) kept.delete(old - old % 50);
    }
    made++;
  }
  return sum;
};
const look = () => { for (const [n, s] of kept) assert.strictEqual(s, text(n)); };

const rounds = process.env.BODE_GC ? 1 : 3;
for (let round = 0; round < rounds; round++) {
  for (const [n, each] of [[120000, 1000], [3000, 7], [60000, 20000], [200000, 90]]) {
    burst(n, each);
    look();
    for (let i = 0; i < 4; i++) { quiet(40000); look(); }
    if (round === 1) global.gc?.();
  }
  for (const n of [...kept.keys()]) if (n % 5) kept.delete(n);
  look();
}
kept.clear();
// (and they are not counted as strings)
if (global.gc && process.versions.bode) {
  global.gc();
  assert(process.memoryUsage().heapUsed < heapUsed + 2e7, `${process.memoryUsage().heapUsed - heapUsed} bytes more`);
}
