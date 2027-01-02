// Code that is left after it has put something into a register, while as many integers are alive as there are registers. Until January 2027 the interpreter then went on
// with an address in the place of one of them: what it was told to find there had been noted before the register was taken.
'use strict';
const COUNTS = [4, 5, 6, 7, 8, 9, 10, 12, 16];
let wrong = 0, programs = 0;
const named = (n) => Array.from({ length: n }, (_, i) => `a${i}`);
const made = (n) => named(n).map((a, i) => `const ${a} = (z * ${i + 3} + ${i}) | 0;`).join(' ');
const added = (n) => `let s = 0; ${named(n).map((a) => `s = (s * 3 + ${a}) | 0;`).join(' ')}`;
const sum = (n, z) => { let s = 0; for (let i = 0; i < n; i++) s = (s * 3 + ((z * (i + 3) + i) | 0)) | 0; return s + z; };
function check(name, n, rounds, f, want) {
  programs++;
  let bad = 0, first = '';
  for (let z = 0; z < rounds; z++) { const have = f(z), good = want(z); if (have !== good && bad++ === 0) first = `round ${z}: ${have} instead of ${good}`; }
  if (bad > 0) { wrong++; console.log(name, 'with', n, 'integers:', bad, 'wrong,', first); }
}

// `arguments` as an array, where the length or the iterator was changed in some calls
const lists = {
  'slice.call': ['arguments.length = 1;', 'Array.prototype.slice.call(arguments)', 2, 1],
  'slice.call from 1': ['arguments.length = 1;', 'Array.prototype.slice.call(arguments, 1)', 1, 0],
  'Array.from': ['arguments.length = 1;', 'Array.from(arguments)', 2, 1],
  'Array.from with another iterator': ['arguments[Symbol.iterator] = () => [7].values();', 'Array.from(arguments)', 2, 1],
};
for (const [name, [change, make, usual, other]] of Object.entries(lists)) for (const n of COUNTS) {
  const f = new Function('z', 'rare', `'use strict'; if (rare) ${change} ${made(n)} const list = ${make}; ${added(n)} return list.length + ':' + (s + z);`);
  const rare = (z) => z > 1500 && z % 5 === 0;
  check(name, n, 1600, (z) => f(z, rare(z)), (z) => `${rare(z) ? other : usual}:${sum(n, z)}`);
}

// generators of several functions, some of which have one more object between them and the prototype of all
const maker = (k) => function* () { yield k; yield k + 1; };
const near = [maker(1), maker(1), maker(1)], far = maker(7);
far.prototype = Object.create(Object.create(Object.getPrototypeOf(function* () {}.prototype)));
const asked = {
  'the property next': ['const hit = typeof g.next;', 'function', 'function'],
  'next()': ['const hit = g.next().value;', 1, 7],
  'a loop': ['let hit = 0; for (const x of g) hit += x;', 3, 15],
  'a loop that ends early': ['let hit = 0; for (const x of g) { hit += x; break; }', 1, 7],
  'a pattern': ['const [hit] = g;', 1, 7],
};
for (const [name, [ask, usual, other]] of Object.entries(asked)) for (const n of COUNTS) {
  const f = new Function('from', 'to', 'all', 'out', `'use strict'; for (let z = from; z < to; z++) { const g = all[z]; ${made(n)} ${ask} ${added(n)} out[z] = hit + ':' + (s + z); }`);
  const rare = (z) => z > 1500 && z % 5 === 0;
  const all = Array.from({ length: 2000 }, (_, z) => (rare(z) ? far : near[z % 3])()), out = all.map(() => '');
  for (let z = 0; z < 2000; z += 50) f(z, z + 50, all, out);
  check(name, n, 2000, (z) => out[z], (z) => `${rare(z) ? other : usual}:${sum(n, z)}`);
}

// the parent of a class that is made anew for each object, where some have none. (Two forms of `w`, so that the constructor is translated once more after that is known)
class Base { constructor() { this.a = 1; } }
for (const n of COUNTS) {
  const classOf = new Function('S', `return class extends S { constructor(z, w) { const t = w.t; ${made(n)} let bad = ''; try { super(); } catch (e) { bad = e.constructor.name; } ${added(n)} return { told: bad + t + ':' + (s + z) }; } }`);
  const rare = (z) => z > 2500 && z % 5 === 0;
  check('super', n, 3000, (z) => {
    const C = classOf(Base);
    if (rare(z)) Object.setPrototypeOf(C, null);
    return new C(z, z < 1500 ? { t: 1 } : { u: 1, t: 2 }).told;
  }, (z) => `${rare(z) ? 'TypeError' : ''}${z < 1500 ? 1 : 2}:${sum(n, z)}`);
}

// functions whose length and name come after other properties, so that they lie apart from the object, and for some are other ones
const filled = (length) => {
  const f = function (x, y) { return [this, x, y]; };
  delete f.name; delete f.length;
  for (let i = 0; i < 6; i++) f[`p${i}`] = i;
  Object.defineProperty(f, 'name', { value: 'far', configurable: true });
  Object.defineProperty(f, 'length', { value: length, configurable: true });
  return f;
};
const withStatics = (length) => class { static a = 1; static b = 2; static c = 3; static d = 4; static e = 5; static f = 6; static name = 'far'; static length = length; };
for (const [name, make] of [['bind, deleted and defined', filled], ['bind, static fields', withStatics]]) for (const n of COUNTS) {
  const f = new Function('from', 'to', 'all', 'out', `'use strict'; for (let z = from; z < to; z++) { const g = all[z]; ${made(n)} const b = g.bind(null, 1); ${added(n)} out[z] = b.length + b.name + ':' + (s + z); }`);
  const rare = (z) => z > 1500 && z % 5 === 0;
  const usual = Array.from({ length: 30 }, () => make(3)), other = Array.from({ length: 30 }, () => make(5));
  const all = Array.from({ length: 2000 }, (_, z) => (rare(z) ? other : usual)[z % 30]), out = all.map(() => '');
  for (let z = 0; z < 2000; z += 50) f(z, z + 50, all, out);
  check(name, n, 2000, (z) => out[z], (z) => `${rare(z) ? 4 : 2}bound far:${sum(n, z)}`);
}
console.log(programs, 'programs,', wrong, 'wrong');
