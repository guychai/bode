'use strict';
// Hot code relies on what prototypes say about an index. Whoever changes that, in whatever way and from wherever, has to tell it: each change is looked for right after it, in code that is hot by then.
const vm = require('vm'), out = [], say = (...a) => out.push(a.join(' '));
const ctx = vm.createContext({ });
// first of all, as code stops to rely on the absence of indexes once prototypes got some a few times
for (const [state, change] of [['absent', (t) => { t[3] = 'new'; }], ['gap', (t) => { Object.defineProperty(t, 3, { get() { return 'got'; } }); }]]) {
  const t = { base: 1 }; if (state === 'gap') { t[1] = 'one'; t[2] = 'two'; t[5] = 'five'; }
  const x = { o: Object.setPrototypeOf((function () { return arguments; })(7, 8), t) }, f = new Function('x', 'let r; for (let i = 2; i < 4; i++) r = x.o[i]; return String(r);');
  let was; for (let i = 0; i < 5000; i++) was = f(x);
  change(t); say('first', state, was, f(x), f(x));
}
const makers = {
  empty: (t) => Object.create(t), named: (t) => { const o = Object.create(t); o.a = 1; return o; }, array: (t) => Object.setPrototypeOf([0, 1], t), list: (t) => { const o = Object.create(t); for (let i = 0; i < 40; i++) o[i + 50] = i; return o; },
  deep: (t) => Object.create(Object.create(t, { own: { value: 1 } })), func: (t) => Object.setPrototypeOf(() => 1, t), args: (t) => Object.setPrototypeOf((function () { return arguments; })(7, 8), t), over: (t) => Object.create(Object.setPrototypeOf((function () { return arguments; })(), t)),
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
// the same with one reader alone, one prototype and one change: nobody else asked for anything, so that who relies on least has to hear of it by itself
const changesFrom = {
  absent: {
    given: (t) => { t[3] = 'a'; }, getter: (t) => { Object.defineProperty(t, 3, { get() { return 'got'; }, configurable: true }); }, 'read only': (t) => { Object.defineProperty(t, 3, { value: 'r', configurable: true }); },
    target: (t) => { new Proxy(t, {})[3] = 'p'; }, 'other context': vm.runInContext('((t) => { t[3] = "c"; })', ctx), another: (t) => { t[4] = 'x'; }, above: (t) => { Object.setPrototypeOf(t, { 3: 'up' }); },
  },
  there: {
    changed: (t) => { t[3] = 'b'; }, deleted: (t) => { delete t[3]; }, getter: (t) => { Object.defineProperty(t, 3, { get() { return 'got'; } }); }, 'read only': (t) => { Object.defineProperty(t, 3, { writable: false }); },
    target: (t) => { delete new Proxy(t, {})[3]; }, 'other context': vm.runInContext('((t) => { delete t[3]; })', ctx), before: (t) => { delete t[1]; }, redefined: (t) => { Object.defineProperty(t, 3, { value: 'n', enumerable: false }); },
  },
};
const alone = {
  read: 'return String(x.o[3]);', computed: 'let r; for (let i = 2; i < 4; i++) r = x.o[i]; return String(r);', has: 'return String(3 in x.o);', text: 'return String(x.o["3"]);', loop: 'let n = ""; for (const k in x.o) n += k; return n;',
  put: 'const o = x.make(x.t); try { o[3] = "own"; } catch { return "!"; } return o[3] + Object.hasOwn(o, 3);', fill: 'const o = x.make(x.t); let r = ""; for (let i = 0; i < 5; i++) { try { o[i] = i; r += o[i]; } catch { r += "!"; } } return r;',
  own: 'return String(Object.hasOwn(x.o, 3)) + x.o.base;', array: 'const l = [0, 1]; if (x.list) Object.setPrototypeOf(l, x.t); return String(l[3]);',
};
changesFrom.gap = changesFrom.absent;
for (const maker of ['empty', 'named', 'deep', 'list', 'args', 'over']) for (const [state, ways] of Object.entries(changesFrom)) for (const [reader, body] of Object.entries(alone)) {
  const row = [];
  for (const [w, change] of Object.entries(ways)) {
    const t = { base: 1 }; if (state !== 'absent') { t[1] = 'one'; t[2] = 'two'; if (state === 'there') t[3] = 'three'; t[5] = 'five'; }
    const make = makers[maker], x = { o: make(t), t, make, list: true }, f = new Function('x', '"use strict"; ' + body);
    let was; for (let i = 0; i < 150; i++) was = f(x);
    change(t); const now = f(x); let same = true; for (let i = 0; i < 20; i++) if (f(x) !== now) same = false;
    row.push(`${w}: ${was} > ${now}${same ? '' : ' CHANGES'}`);
  }
  say(maker, state, reader, '|', row.join(' | '));
}
console.log(out.join('\n'));
