// What programs put on Array, RegExp, Promise, Object and their prototypes once code is hot: things that nobody asked for change nothing, the hooks that the language
// asks for change it at once, and what was read and not there before is found from then on.
'use strict';
const vm = require('vm');
const HOT = 3000;
const out = [];
const say = (name, v) => out.push(`${name}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

// each kind of work, in a context of its own: `work` gives a text that tells what was found
const works = {
  map: '(i) => { const r = [i, 1].map((x) => x + 1); return r.length + "," + (r.constructor === Array) + "," + r[0]; }',
  concat: '(i) => { const r = [i].concat([1, 2]); return r.length + "," + (r.constructor === Array); }',
  spread: '(i) => { const r = [...[i, 2, 3]]; return r.length + "," + r[1]; }',
  forOf: '(i) => { let s = 0; for (const x of [i, 1, 2]) s += x; return String(s); }',
  hole: '(i) => { const a = [i, , 2]; return String(a[1]) + a.length; }',
  test: '(i) => String(/a(b)?/.test("ab" + i))',
  replace: '(i) => ("ab" + i).replace(/b/g, "c")',
  split: '(i) => ("a,b" + i).split(/,/).join("|")',
  absent: '(i) => String([i].nothing) + String(Array.nothing) + String(/x/.nothing) + String({}.nothing)',
  typeText: '(i) => Object.prototype.toString.call([i]) + String([i, 1]) + String(Array).length',
  keys: '(i) => Object.keys({ a: i, b: 1 }).join() + Array.isArray([]) + Array.from([i, 1]).length',
};
// what is given or changed, in an order in which each stays for those after it
const changes = {
  'nothing asked for on constructors': 'Array.extra = 1; RegExp.extra = 1; Promise.extra = 1; Object.extra = 1; Array.other = () => 2',
  'toString of constructors': 'for (const f of [Array, RegExp, Promise, Object, Function, String]) f.toString = function () { return "text of " + this.name; }',
  'nothing asked for on prototypes': 'Array.prototype.extra = 1; RegExp.prototype.extra = 1; Promise.prototype.extra = 1; for (const p of [Array, RegExp, Promise]) Object.defineProperty(p.prototype, "hidden", { get() { throw 1; }, configurable: true })',
  'and taken away': 'delete Array.prototype.extra; delete RegExp.prototype.extra; delete Promise.prototype.extra; delete Array.extra; delete RegExp.extra; delete Promise.extra; delete Object.extra',
  'what was not there': 'Array.nothing = 5; RegExp.prototype.nothing = 6; Array.prototype.nothing = 7',
  'and on Object.prototype': 'delete Array.prototype.nothing; delete RegExp.prototype.nothing; Object.prototype.nothing = 8',
  'an index': 'Array.prototype[1] = "one"',
  'the same on Object.prototype': 'delete Array.prototype[1]; Object.prototype[1] = "uno"',
  'toString of arrays': 'delete Object.prototype[1]; Array.prototype.toString = () => "list"',
  species: 'class L extends Array {}; Object.defineProperty(Array, Symbol.species, { get: () => L, configurable: true })',
  'constructor of arrays': 'delete Array[Symbol.species]; Array.prototype.constructor = { [Symbol.species]: class M extends Array {} }',
  'exec of expressions': 'const exec = RegExp.prototype.exec; let n = 0; RegExp.prototype.exec = function (s) { n++; const r = exec.call(this, s); return n % 2 ? r : null; }',
  'iterator of arrays': 'const it = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function* () { yield 40; yield* it.call(this); }',
  'next of iterators': 'const P = Object.getPrototypeOf([][Symbol.iterator] ? it.call([]) : 0), next = P.next; P.next = function () { const r = next.call(this); return r.done ? r : { done: false, value: 9 }; }',
  'a tag': 'Object.prototype[Symbol.toStringTag] = "Tagged"',
};
for (const warm of [false, true]) {
  for (const [name, code] of Object.entries(works)) {
    const c = vm.createContext({});
    vm.runInContext(`var work = ${code}; var hot = (n) => { let r; for (let i = 0; i < n; i++) r = work(i & 7); return r; }`, c);
    let last = c.hot(warm ? HOT : 1);
    const seen = [last];
    for (const [what, change] of Object.entries(changes)) {
      vm.runInContext(change, c);
      let r;
      try { r = [c.hot(1), c.hot(warm ? HOT / 10 : 2), c.hot(1)].join(' '); } catch (e) { r = `throws ${e && e.name}`; }
      if (r !== last && r !== `${last} ${last} ${last}`) seen.push(`${what} -> ${r}`);
      last = r;
    }
    say(`${warm ? 'hot' : 'cold'} ${name}`, seen.join('\n    '));
  }
}

// the same names asked of one object and given to another; and the other way round
{
  class A { a() { return 1; } } class B extends A { b() { return 2; } } class C extends B {}
  const ask = (o) => (o.late === undefined ? 0 : o.late) + o.a() + o.b();
  const c = new C(), b = new B(); let s = 0;
  for (let i = 0; i < HOT; i++) s += ask(c);
  Math.late = 100; Array.late = 100; s += ask(c); say('given to others', s);
  for (let i = 0; i < HOT; i++) s += ask(b);
  A.prototype.late = 10; s += ask(c) + ask(b); say('given above', s);
  B.prototype.late = 20; s += ask(c) + ask(b); say('given between', s);
  delete B.prototype.late; s += ask(c) + ask(b); say('taken away', s);
  B.prototype.a = () => 1000; s += ask(c) + ask(b); say('in the way', s);
  Object.setPrototypeOf(B.prototype, { a: () => 5, late: 7 }); delete B.prototype.a; s += ask(c); say('another above', s);
}
// a method that is a constant in hot code, on an object that is given others, and then this one
{
  const lib = { one: () => 1, two: () => 2 };
  const use = () => lib.one() + lib.two() + (lib.three ? lib.three() : 0);
  let s = 0; for (let i = 0; i < HOT; i++) s += use();
  lib.four = () => 4; s += use(); say('library, another', s);
  lib.three = () => 3; s += use(); say('library, the one', s);
  lib.one = () => 100; s += use(); say('library, changed', s);
  delete lib.two; try { use(); } catch (e) { say('library, gone', e.name); }
}
// what `Object.create()` is given may get and lose what it likes, a new one each time or always the same
{
  const push = (tw) => { tw.ids = Object.create(tw.ids); }, pop = (tw) => { tw.ids = Object.getPrototypeOf(tw.ids); };
  let s = 0; const tw = { ids: Object.create(null) }; tw.ids.root = 1;
  for (let i = 0; i < 20000; i++) { push(tw); tw.ids[i & 15] = i; if (i % 3000 === 0) tw.ids.zz = 5; push(tw); s += tw.ids[i & 15] + (tw.ids.zz ?? 0) + tw.ids.root; pop(tw); if (i % 7) pop(tw); if (i % 3500 === 0) tw.ids[i] = 1; }
  // one prototype, always the same, that gets and loses things
  const P = { a: 1 }; const mk = (i) => { const o = Object.create(P); o.x = i; return o; };
  for (let i = 0; i < 12000; i++) { const o = mk(i); s += o.x + o.a + (o.later ?? 0) + (o[3] ?? 0) + (o[Symbol.toPrimitive] ? 1 : 0); if (i === 7000) P[3] = 10; if (i === 8000) P.later = 7; if (i === 9000) delete P.later; if (i === 10000) P.a = 2; if (i === 11000) Object.defineProperty(P, 'x', { set() { s++; }, get() { return 3; } }); }
  say('Object.create', s);
}
// promises: `then`, `constructor` and `resolve`, once `await` and `then` are hot
(async () => {
  const wait = async (n) => { let s = 0; for (let i = 0; i < n; i++) s += await Promise.resolve(i & 3).then((x) => x + 1); return s; };
  say('promises', await wait(HOT));
  Promise.extra = 1; Promise.prototype.more = 2; Promise.toString = () => 'P'; say('promises, given', await wait(100));
  const then = Promise.prototype.then; let calls = 0;
  Promise.prototype.then = function (a, b) { calls++; return then.call(this, a, b); };
  const r = await wait(10); say('promises, then', `${r} ${calls > 0}`);
  Promise.prototype.then = then;
  const resolve = Promise.resolve; let asked = 0;
  Promise.resolve = function (v) { asked++; return resolve.call(this, v); };
  say('promises, resolve', `${await wait(10)} ${asked}`);
  Promise.resolve = resolve;
  let species = 0; Object.defineProperty(Promise, Symbol.species, { get() { species++; return Promise; }, configurable: true });
  say('promises, species', `${await wait(10)} ${species}`);
  console.log(out.join('\n'));
})();
