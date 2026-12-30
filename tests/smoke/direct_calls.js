// Machine code calls closures that it knows at their door. What if the closure is another one, or dead, and its place has been taken; if the function gets
// other code; if `this`, the arguments or the kind of function are not the usual ones?
'use strict';
const assert = require('assert');
const { AsyncLocalStorage } = require('async_hooks');
const gc = global.gc || (() => { let a = []; for (let i = 0; i < 60; i++) a.push(new Array(2000).fill({ i })); });

// too large to become a part of the caller, with loops, so that there is a real call
const body = (what) => `{ let s = 0; for (let i = 0; i < 3; i++) { s += i; for (let j = 0; j < 2; j++) s ^= j; } ${what} }`;
const make = (args, what) => new Function('k', `return function f(${args}) ${body(what)}`);

// the closure dies, and others take its place
{
  const maker = make('a', 'return k * 1000 + a + s * 0');
  const other = make('a', 'return "other" + k + a');
  const call = (o, x) => { let r; for (let i = 0; i < 4; i++) r = o.f(x + i); return r; };
  for (let round = 0; round < 40; round++) {
    let o = { f: maker(round) };
    for (let i = 0; i < 60; i++) assert.strictEqual(call(o, i), round * 1000 + i + 3);
    o = null;
    if (round % 4 === 0) gc();
    const many = [];
    for (let i = 0; i < 50; i++) many.push({ f: (i & 1 ? maker : other)(i) });
    for (let i = 0; i < 50; i++) assert.strictEqual(call(many[i], 5), i & 1 ? i * 1000 + 8 : 'other' + i + 8);
  }
}

// a variable that gets another function, and one that is no function
{
  let f = make('a, b', 'return [k, a, b, arguments.length]')(1);
  const g = make('a, b', 'return [-k, a, b, arguments.length]')(2);
  const run = (n) => { let r; for (let i = 0; i < n; i++) r = f(i); return r; };
  assert.deepStrictEqual(run(5000), [1, 4999, undefined, 1]);
  const kept = f;
  f = g; assert.deepStrictEqual(run(3), [-2, 2, undefined, 1]);
  f = kept; assert.deepStrictEqual(run(3), [1, 2, undefined, 1]);
  f = Math.abs; assert.strictEqual(run(3), 2);
  f = 7; assert.throws(() => run(3), { name: 'TypeError', message: 'f is not a function' });
  f = undefined; assert.throws(() => run(3), TypeError);
  f = class {}; assert.throws(() => run(3), /cannot be invoked without 'new'/);
  f = new Proxy(g, {}); assert.deepStrictEqual(run(3), [-2, 2, undefined, 1]);
  f = g.bind(null, 'x'); assert.deepStrictEqual(run(3), [-2, 'x', 2, 2]);
}

// `this` of sloppy functions, arrow functions, getters and setters
{
  const sloppy = new Function(`return function () ${body('return this')}`)();
  const direct = (n) => { let r; for (let i = 0; i < n; i++) r = sloppy(); return r; };
  assert.strictEqual(direct(4000), globalThis);
  const on = (n, t) => { let r; for (let i = 0; i < n; i++) r = sloppy.call(t); return r; };
  assert.strictEqual(typeof on(4000, 5), 'object');
  assert.strictEqual(on(2, null), globalThis);
  class A {
    constructor() { this.x = 1; this.arrow = new Function('self', `return (a) => ${body('return self.x + a + s * 0')}`)(this); }
    get twice() { let s = 0; for (let i = 0; i < 2; i++) { s += this.x; for (let j = 0; j < 2; j++) s += 0; } return s; }
    set twice(v) { for (let i = 0; i < 2; i++) { for (let j = 0; j < 2; j++) this.x = v / 2; } }
    lexical() { const f = () => { let s = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) s += this.x; return [s, new.target]; }; let r; for (let i = 0; i < 3; i++) r = f(); return r; }
  }
  const a = new A();
  for (let i = 0; i < 4000; i++) { a.twice = i * 2; assert.strictEqual(a.twice, i * 2); assert.strictEqual(a.arrow(1), i + 1); }
  for (let i = 0; i < 1000; i++) assert.deepStrictEqual(a.lexical(), [a.x * 6, undefined]);
}

// more and fewer arguments, and a stack that ends
{
  const f = make('a, b, c', 'return "" + a + b + c + arguments.length')(0);
  const run = (n) => { let r = ''; for (let i = 0; i < n; i++) r = f() + f(1) + f(1, 2) + f(1, 2, 3) + f(1, 2, 3, 4); return r; };
  assert.strictEqual(run(3000), 'undefinedundefinedundefined01undefinedundefined112undefined212331234');
  let depth = 0;
  const down = (n) => { depth++; let s = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) s++; return n === 0 ? s : down(n - 1) + 1; };
  for (let i = 0; i < 300; i++) assert.strictEqual(down(20), 24);
  assert.throws(() => down(1e9), RangeError);
  assert.strictEqual(down(20), 24);
}

// the function gets other code, as what it relied on changes
{
  class P { get(k) { return k; } }
  const f = new Function('o', 'k', body('return o.get(k) + s * 0'));
  const run = (o, n) => { let r; for (let i = 0; i < n; i++) r = f(o, i); return r; };
  const p = new P();
  for (let round = 0; round < 12; round++) {
    assert.strictEqual(run(p, 3000), 2999 + round);
    P.prototype.get = ((add) => (k) => k + add)(round + 1);
    assert.strictEqual(run(p, 2), 2 + round);
    assert.strictEqual(run({ get: String }, 3), '20');
  }
}

// functions that had one closure when code was made for their callers, and get others with other variables around them: small ones, which become a part of the
// caller, and large ones
{
  const makers = [
    () => new Function('n', 'let count = 0; const step = n; const inner = () => step * 2; return { add() { return count += step; }, twice() { return inner(); }, get now() { return count; } }'),
    () => new Function('n', `let count = 0; const step = n; const inner = () => ${body('return step * 2 + s * 0')}; return { add() ${body('return count += step')}, twice() ${body('return inner()')}, get now() ${body('return count')} }`),
  ];
  for (const maker of makers) {
    const make = maker();
    const use = (o, n) => { let t = 0; for (let i = 0; i < n; i++) { o.add(); t += o.twice(); } return [t, o.now]; };
    const one = make(1);
    assert.deepStrictEqual(use(one, 5000), [10000, 5000]);
    const others = [];
    for (let k = 2; k < 12; k++) { const o = make(k); others.push(o); assert.deepStrictEqual(use(o, 50), [k * 100, k * 50]); }
    assert.deepStrictEqual(use(one, 10), [20, 5010]);
    for (let r = 0; r < 100; r++) for (const [i, o] of others.entries()) assert.deepStrictEqual(use(o, 5), [(i + 2) * 10, (i + 2) * (50 + (r + 1) * 5)]);
    assert.strictEqual(one.now, 5010);
  }
}

// a variable around the only closure of a function that is assigned again, and one that is read before it has a value
{
  const make = new Function(`let a = 1; function get() { return a; } function big() ${body('return a + s * 0')} function set(v) { a = v; }
    function early() { return late; } let r; try { early(); } catch (e) { r = e.name; } const late = 5; return { get, big, set, early, r }`);
  const o = make();
  const { get, big, set, early } = o;
  const run = (n) => { let t = 0; for (let i = 0; i < n; i++) t += get() + big() + early(); return t; };
  assert.strictEqual(o.r, 'ReferenceError');
  assert.strictEqual(run(5000), 35000);
  set(2); assert.strictEqual(run(10), 90);
  set('x'); assert.strictEqual(run(1), '0xx05');
  gc(); set(3); assert.strictEqual(run(10), 110);
}

// async functions with hooks that come later
{
  const f = new Function(`return async function (a) ${body('await null; return a + s * 0')}`)();
  const run = async (n) => { let r; for (let i = 0; i < n; i++) r = await f(i); return r; };
  (async () => {
    assert.strictEqual(await run(3000), 2999);
    const store = new AsyncLocalStorage();
    const seen = [];
    const hook = require('async_hooks').createHook({ init(id, type) { if (type === 'PROMISE') seen.push(id); } }).enable();
    assert.strictEqual(await store.run(5, async () => (await run(10)) + store.getStore()), 14);
    hook.disable();
    assert.ok(seen.length >= 20);
    console.log('done');
  })();
}

// the same function made a second time: in a module that is loaded twice, in contexts, and in workers that go on with a copied heap
{
  const vm = require('vm'), { Worker, isMainThread } = require('worker_threads');
  const code = `(function (n) { let own = n; function small() { return own; } function big() ${body('return own * 2 + s * 0')} return { small, big }; })`;
  const use = (o, n) => { let t = 0; for (let i = 0; i < n; i++) t += o.small() + o.big(); return t; };
  const script = new vm.Script(code);
  const first = script.runInThisContext()(1);
  assert.strictEqual(use(first, 5000), 15000);
  const more = [script.runInThisContext()(2), script.runInContext(vm.createContext())(3), script.runInNewContext()(4)];
  for (let r = 0; r < 300; r++) for (const [i, o] of more.entries()) assert.strictEqual(use(o, 5), (i + 2) * 15);
  assert.strictEqual(use(first, 10), 30);
  if (isMainThread) {
    let left = 3;
    for (let i = 0; i < 3; i++) new Worker(__filename, { execArgv: [] }).on('error', (e) => { throw e; }).on('exit', (c) => { assert.strictEqual(c, 0); if (--left === 0) console.log('workers done'); });
  }
}

// ... and after a startup snapshot, where the closure that was the only one is there, and one that had died
if (require('worker_threads').isMainThread) {
  const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'direct-'));
  const program = `const make = new Function('n', ${JSON.stringify(`let own = n; function small() { return own; } function big() ${body('return own * 2 + s * 0')} return { small, big };`)});
    const one = make(1); let dead = make(9);
    const use = (o, n) => { let t = 0; for (let i = 0; i < n; i++) t += o.small() + o.big(); return t; };
    if (use(one, 5000) !== 15000 || use(dead, 5000) !== 135000) throw new Error('before');
    dead = null;
    require('v8').startupSnapshot.setDeserializeMainFunction(() => {
      const out = [use(one, 5000)], more = [];
      for (let k = 2; k < 30; k++) more.push(make(k));
      for (let r = 0; r < 200; r++) for (const [i, o] of more.entries()) if (use(o, 5) !== (i + 2) * 15) throw new Error('wrong ' + i);
      console.log([...out, use(one, 10)].join());
    });`;
  fs.writeFileSync(path.join(dir, 'a.js'), program);
  const run = (...args) => { const r = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
  try {
    run('--snapshot-blob', 's.blob', '--build-snapshot', 'a.js');
    assert.strictEqual(run('--snapshot-blob', 's.blob'), '15000,30\n');
  } finally { fs.rmSync(dir, { recursive: true }); }
}
