// Built-ins and prototypes that change in one context, before and after hot code of another one relies on them. What nobody else looked at is nothing to the others, what
// they did look at is (src/epochs.blood).
const { strictEqual, deepStrictEqual } = require('assert'), vm = require('vm');
const HOT = 1500;
const parts = `({ Object, Array, Promise, Function, Map, Math, String, Symbol, global: globalThis,
  Class: class Base { say() { return 'base'; } get size() { return 1; } }, list: [1, 2, 3], plain: { a: 1 }, holes: [1, , 3], map: new Map([[1, 2]]),
  run: (text) => (0, eval)(text) })`;
const realm = () => vm.runInContext(parts, vm.createContext({}));
const here = (0, eval)(parts);
const reads = `({
  say: (r, o) => o.say(), size: (r, o) => o.size, none: (r, o) => o.nothing, some: (r) => r.plain.extra, called: (r) => r.list.join('-'), mapped: (r) => r.list.map((x) => x + 1).length,
  hole: (r) => r.holes[1], spread: (r) => [...r.list].length, looped: (r) => { let s = ''; for (const x of r.map) s += x; return s; }, names: (r) => { let s = ''; for (const k in r.plain) s += k; return s; },
  tag: (r) => Reflect.apply(Object.prototype.toString, r.plain, []), text: (r) => \`\${r.plain}\`, set: (r) => { const o = r.Object.create(r.plain); o.mine = 1; return Object.keys(o).length; },
  has: (r) => 'extra' in r.plain, prim: (r) => r.word('ab'), fn: (r) => r.Class.call.length, math: (r) => r.floor(1.5),
})`;
const changes = {
  say: (r, by) => { by.set(r.Class.prototype, 'say', () => 'other'); return 'other'; },
  size: (r, by) => { by.get(r.Class.prototype, 'size', () => 2); return 2; },
  none: (r, by) => { by.set(r.Object.prototype, 'nothing', 'found'); return 'found'; },
  some: (r, by) => { by.move(r.plain, { extra: 5 }); return 5; },
  called: (r, by) => { by.set(r.Array.prototype, 'join', () => 'joined'); return 'joined'; },
  mapped: (r, by) => { by.set(r.Array.prototype, 'map', () => [1, 2, 3, 4, 5]); return 5; },
  hole: (r, by) => { by.set(r.Array.prototype, 1, 'filled'); return 'filled'; },
  spread: (r, by) => { by.set(r.Array.prototype, Symbol.iterator, () => [1][Symbol.iterator]()); return 1; },
  looped: (r, by) => { by.set(Object.getPrototypeOf(r.map[Symbol.iterator]()), 'next', () => ({ done: true })); return ''; },
  names: (r, by) => { by.set(r.Object.prototype, 'more', 1); return 'amore'; },
  tag: (r, by) => { by.set(r.Object.prototype, Symbol.toStringTag, 'Tagged'); return '[object Tagged]'; },
  text: (r, by) => { by.set(r.Object.prototype, 'toString', () => 'texted'); return 'texted'; },
  set: (r, by) => { by.get(r.Object.prototype, 'mine', () => 1); return 0; },
  has: (r, by) => { by.set(r.Object.prototype, 'extra', 1); return true; },
  prim: (r, by) => { by.set(r.String.prototype, 'toUpperCase', () => 'up'); return 'up'; },
  fn: (r, by) => { by.set(r.Function.prototype, 'call', { length: 9 }); return 9; },
  math: (r, by) => { by.set(r.global, 'Math', { floor: () => 77 }); return 77; },
};
// who makes the change: code of any realm
const changer = `({ set(o, k, v) { Object.defineProperty(o, k, { value: v, writable: true, enumerable: k === 'more', configurable: true }); }, get(o, k, get) { Object.defineProperty(o, k, { get, configurable: true }); },
  move(o, p) { Object.setPrototypeOf(o, p); }, drop(o, k) { delete o[k]; } })`;
const own = `globalThis.word = (s) => s.toUpperCase(); globalThis.floor = (x) => Math.floor(x); [word, floor]`;
const dress = (r) => { [r.word, r.floor] = r.run(own); r.read = r.run(reads); r.by = r.run(changer); r.it = new r.Class(); return r; };
const others = [];
for (let i = 0; i < 12; i++) others.push(dress(realm()));
const before = { say: 'base', size: 1, none: undefined, some: undefined, called: '1-2-3', mapped: 3, hole: undefined, spread: 3, looped: '1,2', names: 'a', tag: '[object Object]', text: '[object Object]',
  set: 1, has: false, prim: 'AB', fn: 1, math: 1 };
const main = { read: (0, eval)(reads), by: (0, eval)(changer), run: (0, eval) };
let round = 0;
for (const name in changes) {
  const target = dress(realm()), others3 = [main, others[round % 12], target, others[(round + 7) % 12]], by = others3[round++ % 4].by;
  // (each reader is a function of its own, so that it only sees this realm)
  const own = others3.map((r) => r.run(reads)[name]);
  for (const f of own) for (let i = 0; i < HOT; i++) strictEqual(f(target, target.it), before[name], `${name}, before`);
  // a realm that nobody looked at, and one that only looks at itself
  const apart = dress(realm()), wanted = changes[name](apart, apart.by);
  for (const f of own) for (let i = 0; i < 50; i++) strictEqual(f(target, target.it), before[name], `${name}, another one changed`);
  for (const f of own) for (let i = 0; i < 50; i++) strictEqual(f(apart, apart.it), wanted, `${name}, the one that changed`);
  strictEqual(changes[name](target, by), wanted);
  for (const f of own) for (let i = 0; i < HOT; i++) strictEqual(f(target, target.it), wanted, `${name}, after`);
  // the program's own code is as it was
  strictEqual([1, 2].join('-') + `${{}}` + [...[1, 2]].length + 'a'.toUpperCase() + Math.floor(2.5), '1-2[object Object]2A2');
}

// an object of the program whose prototypes are another context's, and go to a third one
{
  const [a, b] = [realm(), realm()], mine = [], read = (o) => o.word, call = (o) => o.go();
  a.Object.prototype.word = 'a'; a.Object.prototype.go = () => 'go a';
  for (let i = 0; i < 4; i++) mine.push(Object.setPrototypeOf({ i }, a.plain));
  for (let i = 0; i < HOT; i++) strictEqual(read(mine[i & 3]) + call(mine[i & 3]), 'ago a');
  b.Object.prototype.word = 'b'; b.Object.prototype.go = () => 'go b';
  for (let i = 0; i < HOT; i++) strictEqual(read(mine[i & 3]) + call(mine[i & 3]), 'ago a');
  Object.setPrototypeOf(a.plain, b.plain);
  for (let i = 0; i < HOT; i++) strictEqual(read(mine[i & 3]) + call(mine[i & 3]), 'bgo b');
  b.run('Object.prototype.word = "c"; Object.prototype.go = () => "go c"');
  for (let i = 0; i < HOT; i++) strictEqual(read(mine[i & 3]) + call(mine[i & 3]), 'cgo c');
  // taken away and put back: such a name is not remembered after a while, also not by those who asked for it before
  const late = b.run('(o) => o.word');
  for (let k = 0; k < 8; k++) {
    for (let i = 0; i < 200; i++) strictEqual(read(mine[i & 3]) + late(mine[i & 3]), 'cc');
    delete b.Object.prototype.word;
    for (let i = 0; i < 200; i++) strictEqual(read(mine[i & 3]), undefined);
    b.Object.prototype.word = 'c';
  }
  const asked = realm(), first = asked.run('(o) => o.word'), child = asked.run('Object.create({ __proto__: { word: 1 } })');
  for (let i = 0; i < HOT; i++) strictEqual(first(child), 1);
  for (let k = 0; k < 5; k++) { const c = realm(); c.Object.prototype.word = k; for (let i = 0; i < 100; i++) read(c.plain); delete c.Object.prototype.word; strictEqual(read(c.plain), undefined); }
  const near = Object.getPrototypeOf(child), far = Object.getPrototypeOf(near);
  near.word = 2;
  for (let i = 0; i < 100; i++) strictEqual(first(child), 2);
  delete near.word;
  for (let i = 0; i < 100; i++) strictEqual(first(child), 1);
  delete far.word;
  for (let i = 0; i < 100; i++) strictEqual(first(child), undefined);
}

// contexts that die, and new ones in their places
const gc = globalThis.gc ?? (() => {});
const say = (o) => o.say() + o.tail, sum = (l) => { let s = 0; for (const x of l) s += x; return s + l.at(0); };
for (let k = 0; k < 60; k++) {
  const r = realm();
  r.Object.prototype.tail = k;
  if (k % 3 === 0) r.Class.prototype.say = () => 'n' + k;
  const o = new r.Class(), l = r.Array.of(1, 2, k);
  for (let i = 0; i < 60; i++) { strictEqual(say(o), (k % 3 === 0 ? 'n' + k : 'base') + k); strictEqual(sum(l), 4 + k); }
  if (k % 2 === 0) r.Array.prototype.at = () => 1000;
  strictEqual(sum(l), k % 2 === 0 ? 1003 + k : 4 + k);
  if (k % 20 === 19) gc();
}

// functions of contexts and of scripts that are gone, which hot code of the program had made a part of itself, and others that get their numbers
{
  const call = (f, i) => f(i) + 1, twice = (f, i) => call(f, i) + call(f, i), kinds = [(k) => `(i) => i + ${k}`, (k) => `(i) => { const g = (x) => x * ${k}; return g(i) - 1; }`, (k) => `(function (i) { return this === undefined ? ${k} : i; })`,
    (k) => `{ class C { constructor(i) { this.i = i; } get() { return this.i + ${k}; } } (i) => new C(i).get(); }`];
  const wants = [(i, k) => i + k, (i, k) => i * k - 1, (i) => i, (i, k) => i + k];
  for (let k = 0; k < 160; k++) {
    const n = k & 3, text = kinds[n](k), f = k % 5 ? vm.runInNewContext(text) : vm.runInThisContext(text), rounds = k < 4 ? HOT : 120;
    for (let i = 0; i < rounds; i++) strictEqual(twice(f, i), 2 * (wants[n](i, k) + 1), `function ${k}`);
    if (k % 16 === 15) gc();
  }
}

// for…in with names of prototypes: the list that hot loops share is of the realm at work, whoever changes the prototype and wherever the object is from.
{
  const names = '(o) => { let s = ""; for (const k in o) s += k + " "; return s; }', near = eval(names);
  const c = vm.createContext({}), far = vm.runInContext(names, c), make = (run) => run('(() => { function Old(i) { this.i = i; } Old.prototype.up = function () {}; return Old; })()');
  for (const Old of [make(eval), make((t) => vm.runInContext(t, c))]) {
    const some = Array.from({ length: 20 }, (_, i) => new Old(i)), change = vm.runInContext('(o, k, v) => { o[k] = v; }', c), take = vm.runInContext('(o, k) => delete o[k]', c);
    const both = (want) => { for (let i = 0; i < 400; i++) for (const loop of [near, far]) strictEqual(loop(some[i % 20]), want); };
    both('i up ');
    Old.prototype.more = 1; both('i up more ');
    change(Old.prototype, 'last', 1); both('i up more last ');
    take(Old.prototype, 'more'); both('i up last ');
    delete Old.prototype.up; both('i last ');
    // (what another context does to its own Object.prototype is nothing to these; what this object's realm does is)
    vm.runInNewContext('Object.prototype.strange = 1; let s = ""; for (const k in {}) s += k; s'); both('i last ');
    const root = Object.getPrototypeOf(Old.prototype);
    root.rooted = 1; both('i last rooted '); take(root, 'rooted'); both('i last ');
  }
}

// promises: one context changes its own `then`, or that of the program
(async () => {
  const a = dress(realm()), log = [];
  const wait = async (p) => { let s = 0; for (let i = 0; i < 300; i++) s += await p; return s; };
  strictEqual(await wait(Promise.resolve(1)), 300);
  a.run('{ const { then } = Promise.prototype; Promise.prototype.then = function (f, g) { return then.call(this, (v) => f(v + 1), g); }; }');
  strictEqual(await wait(Promise.resolve(1)), 300);
  strictEqual(await wait(a.Promise.resolve(1)), 600);
  const { then } = Promise.prototype;
  a.by.set(Promise.prototype, 'then', function (f, g) { log.push(1); return Reflect.apply(then, this, [f, g]); });
  strictEqual(await wait(Promise.resolve(1)), 300);
  const thenable = { __proto__: a.plain };
  strictEqual(await thenable, thenable);
  a.Object.prototype.then = function (f) { f(5); };
  strictEqual(await thenable, 5);
  delete a.Object.prototype.then;
  a.by.set(Promise.prototype, 'then', then);
  strictEqual(await wait(Promise.resolve(1)), 300);
  console.log('ok');
})();
