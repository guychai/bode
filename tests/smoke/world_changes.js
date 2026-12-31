// What machine code believes about the world is no longer so: it changes in the middle of a call of a function that is hot.
'use strict';
let deed = null;
const go = () => { if (deed) { const d = deed; deed = null; d(); } return 1; };
const hot = (f, ...a) => { for (let i = 0; i < 2500; i++) f(...a); };
const told = [];

// an object with a `toString` of its own gets a `Symbol.toPrimitive` from far above
for (const make of [() => ({ toString() { return 'own'; }, go }), () => ({ a: 1, go, toString: () => 'other' }), () => ({ toString() { return 'third'; }, b: 2, go })]) {
  const o = make(), textOf = (o) => { o.go(); return `${o}`; };
  hot(textOf, o);
  deed = () => Object.defineProperty(Object.prototype, Symbol.toPrimitive, { value: () => 7, configurable: true });
  const during = [textOf(o), textOf(o), textOf(o)];
  delete Object.prototype[Symbol.toPrimitive];
  told.push(during.join(), textOf(o));
}

// the getter for the length of typed arrays is replaced, put back, and replaced again
{
  const Typed = Object.getPrototypeOf(Uint8Array.prototype), was = Object.getOwnPropertyDescriptor(Typed, 'length');
  const late = (o) => { go(); return o.length; };
  const rounds = (o) => { let n = 0; for (let i = 0; i < o.length; i++) n++; go(); for (let i = 0; i < o.length; i++) n++; return n; };
  const named = (o, k) => { go(); return o[k]; };
  const list = new Uint8Array(8);
  for (let round = 0; round < 3; round++) {
    hot(late, list);
    hot(rounds, list);
    hot(named, list, 'length');
    deed = () => Object.defineProperty(Typed, 'length', { get() { return 3 + round; } });
    const during = [late(list), late(list), rounds(list), rounds(list), named(list, 'length')];
    Object.defineProperty(Typed, 'length', was);
    told.push(during.join(), [late(list), rounds(list), named(list, 'length')].join());
  }
}

// `sort` puts all in its place by assignments, whatever the array and its prototypes have become while it compared
{
  const compare = (x, y) => { go(); return x - y; }, all = (a) => Object.keys(a).map((k) => k + a[k]).join('');
  for (let i = 0; i < 2500; i++) [3, 1, 2, 4].sort(compare);
  for (const [at, d] of [[1, { set(v) { told.push('set ' + v); } }], [2, { value: 9 }], [0, { get() { return 5; } }]]) {
    for (const length of [0, 2]) {
      const list = [6, 5, 4, 3, 2, 1];
      deed = () => { list.length = length; Object.defineProperty(Array.prototype, at, { ...d, configurable: true }); };
      let how = 'sorted';
      try { list.sort(compare); } catch (e) { how = e.name; }
      delete Array.prototype[at];
      told.push(how + ' ' + all(list));
    }
  }
}
console.log(told.join(' | '));
