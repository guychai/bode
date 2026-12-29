// `indexOf` and `includes` find null, undefined and booleans that machine code put into an array, whatever else came from the same place before.
const { strictEqual } = require('assert');

const lists = {
  null: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? { i } : null); return r; },
  undefined: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? { i } : undefined); return r; },
  texts: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? 's' + i : null); return r; },
  numbers: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? i : null); return r; },
  booleans: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? { i } : n % 2 === 0); return r; },
  both: (n) => { const r = []; for (let i = 0; i < n; i++) r.push(i % 3 ? { i } : n % 2 === 0 ? null : false); return r; },
  stored: (n) => { const r = []; for (let i = 0; i < n; i++) r[i] = i % 3 ? { i } : null; return r; },
  literals: (n) => { let r; for (let i = 0; i < n; i++) r = [n % 3 ? null : { i }, i]; return r; },
};
for (const name in lists) {
  const make = lists[name];
  let lost = 0, missed = 0, false_ones = 0;
  for (let i = 0; i < 12000; i++) {
    const list = make(i % 5 + 1);
    if (list.indexOf(list[0]) !== 0) lost++;
    if (!list.includes(list[0])) missed++;
    if (list.includes(true) !== (list[0] === true) || list.includes(undefined) !== (list[0] === undefined)) false_ones++;
  }
  strictEqual(`${name}: ${lost} ${missed} ${false_ones}`, `${name}: 0 0 0`);
}

// holes end the quick search, but not the search
const holes = [1, , null, , undefined];
for (let i = 0; i < 3000; i++) {
  strictEqual(holes.indexOf(undefined), 4);
  strictEqual(holes.includes(undefined), true);
  strictEqual(holes.indexOf(null), 2);
  strictEqual(holes.indexOf(false), -1);
}
