'use strict';
// `a.x = b.y = c = v` in all orders: each place gets the value on the right, whatever setters give back, and what is asked for is that value, too.
const log = [], o = { set s(v) { log.push(v); return 99; }, get s() { return 'got'; } }, list = [0, 0, 0];
let shared = 0;
const see = () => shared;
const all = {
  value: (v) => (o.a = o.b = v), index: (v) => (list[0] = list[1] = v), setter: (v) => (o.s = o.a = v), 'setter within': (v) => (o.a = o.s = v), 'two setters': (v) => (o.s = o.s = v),
  constant: () => (o.a = list[0] = o.s = 7), undefined: () => (o.a = o.b = undefined), name: (v) => { let x; const r = o.a = x = o.b = v; return [r, x]; }, parens: (v) => (o.a = (o.b = (list[2] = (v)))),
  shared: (v) => { shared = v; return o.a = o.b = shared; }, call: (v) => (o.a = o.b = see(v)), sum: (v) => (o.a = o.b = v + 1), 'its own place': (v) => (v = o.a = o.b = v), twice: (v) => [o.a = o.b = v, list[0] = list[1] = v],
  'in the key': (v) => (list[list[0] = 1] = list[list[1] = 2] = v), 'with a sum within': (v) => (o.a = o.n = (o.n = 1, o.n += v)), logical: (v) => (o.a = o.q ||= o.b = v), pattern: (v) => ([o.a, list[0]] = [o.b = v, list[1] = v]),
  'frozen in the middle': (v) => { try { return o.a = Object.freeze([1])[0] = o.b = v; } catch (e) { return [e.constructor.name, o.b]; } },
};
for (const k in all) {
  let r;
  for (let i = 0; i < 400; i++) { log.length = 0; delete o.q; o.a = o.b = o.n = null; r = all[k](i & 1 ? 'text' : i); if (i === 1 || i > 397) console.log(k, JSON.stringify([r, o.a, o.b, list, log])); }
}
// links without end, with something else at the end and in between
const link = (n, s, end) => new Function('o', 'l', 'v', `let x; const r = ${s.repeat(n)}${end}; return [r, o.a, l[0], x];`);
for (const [s, end] of [['o.a=', 'v'], ['l[0]=', '5'], ['o.a=l[0]=', 'undefined'], ['o.a=x=l[0]=', 'v'], ['o.a=(l[0]=', null], ['o.a=', 'v+1'], ['o.s=o.a=', 'v']]) {
  const f = end === null ? new Function('o', 'l', 'v', `const r = ${s.repeat(700)}v${')'.repeat(700)}; return [r, o.a, l[0]];`) : link(700, s, end);
  log.length = 0;
  let r; for (let i = 0; i < 20; i++) r = f(o, list, i);
  console.log(s, JSON.stringify(r), log.length);
}
