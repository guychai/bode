// `hasOwnProperty` and `o[k]` for the names that `for…in` gives, which machine code takes from the list of the loop: also where the object, its shape or the key is another one by then.
const assert = require('assert');
const has = Object.prototype.hasOwnProperty;
const rounds = (f, n = 400) => { let last; for (let i = 0; i < n; i++) last = f(i); return last; };
const both = (o) => {
  const r = [];
  for (const k in o) {
    if (has.call(o, k)) r.push(k, o[k]);
    if (!Object.hasOwn(o, k)) r.push(`above ${k}`);
    if (o.hasOwnProperty !== undefined && !o.hasOwnProperty(k)) r.push(`not ${k}`, o[k]);
  }
  return r;
};
const want = (make, text) => { const r = rounds(() => both(make())); assert.strictEqual(JSON.stringify(r), text); };

want(() => ({}), '[]');
want(() => ({ a: 1 }), '["a",1]');
want(() => ({ a: 1, b: 2.5, c: 'x', d: null, e: [1], f: -1, g: true }), '["a",1,"b",2.5,"c","x","d",null,"e",[1],"f",-1,"g",true]');
want(() => ({ b: 1, 2: 'two', a: 3, 1: 'one' }), '["1","one","2","two","b",1,"a",3]');
want(() => ({ a: 1, [Symbol('s')]: 5, b: 2 }), '["a",1,"b",2]');
want(() => Object.defineProperty({ a: 1, b: 2, c: 3 }, 'b', { enumerable: false }), '["a",1,"c",3]');
want(() => ({ a: 1, get b() { return this.a + 1; }, c: 3, d: 4, e: 5 }), '["a",1,"b",2,"c",3,"d",4,"e",5]');
want(() => Object.assign(Object.create({ up: 7 }), { a: 1, b: 2 }), '["a",1,"b",2,"above up","not up",7]');
want(() => [5, , 6], '["0",5,"2",6]');
want(() => Object.assign([5], { x: 1, y: 2 }), '["0",5,"x",1,"y",2]');
want(() => new Uint8Array([3, 4]), '["0",3,"1",4]');
want(() => 'hi', '["0","h","1","i"]');
want(() => new Proxy({ a: 1, b: 2 }, {}), '["a",1,"b",2]');
want(() => new Proxy({ a: 1, b: 2 }, { getOwnPropertyDescriptor(t, k) { return k === 'b' ? undefined : Reflect.getOwnPropertyDescriptor(t, k); } }), '["a",1]');
class Point { constructor() { this.x = 1; this.y = 2; this.z = 3; this.w = 4; } len() {} }
want(() => new Point(), '["x",1,"y",2,"z",3,"w",4]');
want(() => { const o = {}; for (let i = 0; i < 40; i++) o[`p${i}`] = i; delete o.p3; for (let i = 4; i < 40; i++) delete o[`p${i}`]; return o; }, '["p0",0,"p1",1,"p2",2]');

// the object changes in the loop
const gone = (i) => { const o = { a: 1, b: 2, c: 3 }, r = []; for (const k in o) { if (k === 'a') delete o[i % 2 ? 'b' : 'c']; r.push(k, has.call(o, k), o[k]); } return r.join(); };
for (let i = 0; i < 400; i++) assert.strictEqual(gone(i), i % 2 ? 'a,true,1,c,true,3' : 'a,true,1,b,true,2');
const own = (i) => { const o = { a: 1, b: 2, c: 3, d: 4 }, r = []; for (const k in o) { if (i % 7 === 0) delete o[k]; r.push(has.call(o, k), o[k]); } return r.join(); };
for (let i = 0; i < 400; i++) assert.strictEqual(own(i), i % 7 === 0 ? 'false,,false,,false,,false,' : 'true,1,true,2,true,3,true,4');
const more = () => { const o = { a: 1, b: 2 }, r = []; for (const k in o) { o[`${k}2`] = 9; r.push(k, o[k], has.call(o, k)); } return r.join(); };
assert.strictEqual(rounds(more), 'a,1,true,b,2,true');
const getter = (i) => { const o = { a: 1, b: 2, c: 3 }, r = []; for (const k in o) { if (i > 350) Object.defineProperty(o, k, { get() { return `got ${k}`; }, configurable: true, enumerable: true }); r.push(o[k]); } return r.join(); };
for (let i = 0; i < 400; i++) assert.strictEqual(getter(i), i > 350 ? 'got a,got b,got c' : '1,2,3');
const written = () => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5 }; for (const k in o) { o[k] = o[k] + 1; o[k] += o[k]; } return JSON.stringify(o); };
assert.strictEqual(rounds(written), '{"a":4,"b":6,"c":8,"d":10,"e":12}');

// the key is that of an earlier round or of another loop, and the object another one of the same shape or not
const earlier = () => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5 }, r = []; let was = 'e'; for (const k in o) { r.push(o[was], o[k]); was = k; } return r.join(); };
assert.strictEqual(rounds(earlier), '5,1,1,2,2,3,3,4,4,5');
const others = [{ a: 10, b: 20, c: 30, d: 40 }, { d: 1, c: 2, b: 3, a: 4 }, { a: 5 }, Object.create({ b: 6 }), [7], Object.assign(() => 1, { a: 8, b: 9, c: 10, d: 11 }), new Proxy({ c: 12 }, {}), 'text', 5];
const wanted = ['10,true,20,true,30,true,40,true', '4,true,3,true,2,true,1,true', '5,true,,false,,false,,false', ',false,6,false,,false,,false', ',false,,false,,false,,false', '8,true,9,true,10,true,11,true', ',false,,false,12,true,,false', ',false,,false,,false,,false', ',false,,false,,false,,false'];
const across = (x) => { const r = []; for (const k in others[0]) r.push(x[k], has.call(x, k)); return r.join(); };
for (let i = 0; i < 4000; i++) assert.strictEqual(across(others[i % others.length]), wanted[i % others.length]);
const nested = () => {
  const o = { a: 1, b: 2 }, p = { a: 3, b: 4, c: 5 }, r = [];
  for (const k in o) {
    for (const j in p) r.push(k + j, o[k], p[j], o[j], p[k], has.call(o, j));
    r.push(o[k], has.call(p, k));
  }
  return r.join();
};
assert.strictEqual(rounds(nested), 'aa,1,3,1,3,true,ab,1,4,2,3,true,ac,1,5,,3,false,1,true,ba,2,3,1,4,true,bb,2,4,2,4,true,bc,2,5,,4,false,2,true');

// as a part of other functions, with what follows a `break`, `continue` and an exception, and in a generator
const pick = (o, not) => { const r = {}; for (const k in o) { if (!has.call(o, k) || k === not) continue; r[k] = o[k]; } return r; };
const create = (i) => { const r = pick({ key: i, a: 1, b: 2, ref: null, c: 'c' }, 'key'); return JSON.stringify(r); };
assert.strictEqual(rounds(create, 3000), '{"a":1,"b":2,"ref":null,"c":"c"}');
const until = (o, stop) => { let s = ''; for (const k in o) { if (k === stop) break; s += o[k]; } for (const k in { z: 0 }) s += has.call(o, k) + (o[k] ?? '?'); return s; };
assert.strictEqual(rounds(() => until({ a: 1, b: 2, c: 3 }, 'c')), '12false?');
const thrown = (o) => { let s = ''; for (const k in o) { try { if (k === 'b') throw o[k]; s += o[k]; } catch (e) { s += `!${e}${o[k]}${has.call(o, k)}`; } } return s; };
assert.strictEqual(rounds(() => thrown({ a: 1, b: 2, c: 3 })), '1!22true3');
function* each(o) { for (const k in o) { const x = yield k; if (has.call(o, k)) yield [k, o[k], x]; } }
const walk = () => { const g = each({ a: 1, b: 2 }), r = []; for (let x = g.next(); !x.done; x = g.next(r.length)) r.push(x.value); return JSON.stringify(r); };
assert.strictEqual(rounds(walk), '["a",["a",1,1],"b",["b",2,3]]');

// own functions of that name are called
const liar = () => { const o = { a: 1, hasOwnProperty: () => false }; let n = 0; for (const k in o) if (o.hasOwnProperty(k)) n++; return n; };
assert.strictEqual(rounds(liar), 0);
