'use strict';
// A function that waits at `await` or `yield` keeps what its variables hold, and nothing that they held before: `x = null; await …` lets the object go, also once the
// function is machine code, where a value that nobody reads is not written anywhere. Prints for each function how many of its rounds kept the object.
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');
const turn = () => new Promise((done) => setImmediate(done));

let refs = [], open = [];
const note = (o) => { refs.push(new WeakRef(o)); return o; };
const gate = () => new Promise((done) => { open.push(done); });
const make = (i) => ({ i, big: [i, i + 1] });
const use = (o) => o.i + o.big.length;

const waits = {
  async 'set to null'(i) { let x = note(make(i)); const n = use(x); x = null; await gate(); return n; },
  async 'set to a number'(i) { let x = note(make(i)), n = use(x); x = 5; await gate(); return n; },
  async 'set to undefined twice'(i) { let x = note(make(i)), y = note(make(i)); const n = use(x) + use(y); x = undefined; y = undefined; await gate(); await gate(); return n; },
  async 'a parameter'(i, x = note(make(i))) { const n = use(x); x = null; await gate(); return n; },
  async 'only on one way'(i) { let x = note(make(i)); const n = use(x); if (n > 0) x = null; else x = undefined; await gate(); return n; },
  async 'another object, read at once'(i) { let x = note(make(i)); let n = use(x); x = make(i + 1); n += use(x); await gate(); return n; },
  async 'in a loop'(i) { let n = 0; for (let k = 0; k < 2; k++) { let x = note(make(i)); n += use(x); x = null; await gate(); } return n; },
  async 'with a type that changes'(i) { let x = note(make(i)); let n = use(x); x = null; n += (i % 3 === 0 ? 1 : i % 3 === 1 ? 'a' : 1.5).toString().length; await gate(); return n; },
  async 'after try'(i) { let x = note(make(i)); let n = 0; try { n = use(x); } finally { n++; } x = null; await gate(); return n; },
  async 'after a call that takes time'(i) { let x = note(make(i)); const n = use(x); x = null; [3, 1, 2].sort((a, b) => a - b); await gate(); return n; },
};

// the same with `yield`: what waits is the generator
const yields = {
  *'yield'(i) { let x = note(make(i)); const n = use(x); x = null; yield n; yield n + 1; return n; },
  *'yield in a loop'(i) { for (let k = 0; k < 3; k++) { let x = note(make(i)); const n = use(x); x = 0; yield n; } },
  *'yield*'(i) { let x = note(make(i)); const n = use(x); x = null; yield* [n, n]; },
};
const asyncs = {
  async *'yield of an async generator'(i) { let x = note(make(i)); const n = use(x); x = null; yield n; yield n; },
  async *'await in an async generator'(i) { let x = note(make(i)); const n = use(x); x = null; await gate(); yield n; },
};

const say = (name, kept, sum) => console.log(name.padEnd(30), kept, sum);
const alive = () => refs.reduce((n, r) => n + (r.deref() !== undefined ? 1 : 0), 0);
const collect = async () => { await turn(); gc(); await turn(); gc(); await turn(); };
// so many wait at the same time, each in its own frame
const ROUNDS = 400;

(async () => {
  for (const [name, f] of Object.entries(waits)) {
    const all = [];
    refs = [];
    for (let i = 0; i < ROUNDS; i++) { all.push(f(i)); if (i % 8 === 0) await null; }
    await collect();
    const kept = alive();
    while (open.length > 0) { const now = open; open = []; for (const go of now) go(); await turn(); }
    say(name, kept, (await Promise.all(all)).reduce((a, b) => a + b, 0));
  }
  for (const [name, f] of Object.entries(yields)) {
    const all = [];
    refs = [];
    let sum = 0;
    for (let i = 0; i < ROUNDS; i++) { const g = f(i); sum += g.next().value; all.push(g); }
    await collect();
    const kept = alive();
    for (const g of all) for (const v of g) sum += v;
    say(name, kept, sum);
  }
  for (const [name, f] of Object.entries(asyncs)) {
    const all = [], first = [];
    refs = [];
    for (let i = 0; i < ROUNDS; i++) { const g = f(i); first.push(g.next()); all.push(g); if (i % 8 === 0) await null; }
    await collect();
    const kept = alive();
    for (const go of open) go();
    open = [];
    let sum = 0;
    for (const { value } of await Promise.all(first)) sum += value;
    for (const g of all) for await (const v of g) sum += v;
    say(name, kept, sum);
  }
})();
