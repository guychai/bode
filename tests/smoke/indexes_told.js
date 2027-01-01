'use strict';
// Hot code relies on what prototypes say about an index. Whoever changes that, in whatever way and from wherever, has to tell it: each change is looked for right after it, in code that is hot by then.
const vm = require('vm'), out = [], say = (...a) => out.push(a.join(' '));
const ctx = vm.createContext({ });
const makers = {
  empty: (t) => Object.create(t), named: (t) => { const o = Object.create(t); o.a = 1; return o; }, array: (t) => Object.setPrototypeOf([0, 1], t), list: (t) => { const o = Object.create(t); for (let i = 0; i < 40; i++) o[i + 50] = i; return o; },
  deep: (t) => Object.create(Object.create(t, { own: { value: 1 } })), func: (t) => Object.setPrototypeOf(() => 1, t),
};
// (each way has functions of its own, as one that saw all kinds of objects would rely on less)
const hot = () => ({
  read: new Function('o', 'i', 'return o[i];'), three: new Function('o', 'return o[3];'), has: new Function('o', 'i', 'return i in o;'), text: new Function('o', 'return o["3"];'),
  sum: new Function('o', 'let s = ""; for (let i = 0; i < 5; i++) s += o[i] === undefined ? "." : typeof o[i]; return s;'), count: new Function('o', 'let n = 0; for (const k in o) n++; return n;'),
  put: new Function('make', 't', 'const o = make(t); o[3] = "own"; return o[3] + Object.hasOwn(o, 3);'), fill: new Function('make', 't', 'const o = make(t); let r = ""; for (let i = 0; i < 5; i++) { try { o[i] = i; r += o[i]; } catch { r += "!"; } } return r;'),
});
const changes = [
  ['given', (t) => { t[3] = 'a'; }], ['changed', (t) => { t[3] = 'b'; }], ['deleted', (t) => { delete t[3]; }], ['given 2', (t) => { t[3] = 1; }], ['deleted 2', (t) => { Reflect.deleteProperty(t, '3'); }],
  ['getter', (t) => { let n = 0; Object.defineProperty(t, 3, { get() { return 'got'; }, set(v) { n++; }, configurable: true, enumerable: true }); }], ['another getter', (t) => { Object.defineProperty(t, 3, { get() { return 'got more'; } }); }],
  ['value', (t) => { Object.defineProperty(t, 3, { value: 'v', writable: true }); }], ['read only', (t) => { Object.defineProperty(t, 3, { writable: false }); }], ['deleted 3', (t) => { delete t[3]; }],
  ['target', (t) => { new Proxy(t, {})[3] = 'p'; }], ['target changed', (t) => { Reflect.set(new Proxy(t, {}), 3, 'q'); }], ['target defined', (t) => { Object.defineProperty(new Proxy(t, {}), 3, { get() { return 'pg'; }, configurable: true }); }], ['target deleted', (t) => { delete new Proxy(t, {})[3]; }],
  ['other context', vm.runInContext('((t) => { t[3] = "c"; })', ctx)], ['other context deletes', vm.runInContext('((t) => { delete t[3]; })', ctx)], ['other context defines', vm.runInContext('((t) => { Object.defineProperty(t, 3, { get() { return "cg"; }, configurable: true }); })', ctx)],
  ['other context, hot', vm.runInContext('((t) => { for (let i = 0; i < 300; i++) { delete t[3]; t[3] = i; } })', ctx)], ['assign', (t) => { delete t[3]; Object.assign(t, { 3: 'as' }); }], ['moved up', (t) => { delete t[3]; Object.setPrototypeOf(t, { 3: 'up' }); }],
  ['moved back', (t) => { Object.setPrototypeOf(t, null); }], ['many', (t) => { for (let i = 0; i < 60; i++) t[i] = i; }], ['fewer', (t) => { for (let i = 0; i < 60; i++) delete t[i]; }], ['push', (t) => { t.length = 3; Array.prototype.push.call(t, 'pushed'); }], ['splice', (t) => { Array.prototype.splice.call(t, 3, 1); }], ['frozen', (t) => { t[3] = 'f'; Object.freeze(t); }],
];
for (const [name, make] of Object.entries(makers)) for (const inner of ['here', 'there']) {
  const t = inner === 'here' ? { base: 1 } : vm.runInContext('({ base: 1 })', ctx), h = hot(), o = make(t), seen = [];
  const look = () => {
    const r = [String(h.read(o, 3)), String(h.three(o)), h.has(o, 3), String(h.text(o)), h.sum(o), h.count(o)];
    let p; try { p = h.put(make, t); } catch (e) { p = e.constructor.name; } r.push(p, h.fill(make, t)); return r.join(' ');
  };
  for (let i = 0; i < 400; i++) look();
  const say2 = (w) => { const first = look(); let same = true; for (let i = 0; i < 60; i++) if (look() !== first) same = false; seen.push(w + ': ' + first + (same ? '' : ' CHANGES')); };
  say2('before'); for (const [w, f] of changes) { f(t); say2(w); }
  say(name, inner, '\n  ' + seen.join('\n  '));
}
console.log(out.join('\n'));
