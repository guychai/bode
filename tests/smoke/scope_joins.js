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
