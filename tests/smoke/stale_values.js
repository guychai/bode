'use strict';
// What a program is done with has to go while it works on the next thing, without a call of gc(): large trees that callbacks touched in all kinds of ways, and then a long job.
// The collector looks through the native stack for objects that Blood code has in hand, and frames that only wait there still had values of long before.
const { setTimeout: wait } = globalThis, fs = require('fs'), assert = require('assert');
let seed = 1;
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const tree = (n) => n === 0 ? { leaf: n } : { left: tree(n - 1), right: tree(n - 1), n };
const churn = (n) => { let s = 0; for (let i = 0; i < n; i++) s += [i, { i }].length; return s; };
const P = [
  's += String({ toString: () => t.n })', 's += [t].map((x) => x.n)[0]', 's += `${[t, t].indexOf(t)}`', 's += Object.keys(t).length', 's += t.left.n + t["n"]', 's += JSON.stringify(t.left.left.left.left.left).length',
  'const { left, ...rest } = t; s += rest.n', 's += typeof t.nothing', 's += "left" in t', 's += Object.assign({}, t).n', 's += new Map([[t, 1]]).get(t)', 's += Boolean(t)', 's += !!t.left', 's += (() => t.n)()', 's += [...[t]].length',
  's += Reflect.get(t, "n")', 's += Boolean((() => t)())', 'for (const k in t) s += k', 's += "a".replace("a", () => t.n)', 's += new (class { constructor(x) { this.x = x; } })(t).x.n', 's += Object.getOwnPropertyDescriptor(t, "n").value', 's += t.hasOwnProperty("n")', 's += [3, 1].sort(() => t.n)[0]', 's += (t ?? 1).n', 'try { t.x.y; } catch { s += 1; }', 's += [[t]].flat()[0].n', 's += { get n() { return t.n; } }.n', 's += [t].filter(Boolean).length', 's += Array.from([t], (x) => x.n)[0]',
];
const pick = () => { let t = ''; for (let i = 1 + rnd(6); i--;) t += `{ ${P[rnd(P.length)]}; }\n`; return t; };
const late = [];
(async () => {
  for (let k = 0; k < 24; k++) {
    let ref;
    const body = new Function('t', 's', `${pick()} return s;`), after = new Function('t', 's', `${pick()} return s;`);
    const begin = [setImmediate, process.nextTick, queueMicrotask, (f) => wait(f, 1), (f) => fs.stat('/', f)][rnd(5)];
    await new Promise((r) => begin(() => { const t = tree(9); ref = new WeakRef(t); body(t, ''); if (rnd(2)) Promise.resolve(t).then((t) => after(t, '')); setImmediate(r); }));
    await new Promise((r) => setImmediate(r));
    await null;
    churn(5e5);
    if (ref.deref()) late.push(k);
  }
  // (the number of one may be half of some address by chance)
  assert.ok(late.length <= 1, `still there: ${late}`);
})();
