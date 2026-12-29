// Lists of some hundred elements that are dead at once must bring the next collection nearer: by the number of objects alone there would be gigabytes of them.
'use strict';
const assert = require('assert');

const from = Array.from({ length: 1000 }, (_, i) => i);
const text = 'abcdefghij'.repeat(100);
const kinds = {
  spread: () => [...from],
  slice: () => from.slice(),
  map: () => from.map((v) => v + 1),
  rest: () => ((...all) => all)(...from),
  filled: () => new Array(1000).fill(0),
  bound: () => kinds.spread.bind(null, ...from),
  split: () => text.split(''),
  pushed: () => { const made = []; for (let i = 0; i < 1000; i++) made.push(i); return made; },
  Map: () => new Map(from.map((v) => [v, v])),
  Set: () => new Set(from),
  sparse: () => { const made = []; made[90000] = 1; for (let i = 0; i < 300; i++) made[i * 50] = i; return made; },
};

// (each kind makes 300 MB or more in all)
const most = { __proto__: null, Map: 4000, Set: 6000, sparse: 6000 };
let last;
for (const [name, make] of Object.entries(kinds)) for (let i = 0; i < (most[name] ?? 20000); i++) last = make();
assert(last);
// Short lists come back to the lists of free memory faster than machine code takes them from there, if it is not machine code that makes them.
const short = {
  copied: () => [...[1, 2, 3, 4, 5, 6, 7, 8, 9]],
  pushed: () => { const made = []; for (let i = 0; i < 9; i++) made.push(i); return made; },
  entries: () => [...[1, 2].entries()],
};
for (const make of Object.values(short)) {
  const round = () => { for (let i = 0; i < 1000000; i++) last = make(); return process.memoryUsage().rss / 1048576; };
  const first = round();
  round();
  const more = round() - first;
  assert(more < 100, `${Math.round(more)} MB more after two million lists`);
}
const peak = process.resourceUsage().maxRSS / 1024;
assert(peak < 400, `${Math.round(peak)} MB at most`);
