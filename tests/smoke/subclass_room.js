// Objects of derived classes begin with room for as many fields as earlier ones got. That only takes less time (nothing here measures it); what is tested is that they are what
// they were: however many fields the next ones get, and whatever a constructor gives back.
'use strict';
const assert = require('node:assert');
const names = Array.from({ length: 40 }, (_, i) => `f${i}`), own = (from, to) => names.slice(from, to).map((n) => `this.${n} = i;`).join(' ');
const make = (text) => new Function('kept', `${text}; return Last;`);
const few = `if (i % 3 === 1) return; ${own(20, 40)}`;
const kinds = {
  derived: [make(`class A { constructor(i) { ${own(0, 12)} } } class Last extends A { constructor(i) { super(i); ${own(12, 24)} } }`), () => 24],
  silent: [make(`class A { constructor(i) { ${own(0, 24)} } } class Last extends A {}`), () => 24],
  self: [make(`class A { constructor(i) { ${own(0, 24)} } } class Last extends A { constructor(i) { super(i); return this; } }`), () => 24],
  'by turns': [make(`class A { constructor(i) { ${own(0, 20)} } } class Last extends A { constructor(i) { super(i); ${few} } }`), (i) => (i % 3 === 1 ? 20 : 40)],
  'more and more': [make(`class A { constructor(i) { this.f0 = i; } } class Last extends A { constructor(i) { super(i); for (let k = 1; k <= i % 40; k++) this['f' + k] = i; } }`), (i) => 1 + i % 40],
  'another object': [make(`class A {} class Last extends A { constructor(i) { super(); this.lost = i; const o = {}; ${own(0, 30).replaceAll('this.', 'o.')} return o; } }`), () => 30],
  'an object from the base': [make(`class A { constructor(i) { const o = {}; ${own(0, 10).replaceAll('this.', 'o.')} return o; } } class Last extends A { constructor(i) { super(i); ${own(10, 30)} } }`), () => 30],
  'a base that is a function': [make(`function A(i) { ${own(0, 5)} } class B extends A { constructor(i) { super(i); ${own(5, 9)} } } class Last extends B { constructor(i) { super(i); ${own(9, 25)} } }`), () => 25],
  errors: [make(`class Last extends Error { constructor(i) { super('m'); delete this.stack; delete this.message; ${own(0, 24)} } }`), () => 24],
  maps: [make(`class Last extends Map { constructor(i) { super([[i, i]]); ${own(0, 24)} } }`), () => 24],
};
for (const [name, [text, count]] of Object.entries(kinds)) {
  const C = text(), kept = [];
  for (let i = 0; i < 3000; i++) { const o = new C(i); if (i % 7 === 0) kept.push([i, o]); }
  for (const [i, o] of kept) assert.deepStrictEqual(Object.entries(o), names.slice(0, count(i)).map((n) => [n, i]), `${name} ${i}`);
}

// lists stay lists, and what ends with an error leaves nothing wrong behind
class List extends Array { constructor(i) { super(3); this[0] = i; this.name = i; this.more = [i]; } }
class Fails extends List { constructor(i) { super(i); this.a = this.b = this.c = i; if (i % 5 === 2) throw new RangeError(`${i}`); this.d = i; } }
class Never extends List { constructor(i) { if (i % 2) super(i); } }
for (let i = 0; i < 3000; i++) {
  if (i % 5 === 2) assert.throws(() => new Fails(i), { name: 'RangeError', message: `${i}` });
  else { const l = new Fails(i); assert(l.length === 3 && l[0] === i && l.d === i && l.more[0] === i && l instanceof Fails && Array.isArray(l)); }
  if (i % 2) assert.strictEqual(new Never(i).name, i); else assert.throws(() => new Never(i), ReferenceError);
  const other = Reflect.construct(List, [i], i & 1 ? Fails : Date);
  assert(Object.getPrototypeOf(other) === (i & 1 ? Fails : Date).prototype && other.name === i);
}
