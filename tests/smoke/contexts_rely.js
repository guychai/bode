// One object, on which hot code of the program and of a context relies in different ways: one only makes objects below it, others read a name that is not there, a name that is,
// or what comes of an iterator. Whatever changes then must be seen by all of them, no matter who came first.
'use strict';
const vm = require('node:vm');
const assert = require('node:assert');

const WAYS = {
  makes: '(p) => Object.getPrototypeOf(Object.create(p)) === p',
  lacks: '(p) => Object.create(p).lacking',
  finds: '(p) => Object.create(p).there',
  own: '(p) => p.there',
  names: '(p) => { let s = ""; for (const k in Object.create(p)) s += k; return s; }',
  adds: '(p) => { const o = Object.create(p); try { o.lacking = 5; } catch { return "refused"; } return Object.hasOwn(o, "lacking"); }',
};
const CHANGES = {
  'a new name': (p) => { p.lacking = 1; },
  'another name': (p) => { p.other = 1; },
  'a setter': (p) => Object.defineProperty(p, 'lacking', { set() {}, configurable: true }),
  'a constant': (p) => Object.defineProperty(p, 'lacking', { value: 7, writable: false, configurable: true }),
  'another value': (p) => { p.there = 'new'; },
  'one less': (p) => { delete p.there; },
  'another prototype': (p) => Object.setPrototypeOf(p, { lacking: 'far', there: 'far' }),
};
const here = (text) => vm.runInThisContext(text), there = (text) => vm.runInNewContext(text);
const warm = (f, p) => { for (let i = 0; i < 400; i++) f(p); return f(p); };
let n = 0;
for (const [what, change] of Object.entries(CHANGES)) {
  for (const a in WAYS) {
    for (const b in WAYS) {
      for (const [first, second] of [[here, there], [there, here], [there, there]]) {
        const p = { there: 'old', more: 1 };
        const f = first(WAYS[a]), g = second(WAYS[b]);
        warm(f, p); warm(g, p); warm(f, p);
        change(p);
        // what one that was never called says of the same object
        assert.deepStrictEqual([f(p), g(p)], [here(WAYS[a])(p), here(WAYS[b])(p)], `${what}: ${a}, then ${b}`);
        assert.deepStrictEqual([warm(f, p), warm(g, p)], [f(p), g(p)]);
        n++;
      }
    }
  }
}
console.log(n);

// The prototype of iterators, where a loop looks for `return` from an object on that is watched already.
const context = vm.createContext({});
const loop = '(list) => { for (const x of list) return x; }', next = '(it) => it.next().value';
const inner = vm.runInContext('[].keys().__proto__', context), lists = { mine: [1, 2], its: vm.runInContext('[1, 2]', context) };
const loops = [here(loop), vm.runInContext(loop, context)], nexts = [here(next), vm.runInContext(next, context)];
for (const list of [lists.mine, lists.its]) for (let i = 0; i < 400; i++) for (const k of [0, 1]) { nexts[k](list.values()); loops[k](list); }
const seen = [];
inner.return = () => { seen.push('its'); return {}; };
Object.getPrototypeOf([].keys()).return = () => { seen.push('mine'); return {}; };
for (const f of loops) { f(lists.mine); f(lists.its); }
delete inner.return;
delete Object.getPrototypeOf([].keys()).return;
for (const f of loops) { f(lists.mine); f(lists.its); }
console.log(seen.join());
