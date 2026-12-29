// The order in which elements are compared, which shows with functions that are not consistent: `toSorted` looks for parts in order in arrays of any length, `sort` from
// 8 elements on. Often enough for machine code too.
const assert = require('assert');
const run = (method, list) => { const told = [], out = list.slice()[method]((a, b) => { told.push(`${a},${b}`); return a - b; }); return `${told.join(' ')} = ${out.map(String).join()}`; };
const cases = [
  ['sort', [1, 2, 'c', 0.5, 4], '2,1 c,2 0.5,2 0.5,1 4,2 4,c = 0.5,1,2,c,4'],
  ['toSorted', [1, 2, 'c', 0.5, 4], '2,1 c,2 0.5,c 4,0.5 = 1,2,c,0.5,4'],
  ['sort', [3, 2, 1], '2,3 1,3 1,2 = 1,2,3'],
  ['toSorted', [3, 2, 1], '2,3 1,2 = 1,2,3'],
  ['toSorted', [3, undefined, 1, 2], '1,3 2,1 2,3 2,1 = 1,2,3,undefined'],
  ['sort', [8, 7, 6, 5, 4, 3, 2, 1], '7,8 6,7 5,6 4,5 3,4 2,3 1,2 = 1,2,3,4,5,6,7,8'],
  ['toSorted', [1], ' = 1'],
];
for (let i = 0; i < 400; i++) for (const [method, list, all] of cases) assert.strictEqual(run(method, list), all);
