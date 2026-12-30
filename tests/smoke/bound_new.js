// `new` of bound functions: the object made, unless the constructor returns another one; also from `super`, with spreads, Reflect.construct and in turn with plain ones.
const { strictEqual, throws } = require('assert');
const other = { other: 1 };
const gives = [undefined, 7, 'text', null, other, 2.5, true, () => 1];
function Plain(a, b) { this.a = a; this.b = b; }
function Gives(a, k) { this.a = a; return gives[k]; }
class Klass { constructor(a, b) { this.a = a; this.b = b; this.t = new.target; } }
class Under extends Klass { constructor(a, b) { super(a, b); if (b === 5) return other; } }
const object = (v) => (typeof v === 'object' && v !== null) || typeof v === 'function';
const P = Plain.bind(null, 1), P2 = Plain.bind({}, 1, 2), P0 = Plain.bind(null), G = Gives.bind(null, 'a'), K = Klass.bind(null, 'k'), U = Under.bind(null), Twice = K.bind(9, 'b');
// (a bound function has no prototype of its own, which `extends` asks for)
const parent = (f) => { f.prototype = { from: 'parent' }; return f; };
class Over extends parent(P) { constructor(...a) { super(...a); this.c = 3; } }
class OverG extends parent(Gives.bind(null, 'o')) { constructor(k) { super(k); this.seen = k; } }
const G2 = Gives.bind(null);
const make = (F, a, b) => new F(a, b), call = (F, a, b) => F(a, b);
for (let i = 0; i < 5000; i++) {
  const p = new P(i), q = new P2(), r = new P0(i, 4), k = new K(i), u = new U(i, i % 7), t = new Twice(), k8 = i & 7;
  strictEqual(p.a + p.b, 1 + i); strictEqual(q.a + q.b, 3); strictEqual(r.a + r.b, i + 4); strictEqual(p instanceof Plain && p instanceof P, true);
  strictEqual(k.a + k.b, 'k' + i); strictEqual(k.t, Klass); strictEqual(t.b, 'b'); strictEqual(t.t, Klass);
  if (i % 7 === 5) strictEqual(u, other); else { strictEqual(u.b, i % 7); strictEqual(Object.getPrototypeOf(u), Under.prototype); }
  const g = new G(k8); if (object(gives[k8])) strictEqual(g, gives[k8]); else { strictEqual(g.a, 'a'); strictEqual(Object.getPrototypeOf(g), Gives.prototype); }
  const l = [i, k8], h = new G2(...l), m = Reflect.construct(G2, l); if (object(gives[k8])) { strictEqual(h, gives[k8]); strictEqual(m, h); } else { strictEqual(h.a, i); strictEqual(m.a, i); }
  const o = new Over(i); strictEqual(o.a + o.b + o.c, 4 + i); strictEqual(o instanceof Over, true);
  if (k8 !== 4 && k8 !== 7) { const w = new OverG(k8); strictEqual(w.a, 'o'); strictEqual(w.seen, k8); strictEqual(w instanceof OverG, true); }
  // one place for both kinds, and calls of the same functions without `new`
  const F = [Plain, P, Klass, K, Gives, G][i % 6], v = make(F, i, k8); if (F === G || F === Gives) { const w = gives[F === G ? i : k8]; if (!object(w)) strictEqual(v.a, F === G ? 'a' : i); } else strictEqual(typeof v.b, 'number');
  strictEqual(call.call(null, G2.bind({}), i, k8), gives[k8]);
  strictEqual(Object.is(call(Gives.bind({}, 1), k8), gives[k8]), true);
}
throws(() => new (Math.max.bind(null))(1), TypeError); throws(() => new ((() => 1).bind(null))(), TypeError); throws(() => K(1), TypeError);
