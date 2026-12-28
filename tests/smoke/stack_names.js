'use strict';
// The lines of a stack name the same functions and objects whether these run in the interpreter or in machine code, as a part of their caller's or
// not. A process without machine code says what is right; here the same calls are made until they are hot, some with a function that is new each time.
const { spawnSync } = require('node:child_process');

const lines = (e, from, to) => e.stack.split('\n').slice(from, to).map((l) => l.trim().replace(/eval at .*?\), /, '').replace(/[^( ]*[/\\]|<anonymous>(?=:\d)/g, '')).join(' | ');
const here = () => lines(new Error('t'), 2, 6);
const nop = () => {};

class Base {
  constructor(k) { if (k) this.stack = here(); }
  method() { return here(); }
  get getter() { return here(); }
  set setter(v) { this.stack = here(); }
  static fixed() { return here(); }
  async soon() { return here(); }
  async later() { await null; return here(); }
  *each() { yield here(); }
  ['com' + 'puted']() { return here(); }
  #hidden() { return here(); }
  hidden() { return this.#hidden(); }
  field = () => here();
  own = () => this.method();
}
class Derived extends Base { method() { return super.method(); } }
const object = { short() { return here(); }, long: function() { return here(); }, arrow: () => here(), get got() { return here(); } };
const plain = function named() { return here(); }, bound = plain.bind(object);
const none = [function() { return here(); }][0], noneArrow = [() => here()][0];
function thrower() { return null.x; }
class Context { constructor() { this.a = 1; } get got() { return this.f(1, nop); } arrow = (f) => f.call(this, 1, nop); }
const context = new Context();
const awaits = async (f) => { await null; return f.call(context); };

const calls = {
  plain: () => plain(), bound: () => bound(), none: () => none(), noneArrow: () => noneArrow(),
  method: () => new Base().method(), derived: () => new Derived().method(), getter: () => new Base().getter, setter: () => { const b = new Base(); b.setter = 1; return b.stack; },
  made: () => new Base(1).stack, madeDerived: () => new Derived(1).stack, fixed: () => Base.fixed(), inherited: () => Derived.fixed(), each: () => new Base().each().next().value,
  computed: () => new Base().computed(), hidden: () => new Base().hidden(), field: () => new Base().field(), own: () => new Base().own(), ownDerived: () => new Derived().own(),
  short: () => object.short(), long: () => object.long(), arrow: () => object.arrow(), got: () => object.got,
  call: () => none.call(context), apply: () => none.apply(context, []), reflect: () => Reflect.apply(none, context, []), arrowCall: () => noneArrow.call(context),
  thrown: () => { try { return thrower(); } catch (e) { return lines(e, 1, 4); } },
  map: () => [1].map(function() { return here(); }, context)[0], mapArrow: () => [1].map(() => here())[0], json: () => JSON.parse(JSON.stringify({ toJSON() { return here(); } })),
  sort: () => { let s; [2, 1].sort(() => { s = here(); return 0; }); return s; }, text: () => `${{ toString() { return here(); } }}`, replace: () => 'a'.replace('a', () => here()),
  soon: () => new Base().soon(), later: () => new Base().later(), awaits: () => awaits(none), awaitsArrow: () => awaits(noneArrow), then: () => Promise.resolve().then(() => here()),
};

// a new function each time: what calls it is hot, and it is not
const count = { n: 0 };
const kinds = {
  arrow: '(a, d) => { d(); return here(); }', plain: 'function(a, d) { d(); return here(); }', named: 'function named(a, d) { d(); return here(); }',
  asyncArrow: 'async (a, d) => { d(); return here(); }', waits: 'async (a, d) => { await null; return here(); }', method: '({ short(a, d) { d(); return here(); } }).short',
};
const fresh = (kind) => eval(`(${kinds[kind]})\n//${count.n++}`);
const scope = { run(f, self, ...args) { try { return Reflect.apply(f, self, args); } finally { nop(); } } };
const ways = {
  plain: (f) => f(1, nop), call: (f) => f.call(context, 1, nop), apply: (f) => f.apply(context, [1, nop]), reflect: (f) => Reflect.apply(f, context, [1, nop]), rest: (f) => scope.run(f, context, 1, nop),
  bind: (f) => f.bind(context)(1, nop), method: (f) => { const c = new Context(); c.f = f; return c.f(1, nop); }, spread: (f) => { const c = new Context(); c.f = f; return c.f(...[1, nop]); },
  element: (f) => [f][0](1, nop), map: (f) => [1].map(() => f.call(context, 1, nop))[0], getter: (f) => { const c = new Context(); c.f = f; return c.got; }, inner: (f) => context.arrow(f),
  number: (f) => f.call(7, 1, nop), text: (f) => f.call('t', 1, nop), nothing: (f) => f.call(null, 1, nop),
};
for (const kind in kinds) for (const way in ways) calls[`${kind} by ${way}`] = () => ways[way](fresh(kind));

(async () => {
  const cold = process.argv[2] === 'cold';
  let right = {}, bad = 0;
  if (!cold) {
    const child = spawnSync(process.execPath, [__filename, 'cold'], { env: { ...process.env, BODE_JIT: 'off' }, encoding: 'utf8', maxBuffer: 1 << 26 });
    if (child.status !== 0) throw new Error(child.stderr);
    right = JSON.parse(child.stdout);
  }
  await null;
  const wrong = new Set();
  for (let i = 0; i < (cold ? 1 : 150); i++) {
    for (const name in calls) {
      const now = await calls[name]();
      if (cold) right[name] = now;
      else if (now !== right[name] && !wrong.has(name)) { wrong.add(name); console.log(`${name}, round ${i}\n  is        ${now}\n  should be ${right[name]}`); }
    }
  }
  if (cold) console.log(JSON.stringify(right));
  if (wrong.size > 0) process.exitCode = 1;
})();
