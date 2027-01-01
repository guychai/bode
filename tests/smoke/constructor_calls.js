// Constructors, and functions that fill a literal, which call something before the last field: the called function leaves the object as it is, adds fields, takes some away,
// freezes it, puts an accessor in the way, gives it another prototype, makes it one, or throws. First for long the usual way, then each of them, then the usual way again.
const show = (o) => JSON.stringify(Object.getOwnPropertyNames(o).map((k) => { const d = Object.getOwnPropertyDescriptor(o, k); return [k, 'value' in d ? d.value : 'accessor', d.writable, d.enumerable]; }));
const seen = [];
const ways = {
  nothing() {},
  adds(o) { o.x = 1; o.y = 2; },
  addsLater(o) { o.c = 'early'; },
  takes(o) { delete o.a; },
  takesAll(o) { for (const k of Object.keys(o)) delete o[k]; },
  freezes(o) { Object.freeze(o); },
  seals(o) { Object.preventExtensions(o); },
  accessor(o) { Object.defineProperty(o, 'c', { get() { return 'got'; }, set(v) { seen.push(v); }, configurable: true, enumerable: true }); },
  fixed(o) { Object.defineProperty(o, 'd', { value: 'fixed', configurable: true }); },
  prototype(o) { Object.setPrototypeOf(o, { set c(v) { seen.push(['proto', v]); }, z: 5 }); },
  becomesOne(o) { const k = Object.create(o); seen.push(k.a); },
  manyFields(o) { for (let i = 0; i < 40; i++) o['f' + i] = i; },
  throws() { throw new RangeError('no'); },
};
let way = ways.nothing;
const call = (o) => { try { way(o); } finally { seen.length &= 15; } return o; };
class Plain { constructor(v) { this.a = v; this.b = 1; call(this); this.c = 2; this.d = this.a; } }
class Base { constructor(v) { this.a = v; call(this); } }
class Derived extends Base { constructor(v) { super(v); this.b = 1; call(this); this.c = 2; this.d = this.b; } }
class Inner { constructor(o) { this.owner = o; this.n = 0; } }
class Outer { constructor(v) { this.a = v; this.b = new Inner(this).n; this.c = [v].length; call(this); this.d = this.c; } }
class Method { constructor(v) { this.a = v; this.fill(v); this.c = 2; this.d = this.b; } fill(v) { this.b = v & 1 ? v : 'even'; call(this); } }
class Fields { a = 1; b = call(this) === this; c = 2; d = this.a; }
function Old(v) { Base.prototype.constructor; this.a = v; EventLike.call(this); this.c = 2; this.d = this.list; }
function EventLike() { this.list = 1; call(this); this.count = 0; }
function literal(v) { const o = { a: v, b: 1 }; call(o); o.c = 2; call(o); o.d = o.a; return o; }
function branches(v) { const o = {}; if (v & 1) o.a = v; else o.b = v; call(o); o.c = 2; o.d = o.a; return o; }
function two(v) { const o = { a: v }, p = { a: 1, b: 2 }; call(o); p.c = o.a; call(p); o.b = p.c; o.c = p.b; p.d = o.c; return { a: o.a, ...o, p: p.d, q: p.c }; }
function loop(v) { const o = { a: v }; for (let i = 0; i < 3; i++) { o['k' + i] = i; call(o); o.c = i; o.d = o.a; } return o; }
const makers = [(v) => new Plain(v), (v) => new Derived(v), (v) => new Outer(v), (v) => new Method(v), () => new Fields(), (v) => new Old(v), literal, branches, two, loop];
const make = (f, v) => { try { return show(f(v)); } catch (e) { return `${e.name}: ${e.message}`; } };
for (const [at, f] of makers.entries()) {
  way = ways.nothing;
  let sum = 0;
  const warm = (n) => { for (let i = 0; i < n; i++) { const o = f(i); sum += Object.keys(o).length + (o.c === undefined ? 0 : 1); } };
  warm(3000);
  console.log(at, 'usual', make(f, 7), sum);
  for (const k in ways) {
    way = ways[k];
    const first = make(f, 7);
    let same = 0;
    for (let i = 0; i < 400; i++) { if (i === 200) way = ways.nothing; if (i === 210) way = ways[k]; const t = make(f, 7); if (t === first) same++; }
    console.log(at, k, first, same, JSON.stringify(seen));
    seen.length = 0;
    way = ways.nothing;
    warm(200);
  }
  console.log(at, 'usual again', make(f, 8), sum);
}
