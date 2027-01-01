// Results of shared machine code that are still to get a register of their own, while all of them hold something else. Until January 2027 `match`, `exec` and `reverse`
// gave something wrong then: to put away a BigInt, a match or another value of uncertain type overwrote the result.
'use strict';
const COUNTS = [12, 13, 14, 15, 16, 20, 30], ROUNDS = 1200;
const big = Array.from({ length: 32 }, (_, i) => BigInt(i * 3)), mixed = [1, 'a', null, big, 2.5, undefined, true, 7n, Symbol.iterator, {}];
const kinds = { bigints: (i) => `big[${i}]`, sums: (i) => `big[${i}] + 1n`, matches: (i) => `text.match(/${'bcd'[i % 3]}/)`, mixed: (i) => `mixed[(z + ${i}) % 10]`, numbers: (i) => `z * ${i} + 0.5` };
// what is done while they are alive, and a text that says what came of it
const uses = {
  match: ['text.match(/c/)', 'typeof hit === "object" ? hit.index + hit[0] : hit'],
  exec: ['/d/.exec(text)', 'typeof hit === "object" ? hit.index + hit[0] : hit'],
  none: ['text.match(/x/)', 'String(hit)'],
  reverse: ['[z, 5, big, "x"].reverse()', 'hit[0] + (hit[1] === big) + hit[2] + (hit[3] === z)'],
  matchAll: ['(() => { let t = ""; for (const m of text.matchAll(/[bd]/g)) t += m.index + m[0]; return t; })()', 'hit'],
  steps: ['0; let t = ""; for (const m of text.matchAll(/[bd]/g)) t += m.index + m[0]', 't'],
  split: ['text.split("b")', 'hit.join("+")'],
  replace: ['text.replace(/c/, () => "-")', 'hit'],
  replaceAll: ['text.replaceAll("b", (m) => m + z % 2)', 'hit'],
};
let wrong = 0, programs = 0;
for (const [kind, value] of Object.entries(kinds)) for (const [use, [make, tell]] of Object.entries(uses)) {
  const seen = new Set();
  for (const n of COUNTS) {
    const names = Array.from({ length: n }, (_, i) => `a${i}`);
    const body = `${names.map((a, i) => `const ${a} = ${value(i)};`).join(' ')} const hit = ${make}; const said = ${tell}; return said + [${names.join(', ')}].length;`;
    const f = new Function('text', 'big', 'mixed', 'z', body), plain = new Function('text', 'big', 'mixed', 'z', `${body} // never hot`);
    const want = [plain('abcd', big, mixed, 0), plain('abcd', big, mixed, 1)];
    programs++;
    for (let z = 0; z < ROUNDS; z++) {
      let have;
      try { have = f('abcd', big, mixed, z & 1); } catch (e) { have = e.message; }
      if (have !== want[z & 1]) { wrong++; console.log(kind, n, use, 'round', z, have, 'instead of', want[z & 1]); break; }
    }
    seen.add(want[1].slice(0, -2));
  }
  if (kind === 'bigints') console.log(use, [...seen].join(' '));
}
console.log(programs, 'programs', wrong, 'wrong');
