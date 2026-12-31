// for…in with names of prototypes, where something changes after hot loops share a list of the names: between two loops, and in the middle of one. Each case has functions of its own.
const told = [];
const hot = () => new Function('o', 'let t = ""; for (const k in o) t += k + " "; return t;');
const midway = () => new Function('o', 'at', 'f', 'let t = "", n = 0; for (const k in o) { t += k + " "; if (n++ === at) f(o); } return t;');
const N = 1500;

/** What there is for each case: two objects of one shape, their prototype and the one above it. */
function world() {
  const top = { t1: 1, t2: 2 }, mid = Object.create(top);
  mid.m1 = 1; mid.m2 = 2; mid.m3 = 3;
  const make = () => { const o = Object.create(mid); o.a = 1; o.b = 2; return o; };
  return { top, mid, make, all: [make(), make()] };
}
const hide = (o, k) => Object.defineProperty(o, k, { value: 1, enumerable: false, configurable: true, writable: true });
const changes = {
  'nothing': () => {},
  'added to the prototype': (w) => { w.mid.late = 1; },
  'added to the one above': (w) => { w.top.late = 1; },
  'an index added': (w) => { w.mid[7] = 1; w.top[3] = 1; },
  'a symbol added': (w) => { w.mid[Symbol('s')] = 1; },
  'an accessor added': (w) => { Object.defineProperty(w.mid, 'late', { get() { throw new Error('nobody reads it'); }, enumerable: true, configurable: true }); },
  'deleted': (w) => { delete w.mid.m2; },
  'deleted above': (w) => { delete w.top.t1; },
  'the last deleted': (w) => { delete w.mid.m3; },
  'deleted and added again': (w) => { delete w.mid.m1; w.mid.m1 = 1; },
  'made non-enumerable': (w) => { hide(w.mid, 'm2'); },
  'made non-enumerable above': (w) => { hide(w.top, 't2'); },
  'shadowed in the prototype': (w) => { hide(w.mid, 't1'); },
  'shadowed by an own one that does not show': (w) => { hide(w.all[0], 'm2'); },
  'shadowed by an own one': (w) => { w.all[0].m2 = 1; },
  'an own one hidden': (w) => { hide(w.all[0], 'a'); },
  'an own one deleted': (w) => { delete w.all[0].a; },
  'other prototype of one object': (w) => { Object.setPrototypeOf(w.all[0], { x: 1, m1: 1 }); },
  'no prototype of one object': (w) => { Object.setPrototypeOf(w.all[0], null); },
  'other prototype above': (w) => { Object.setPrototypeOf(w.mid, { x: 1, m1: 1 }); },
  'none above': (w) => { Object.setPrototypeOf(w.mid, null); },
  '__proto__ above': (w) => { w.mid.__proto__ = { y: 1 }; },
  'one more at the top': (w) => { Object.setPrototypeOf(w.top, { z: 1, a: 1 }); },
  'an array above': (w) => { w.list = [1, 2]; w.list.extra = 1; Object.setPrototypeOf(w.top, w.list); },
  'an array as prototype': (w) => { w.list = [1, , 3]; Object.setPrototypeOf(w.mid, w.list); },
  'a proxy above': (w) => { Object.setPrototypeOf(w.top, w.proxy(w, { p1: 1, p2: 2 })); },
  'a proxy as prototype': (w) => { Object.setPrototypeOf(w.all[0], w.proxy(w, { p1: 1, m1: 2 })); },
  'a typed array above': (w) => { Object.setPrototypeOf(w.top, new Uint8Array(2)); },
  'a function above': (w) => { const f = function() {}; f.shown = 1; Object.setPrototypeOf(w.top, f); },
  'many added': (w) => { for (let i = 0; i < 150; i++) w.mid['x' + i] = 1; },
  'many added and deleted': (w) => { for (let i = 0; i < 40; i++) w.mid['x' + i] = 1; for (let i = 0; i < 39; i++) delete w.mid['x' + i]; },
  'frozen': (w) => { Object.freeze(w.mid); Object.freeze(w.top); },
  'assigned': (w) => { Object.assign(w.top, { m1: 1, n1: 1 }); },
  'named like all': (w) => { Object.prototype.everywhere = 1; w.after = () => delete Object.prototype.everywhere; },
};
/** A proxy that notes what it is asked. */
const proxy = (w, target) => new Proxy(target, {
  ownKeys(t) { w.asked.add('ownKeys'); return Reflect.ownKeys(t); },
  getOwnPropertyDescriptor(t, k) { w.asked.add('descriptor ' + String(k)); return Reflect.getOwnPropertyDescriptor(t, k); },
  getPrototypeOf(t) { w.asked.add('prototype'); return Reflect.getPrototypeOf(t); },
  has(t, k) { w.asked.add('has ' + String(k)); return Reflect.has(t, k); },
});

/** Runs `f` over and over and tells what is new. */
function often(what, f, n = N) {
  let last;
  for (let i = 0; i < n; i++) { const t = f(i); if (t !== last) told.push(`${what} [${i < 2 ? i : i & 1}]: ${t}`); last = t; }
}
for (const [what, change] of Object.entries(changes)) {
  // between two loops, for the object that changed, the other one and a new one
  const w = { ...world(), asked: new Set(), proxy }, names = hot();
  for (let i = 0; i < N; i++) if (names(w.all[i & 1]) !== 'a b m1 m2 m3 t1 t2 ') told.push(`${what}: wrong before`);
  change(w);
  for (const [who, o] of [['first', () => w.all[0]], ['second', () => w.all[1]], ['new', () => w.make()]]) often(`${what}, ${who}`, () => names(o()));
  if (w.asked.size > 0) told.push(`  asked: ${[...w.asked].join(', ')}`);
  // what changes later still, in lists and proxies above
  if (w.list) { w.list.push(9); often(`${what}, longer`, () => names(w.all[0])); w.list.length = 0; often(`${what}, empty`, () => names(w.all[0])); }
  w.after?.();
  // in the middle of a loop, before the first name of the prototype and after it
  for (const at of [0, 2, 4]) {
    const v = { ...world(), asked: new Set(), proxy }, go = midway(), none = () => {};
    for (let i = 0; i < N; i++) if (go(v.all[i & 1], at, none) !== 'a b m1 m2 m3 t1 t2 ') told.push(`${what}: wrong before`);
    told.push(`${what}, in the middle at ${at}: ${go(v.all[0], at, () => change(v))}`);
    often(`${what}, after that`, () => go(v.all[0], at, none), 300);
    v.after?.();
  }
}
// changes over and over, each seen by the next loop
{
  const w = world(), names = hot();
  let wrong = 0;
  for (let i = 0; i < 6000; i++) {
    const turn = i >> 5, on = turn & 1;
    if (i % 32 === 0) { if (on) w.mid.flag = 1; else delete w.mid.flag; }
    if (names(w.all[i & 1]) !== `a b m1 m2 m3 ${on ? 'flag ' : ''}t1 t2 `) wrong++;
  }
  told.push(`over and over: ${wrong} wrong`);
}
console.log(told.join('\n'));
