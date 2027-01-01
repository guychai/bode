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
// small enough to become a part of who calls it: with a variable of its own that it empties, with one that it leaves, and with one of the caller's
const inner = (i) => { let x = note(make(i)); const n = use(x); x = null; return n; };
const leaves = (i) => { const x = note(make(i)); const y = x.big; return use(x) + y.length - 2; };
const takes = (x, y) => { const n = use(x); x = y; return n; };
const plain = (i) => { let k = i; k = k + 1; return k - 1; };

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
  async 'variable of a small function'(i) { const n = inner(i); await gate(); return n; },
  async 'left in a small function'(i) { const n = leaves(i); await gate(); return n; },
  async 'handed to a small function'(i) { let x = note(make(i)); const n = takes(x, i); x = null; await gate(); return n; },
  async 'then a small function'(i) { let x = note(make(i)); let n = use(x); x = null; n += plain(i) - i; await gate(); return n; },
  async 'operands'(i) { const n = Math.max(use(note(make(i))), use(note(make(i))), 1); await gate(); return n; },
  async 'operands that stay'(i) { let x = note(make(i)); const n = use(x); const all = [n, (x = null, 0), await gate()]; return all[0]; },
  async 'after a throw'(i) { let x = note(make(i)); let n = 0; try { n = use(x); if (i % 2) throw 1; } catch { n += 2; } x = null; await gate(); return n; },
  async 'the error of a catch block'(i) { let n = 0; try { throw note(make(i)); } catch (e) { n = use(e); } await gate(); return n; },
  async 'a part of the error'(i) { let n = 0; try { throw { part: note(make(i)) }; } catch ({ part }) { n = use(part); } await gate(); return n; },
  async 'next round after an error'(i) { let n = 0; for (let k = 0; k < 2; k++) { if (k) await gate(); try { throw note(make(i)); } catch (e) { n += use(e); if (k === 0) continue; break; } } await gate(); return n; },
  async 'out of two blocks'(i) { let n = 0; out: { try { throw note(make(i)); } catch (e) { try { n = use(e); break out; } finally { n++; } } } await gate(); return n; },
  async 'an error in an error'(i) { let n = 0; try { throw note(make(i)); } catch (e) { try { throw note(make(i)); } catch (f) { n = use(e) + use(f); } } await gate(); return n; },
  async 'kept by a function'(i) { let n = 0, f; try { throw note(make(i)); } catch (e) { f = () => e; n = use(f()); } f = null; await gate(); return n; },
  async 'after one that was refused'(i) { let x = note(make(i)); let n = use(x); try { await Promise.reject(1); } catch (e) { n += e; } x = null; await gate(); return n; },
};

// the same with `yield`: what waits is the generator
const yields = {
  *'yield'(i) { let x = note(make(i)); const n = use(x); x = null; yield n; yield n + 1; return n; },
  *'yield after an error'(i) { let n = 0; try { throw note(make(i)); } catch (e) { n = use(e); } yield n; yield n; },
  *'yield in a loop'(i) { for (let k = 0; k < 3; k++) { let x = note(make(i)); const n = use(x); x = 0; yield n; } },
  *'yield of a small function'(i) { const n = inner(i) + leaves(i); yield n; yield n; },
  *'yield*'(i) { let x = note(make(i)); const n = use(x); x = null; yield* [n, n]; },
};
// left at the first `yield` by `return` and by `throw`, and waiting at another one then
const left = {
  *'left by return'(i) { let x = note(make(i)); const n = use(x); try { yield 0; } finally { x = null; yield n; } },
  *'left by throw'(i) { let x = note(make(i)); let n = use(x); try { yield 0; } catch (e) { n += e; } x = null; yield n; yield n; },
  *'over by return'(i) { const x = note(make(i)); yield use(x); yield use(x); },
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
  for (const [name, f] of Object.entries(left)) {
    const all = [];
    refs = [];
    let sum = 0;
    for (let i = 0; i < ROUNDS; i++) { const g = f(i); g.next(); sum += (name === 'left by throw' ? g.throw(1) : g.return(7)).value; all.push(g); }
    await collect();
    const kept = alive();
    for (const g of all) for (const v of g) sum += v;
    say(name, kept, sum);
  }
  // `for await` waits for what comes next while its variables are empty
  {
    const all = [];
    refs = [];
    const from = async function* (i) { yield i; await gate(); yield 1; };
    const loop = async (i) => { let n = 0, x = note(make(i)); for await (const v of from(i)) { n += v; if (x) n += use(x); x = null; } return n; };
    for (let i = 0; i < ROUNDS; i++) { all.push(loop(i)); if (i % 8 === 0) await null; }
    await collect();
    const kept = alive();
    for (const go of open) go();
    open = [];
    say('for await', kept, (await Promise.all(all)).reduce((a, b) => a + b, 0));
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
