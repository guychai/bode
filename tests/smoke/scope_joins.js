// A function that is a part of its caller's machine code, and makes a scope on one of two paths that meet again: behind that it has to find the variables around it on both.
'use strict';
const assert = require('node:assert');

const conditions = ['n & 1', 'n % 3 === 1', 'n > 6'];
const heads = ['{ b = 2 }, c', 'b, c', '[b] = [], c'];
const afters = ['say(n);', 'total += c; say(total);', 'total++; if (n & 2) { const e = total; later(() => e); } say(total);'];
const bodies = [
  (s) => `switch (n % 5) { case 3: say(); ${s} switch (n % 5) {} }`,
  (s) => `if (n % 5 === 3) { say(); ${s} }`,
  (s) => `say(); ${s} return total;`,
];

// Which path comes first depends on all of this. (`ops` keeps `say` from being as good as nothing.)
const program = (condition, head, after, body, rounds) => `
  let n = 0, total = 7, ops = 0;
  const log = [], say = (v) => { if (++ops > 5000) return; log.push(v); }, later = () => 0;
  function f(${head}) { ${body(`if (${condition}) { let d = c; later(() => d); } ${after}`)} }
  function* g() {}
  const h = () => 0;
  const calls = [() => f([1], n), () => [...g()], () => h, () => 0];
  for (; n < ${rounds}; n++) for (let i = 0; i < calls.length; i++) { try { say(calls[i]()); } catch (e) { say(e.message); } }
  return log;`;

// what the program has to note, without closures
function expected(after, body, rounds) {
  const log = [];
  let total = 7;
  for (let n = 0; n < rounds; n++) {
    let result;
    if (body === 2 || n % 5 === 3) {
      log.push(undefined);
      if (after === 0) log.push(n); else { total += after === 1 ? n : 1; log.push(total); }
      if (body === 2) result = total;
    }
    log.push(result, 'list', 'function', 0);
  }
  return log;
}

const plain = (v) => (typeof v === 'function' ? 'function' : Array.isArray(v) ? 'list' : v);
for (const rounds of [12, 400]) {
  for (let i = 0; i < 81; i++) {
    const [condition, head, after, body] = [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9) % 3, Math.floor(i / 27)];
    const log = new Function(program(conditions[condition], heads[head], afters[after], bodies[body], rounds))();
    assert.deepStrictEqual(log.map(plain), expected(after, body, rounds), `${conditions[condition]}; ${heads[head]}; ${afters[after]} ${body}`);
  }
}

// Closures of one function with different variables around them take turns, in a caller that is called often enough to get all of it into its own code, with the usual settings too.
const ways = [
  () => `let o = base; if (x & 2) o = 'a'; else if (x & 8) o = { q: x }; else if (x & 16) o = [x]; if (x & 1) { let y = x; keep(() => y); } step = (step + base) % 1000; return step + x;`,
  () => `switch (x & 7) { case 1: say(1); break; case 2: { let t = { x }; say(t.x); break; } case 3: { const y = x; keep(() => y); break; } case 4: { const t = [x]; say(t[0]); break; }
    case 5: { const y = x + 1; keep(() => y); } default: say(x); } step = (step + base) % 1000; return step;`,
  () => `if (x & 1) { let y = x; keep(() => y); } else if (x & 2) say(x); else if (x & 8) keep(null); step = (step + base) % 1000; if (step & 1) { const z = step; keep(() => z); } step++; return step + x;`,
  // (the last variables of a scope with many are in memory beside it)
  () => `switch (x & 3) { case 3: case 2: say(0); if (x & 1) { let y = x; none(() => y); } step += base; last += 1; step %= 1000; } return step + last % 7;`,
];
const turns = (body, rounds) => `
  const kept = [], keep = (f) => { kept.push(f); if (kept.length > 50) kept.length = 0; }, none = () => 0;
  let said = 0, sum = 0;
  const say = (v) => { said = (said + v) | 0; };
  const make = (base) => { let a = 1, b = 2, c = 3, d = 4, e = 5, last = 6, step = 1; const all = () => [a++, b++, c++, d++, e++]; return [(x) => { ${body} }, all]; };
  const thin = (base) => { let step = base; return (x) => { if (x & 2) { if (x & 1) { let y = x; none(() => y); } step = (step + 1) % 1000; } return step; }; };
  const [[f], [g], [h]] = [1, 20, 300].map(make), i = thin(1);
  for (let n = 0; n < ${rounds}; n++) sum = (sum * 31 + i(n) + f(n) + g(n >> 1) + h(n >> 2)) % 1000003;
  return [sum, said];`;

// the same in the order of the calls, but each by itself
function in_turn(way, rounds) {
  const steps = [1, 1, 1], lasts = [6, 6, 6], bases = [1, 20, 300];
  let said = 0, sum = 0, thin = 1;
  const say = (v) => { said = (said + v) | 0; };
  const one = (k, x) => {
    if (way === 0) { steps[k] = (steps[k] + bases[k]) % 1000; return steps[k] + x; }
    if (way === 1) {
      const c = x & 7;
      if (c === 1) say(1); else if (c === 2 || c === 4) say(x); else if (c !== 3) say(x);
      return steps[k] = (steps[k] + bases[k]) % 1000;
    }
    if (way === 2) { if (!(x & 1) && x & 2) say(x); steps[k] = (steps[k] + bases[k]) % 1000 + 1; return steps[k] + x; }
    if (x & 2) { steps[k] = (steps[k] + bases[k]) % 1000; lasts[k]++; }
    return steps[k] + lasts[k] % 7;
  };
  for (let n = 0; n < rounds; n++) {
    if (n & 2) thin = (thin + 1) % 1000;
    sum = (sum * 31 + thin + one(0, n) + one(1, n >> 1) + one(2, n >> 2)) % 1000003;
  }
  return [sum, said];
}
for (const [way, body] of ways.entries()) assert.deepStrictEqual(new Function(turns(body(), 100000))(), in_turn(way, 100000), `closures that take turns, ${way}`);

// The same with nothing but the three closures: one of these gave NaN, the other a number that could have been right.
const sums = (body, turn) => `
  const kept = [], keep = (f) => { kept.push(f); if (kept.length > 50) kept.length = 0; }, none = () => 0;
  let said = 0, sum = 0;
  const say = (v) => { said = (said + v) | 0; };
  const make = (base) => { let step = 1; return (x) => { ${body} }; };
  const [f, g, h] = [1, 20, 300].map(make);
  function run(n) { for (let i = 0; i < n; i++) { ${turn} } }
  for (let r = 0; r < 10; r++) run(20000);
  return sum;`;
assert.strictEqual(new Function(sums(`let o = base; if (x & 2) o = 'a'; else if (x & 8) o = { q: x }; if (x & 1) { let y = x; none(() => y); } step = (step + base) % 1000; return step + x;`,
  'sum = (sum * 31 + f(i) + g(i >> 1) + h(i >> 2)) % 1000003;'))(), 409231);
assert.strictEqual(new Function(sums('switch (x & 3) { case 3: case 2: say(0); if (x & 1) { let y = x; keep(() => y); } step += base; step %= 1000; } return step;',
  'sum = (sum * 31 + f(i)) % 1000003; sum = (sum * 31 + g(i >> 1)) % 1000003; sum = (sum * 31 + h(i >> 2)) % 1000003;'))(), 757432);
