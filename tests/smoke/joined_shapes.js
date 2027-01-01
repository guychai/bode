// Objects of several shapes that come out of a small function on different ways and are taken apart where the ways meet: machine code knows the shape on one way, not on the others.
const own = [{ enter: 1, leave: 2 }, { leave: 3, enter: 4 }, { enter: 5 }, { x: 0, enter: 6, leave: 7 }], fun = () => 1;
function pick(v, k) {
  const e = v[k];
  if (typeof e === 'object') return e;
  if (typeof e === 'function') return { enter: 10, leave: undefined };
  return { enter: v.enter, leave: v.leave };
}
const visitors = [{ a: own[0] }, { a: fun }, { enter: 20, leave: 21 }, { b: 1, a: own[1] }, { a: own[2] }, { a: own[3], enter: 1 }, { leave: 30 }];
function round(change) {
  let sum = 0, none = 0;
  const E = new Array(visitors.length), L = new Array(visitors.length);
  for (let i = 0; i < visitors.length; i++) {
    const { enter, leave } = pick(visitors[i], 'a');
    if (change) change(i);
    E[i] = enter; L[i] = leave;
    if (enter === undefined) none++; else sum += enter;
    if (leave == null) none += 100; else sum += leave;
  }
  return `${sum} ${none} ${E.join()} ${L.join()}`;
}
const first = round(); let same = 0;
for (let i = 0; i < 20000; i++) if (round() === first) same++;
console.log(first, same);
// the same objects get another shape, a getter, other values, and lose a property, before and while the loop is at work
own[0].more = 1; console.log(round());
Object.defineProperty(own[1], 'enter', { get() { return 1000; }, configurable: true }); console.log(round());
console.log(round((i) => { if (i === 2) delete own[1].leave; if (i === 3) own[2].leave = 2000; }));
own[3].enter = 'text'; console.log(round());
Object.defineProperty(Object.prototype, 'leave', { value: 7, configurable: true, writable: true }); console.log(round()); delete Object.prototype.leave;
// what was made on one way is changed before the ways meet
function make(k) { const o = k & 1 ? { a: k, b: 2 } : own[0]; if (k === 29999) { o.c = 5; delete o.a; } return o; }
let s = 0; for (let k = 0; k < 30000; k++) { const { a = -1, b = -2, enter = 0 } = make(k); s += a + b + enter; }
console.log(s);
// and by a conditional expression, whose values share a name at different places
const at = (o) => o.v; let t = 0;
for (let i = 0; i < 60000; i++) { const o = i % 3 ? { v: i & 7, w: 1 } : { w: 1, v: 2 }; t += o.v + (i % 3 ? o : { v: 1 }).v + at(o); }
console.log(t);
