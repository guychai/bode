'use strict';
// Objects that others inherit from, which live for a moment only, and whose places go to others with other properties at once: whoever still means
// the old ones (inline caches, the table of places, machine code, each in several contexts) gives a wrong answer here.
const vm = require('node:vm');
require('node:v8').setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

const source = `({
  // kinds of prototypes, with the same names at other places, missing, as getters, setters and constants
  make: [
    (n) => ({ a: n, b: n + 1, m() { return n + 2; } }),
    (n) => ({ b: n + 1, a: n, m() { return n + 2; } }),
    (n) => ({ x: -7, y: -8, b: n + 1, a: n, m() { return n + 2; } }),
    (n) => ({ x: -9, m() { return n + 2; }, get a() { return n; }, get b() { return n + 1; } }),
    (n) => { class C { constructor() { this.b = n + 1; } get a() { return n; } m() { return n + 2; } } return new C(); },
    (n) => Object.create({ b: n + 1, a: n, x: -3 }, { m: { value: () => n + 2 } }),
  ],
  // whether 'late' is there, and what becomes of an assignment to 'put'
  extra: [
    (p, n) => { p.late = n; },
    (p, n) => {},
    (p, n) => { Object.defineProperty(p, 'put', { set(v) { this.took = v; }, get() { return -1; }, configurable: true }); },
    (p, n) => { p[5] = n; },
    (p, n) => { Object.defineProperty(p, 'put', { value: -2, writable: false }); },
  ],
  read: Function('o', 'return o.a * 3 + o.b * 5 + o.m() * 7'),
  absent: Function('o', 'return o.late === undefined ? 0 : o.late'),
  index: Function('o', 'return o[5] === undefined ? 0 : o[5]'),
  named: Function('o', 'k', 'return o[k]'),
  put: Function('o', 'v', 'o.put = v; return o.took === undefined ? o.put : o.took * 2'),
  text: Function('o', 'return \`\${o.a}\` + ("late" in o)'),
  loop: Function('o', 'n', 'let s = 0; for (let i = 0; i < n; i++) s += o.a + o.b; return s'),
})`;
const contexts = [vm.runInThisContext(source), vm.runInNewContext(source), vm.runInNewContext(source)];

let wrong = 0, looked = 0;
function expect(got, want, what, round) {
  looked++;
  if (got !== want && !(got !== got && want !== want) && wrong++ < 10) console.log(`round ${round}: ${what} is ${String(got)}, not ${String(want)}`);
}
function one(kind, more, n, user, maker, round, hot) {
  const p = maker.make[kind](n);
  maker.extra[more](p, n);
  const o = Object.create(p);
  expect(user.read(o), n * 3 + (n + 1) * 5 + (n + 2) * 7, 'read', round);
  expect(user.absent(o), more === 0 ? n : 0, 'absent', round);
  expect(user.index(o), more === 3 ? n : 0, 'index', round);
  expect(user.named(o, 'b'), n + 1, 'named', round);
  expect(user.text(o), `${n}${more === 0}`, 'text', round);
  let put;
  try { put = user.put(o, n); } catch (e) { put = e.name; }
  expect(put, more === 2 ? n * 2 : more === 4 ? -2 : n, 'put', round);
  if (hot) expect(user.loop(o, 300), 300 * (2 * n + 1), 'loop', round);
}
// Each round makes the same number of prototypes of one kind, right after those of the round before died.
function rounds(from, to, many, hot, kindOf) {
  for (let r = from; r < to; r++) {
    for (let i = 0; i < many; i++) one(kindOf(r, i), (r + (i >> 4)) % 5, r * 10 + i % 7, contexts[r % 3], contexts[(r >> 1) % 3], r, hot && i % 16 === 0);
    gc();
  }
}
rounds(0, 30, 40, false, (r) => r % 6);           // what only the interpreter has seen, mostly
rounds(30, 60, 200, true, (r) => r % 6);          // one kind at a time, and hot
rounds(60, 90, 200, true, (r, i) => (r + i) % 6); // all of them by turns
rounds(90, 94, 12000, false, (r) => r % 6);       // so many that their places are given back at once without an option for that, too
rounds(94, 110, 200, true, (r) => r % 6);

// Many functions, each of which met one object of the round before last and nothing since. Every round makes the same things in the same order, so that a prototype has the place of the one
// that the function knew, and the objects below it have the same shape as those had. (Places go back at once with BODE_GC=dead, else after more than 8192.)
{
  const COPIES = 512;
  const text = `({
    first: [(n) => ({ a: n, b: -n }), (n) => ({ b: -n, a: n }), (n) => ({ c: -5, a: n }), (n) => ({ get a() { return n; }, c: -6 }),
      // An assignment to c adds it to the object, or calls a setter, or does nothing. (Each makes as many objects as the others, or places would not match.)
      (n) => ({ a: n, set d(v) { this.took = v; }, get d() { return this.took * 2; } }), (n) => ({ a: n, set c(v) { this.took = v; }, get c() { return this.took * 2; } }),
      (n) => { const p = { a: n, set d(v) { this.took = v; }, get d() { return this.took * 2; } }; Object.defineProperty(p, 'c', { value: -7 }); return p; }],
    readers: Array.from({ length: ${COPIES} }, (_, i) => Function('o', 'return o.a /* ' + i + ' */')),
    lacks: Array.from({ length: ${COPIES} }, (_, i) => Function('o', 'return o.b /* ' + i + ' */')),
    puts: Array.from({ length: ${COPIES} }, (_, i) => Function('o', 'o.c = 1; return o.c /* ' + i + ' */')),
  })`;
  const users = [vm.runInThisContext(text), vm.runInNewContext(text)];
  const wants = [(n) => -n, (n) => -n, () => undefined, () => undefined, () => undefined, () => undefined, () => undefined], given = [1, 1, 1, 1, 1, 2, -7];
  const round = (r, many, user, from, kinds) => {
    const kind = from + (r >> 1) % kinds, make = users[0].first[kind], want = wants[kind];
    for (let i = 0; i < many; i++) {
      const o = Object.create(make(i)), k = i % COPIES;
      expect(user.readers[k](o), i, 'a', r);
      expect(user.lacks[k](o), want(i), 'b', r);
      expect(user.puts[k](o), given[kind], 'c', r);
    }
    gc();
  };
  for (const user of users) {
    for (const [from, kinds] of [[0, 4], [4, 3]]) {
      for (let r = 0; r < 10 * kinds; r++) round(r, COPIES, user, from, kinds);
      for (let r = 0; r < 3 * kinds; r++) round(r, 9000, user, from, kinds);
    }
  }
}

// classes made anew, whose objects are made in hot code
for (let r = 0; r < 60; r++) {
  const C = r % 2 ? class { f = r; get g() { return r; } } : class { get g() { return r; } constructor() { this.z = 1; this.f = r; } };
  const D = r % 3 ? class extends C { h() { return super.g + this.f; } } : class extends C { k() {} h() { return this.f + super.g; } };
  let s = 0;
  for (let i = 0; i < 400; i++) s += new D().h();
  expect(s, 800 * r, 'classes', r);
  if (r % 4 === 3) gc();
}
console.log(`${looked} looks, ${wrong} wrong`);
