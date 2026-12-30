// Methods and accessors of classes are made many at once: they have to come out as if they had been made one by one.
const show = (o) => Reflect.ownKeys(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); const f = (x) => x === undefined ? '-' : `${typeof x === 'function' ? `${x.name}/${x.length}` : String(x)}`; return `${String(k)}:${'value' in d ? f(d.value) : `${f(d.get)},${f(d.set)}`}:${+!!d.writable}${+d.enumerable}${+d.configurable}`; }).join(' ');
const lines = [];
const log = (...a) => lines.push(a.join(' '));

const factory = (Base, tag) => class A extends Base {
  one(a, b) { return `${tag} one ${a}${b}`; }
  get x() { return `${tag} x of ${this.v}`; }
  set x(v) { this.v = v; }
  set y(v) { this.w = v; }
  get y() { return `${tag} y of ${this.w}`; }
  get alone() { return 'alone'; }
  set only(v) { this.o = v; }
  async later() { return tag; }
  *many() { yield tag; yield super.one?.(1, 2); }
  async *both() { yield tag; }
  'with space'() { return super.toString === Object.prototype.toString; }
  '7'() { return 'seven'; }
  get '8'() { return 'eight'; }
  9() { return 'nine'; }
  get 10() { return 'ten'; }
  ['com' + 'puted']() { return 'computed'; }
  get [`c${tag}`]() { return 'cget'; }
  after() { return this.one('a', 'f'); }
  static s() { return 's'; }
  static get sg() { return 'sg'; }
  static set sg(v) { this.kept = v; }
  last() { return 'last'; }
  get #p() { return `private ${this.v}`; }
  set #p(v) { this.v = `p${v}`; }
  #m() { return 'm'; }
  p() { this.#p = 5; return `${this.#p} ${this.#m()}`; }
  more() {}
};
for (let i = 0; i < 40; i++) {
  const A = factory(Object, `t${i % 3}`), B = factory(A, 'b');
  const b = new B(); b.x = i; b.y = -i; b.only = 1;
  const text = [show(A), show(A.prototype), show(B.prototype), b.x, b.y, b.one(1, 2), [...b.many()].join(), b['with space'](), b[7](), b[8], b[9](), b[10], b.computed(), b.cb, b.after(), B.s(), B.sg, b.p(), b.last(), Object.keys(b).join(), B.name, A.prototype.constructor === A].join('\n');
  if (i < 3) log(text); else if (i > 36) log(text.length, text.includes(`t${i % 3} x`), b.x, b.y);
}

// the same name more than once: the last one stays, and halves of accessors find each other
class Twice {
  a() { return 1; } a() { return 2; }
  get b() { return 1; } b() { return 2; }
  c() { return 1; } get c() { return 2; }
  get d() { return 1; } e() {} set d(v) {} get d() { return 3; }
  set f(v) {} g() {} get f() { return 4; }
  h() { return 1; } set h(v) {} get h() { return 5; }
  constructorr() {} get __proto__() { return 'own'; } toString() { return 'Twice'; }
}
const t = new Twice(); log(show(Twice.prototype)); log(t.a(), t.b(), t.c, t.d, t.f, t.h, t.__proto__, `${t}`);

// names of accessors
const o = { get g() { return 1; }, set g(v) {}, get 5() { return 5; }, get ['q' + 1]() { return 1; }, get 'a b'() { return 2; }, get [Symbol('s')]() { return 3; }, get [Symbol()]() { return 4; } };
log(show(o).replaceAll('\n', ' '));
class Traces { get x() { throw new Error('x'); } set x(v) { throw new Error('set'); } get #h() { throw new Error('h'); } m() { return this.#h; } static get y() { throw new Error('y'); } }
const at = (f) => { try { f(); } catch (e) { log(e.message, e.stack.split('\n').slice(1, 3).map((l) => l.trim().replace(/\/.*\//, '')).join(' | ')); } };
at(() => new Traces().x); at(() => { new Traces().x = 1; }); at(() => new Traces().m()); at(() => Traces.y);
const g = Object.getOwnPropertyDescriptor(Traces.prototype, 'x'); delete g.get.name; at(() => g.get()); at(() => new Traces().x); at(() => new g.get());

// very many, changed afterwards: what was learned about the prototype before has to be forgotten
const names = Array.from({ length: 300 }, (_, i) => `n${i}`);
const wide = new Function('tag', `return class { ${names.map((n, i) => i % 3 === 0 ? `${n}() { return tag + ${i}; }` : `get ${n}() { return tag + ${i}; } ${i % 3 === 1 ? `set ${n}(v) { this.last = v; }` : ''}`).join('\n')} };`);
for (let r = 0; r < 4; r++) {
  const W = wide(r * 1000), w = new W(); let sum = 0;
  for (let i = 0; i < 300; i++) sum += i % 3 === 0 ? w[names[i]]() : w[names[i]];
  for (const n of names) Object.defineProperty(W.prototype, n, { enumerable: true });
  let seen = 0; for (const n in w) seen += names.indexOf(n);
  w.n1 = r; Object.defineProperty(W.prototype, 'n2', { get() { return 'new'; } }); W.prototype.n3 = () => 'replaced'; delete W.prototype.n4;
  log(sum, seen, w.last, w.n2, w.n3(), w.n4, Reflect.ownKeys(W.prototype).length, show(W.prototype).length);
}

// only the flags
const probe = (o, k) => { const d = Object.getOwnPropertyDescriptor(o, k); return `${+d.enumerable}${+d.configurable}${'writable' in d ? +d.writable : '-'}`; };
const read = (o) => o.v;
for (let i = 0; i < 300; i++) {
  const proto = { get v() { return i; }, m() { return i; } }, below = Object.create(proto);
  read(below); let s = Object.keys(proto).join();
  Object.defineProperty(proto, 'v', { enumerable: false }); s += `|${Object.keys(proto)}|`; for (const k in below) s += k;
  s += probe(proto, 'v') + read(below);
  Object.defineProperty(proto, 'v', { enumerable: true, configurable: false }); s += probe(proto, 'v');
  s += Reflect.defineProperty(proto, 'v', { enumerable: false }) + '' + Reflect.defineProperty(proto, 'v', { enumerable: true }) + Reflect.defineProperty(proto, 'v', { configurable: true }) + Reflect.defineProperty(proto, 'v', {});
  s += Reflect.defineProperty(proto, 'none', { enumerable: true }) + probe(proto, 'none') + proto.none;
  const f = function () {}; Object.defineProperty(f, 'name', { enumerable: true }); s += probe(f, 'name') + Object.keys(f);
  if (i % 100 === 0) log(s);
}
console.log(lines.join('\n'));
