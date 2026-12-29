// However deeply something nests, the process goes on: `deep` has to work as far as in Node with its usual stack and end in a
// RangeError after that; `endless` has to work at any depth, as it does in Node. Prints what is wrong, and "ok".
'use strict';
const vm = require('node:vm'), v8 = require('node:v8'), util = require('node:util');
const r = (text, n) => text.repeat(n);
const run = (source) => vm.runInThisContext(source);
const nest = (n, wrap, inner) => { let v = inner; for (let i = 0; i < n; i++) v = wrap(v); return v; };
const lists = (n) => nest(n, (v) => [v], 1), objects = (n) => nest(n, (v) => ({ v }), 1);
const proxies = (n, target = {}, handler = {}) => nest(n, (v) => new Proxy(v, handler), target);

const deep = {
  parentheses: [2200, (n) => run(r('(', n) + 1 + r(')', n))], arrays: [3250, (n) => run(r('[', n) + r(']', n))], objects: [1700, (n) => run('({a:' + r('{a:', n) + 1 + r('}', n) + '})')],
  blocks: [2600, (n) => run(r('{', n) + r('}', n))], unary: [15000, (n) => run(r('- ', n) + 1)], assignments: [4750, (n) => run('var a;' + r('a=', n) + 1)],
  arrows: [1000, (n) => run(r('()=>', n) + 1)], functions: [500, (n) => run(r('(function(){', n) + r('})', n))], elses: [1600, (n) => run(r('if(0);else ', n) + ';')],
  loops: [1900, (n) => run(r('for(;0;)', n) + ';')], tries: [1450, (n) => run(r('try{', n) + r('}finally{}', n))], templates: [2900, (n) => run(r('`${', n) + 1 + r('}`', n))],
  members: [8900, (n) => run('var q={};q.a=q;q' + r('.a', n))], calls: [4400, (n) => run('var f=()=>f;f' + r('()', n))], optional: [8900, (n) => run('var q={};q.a=q;q' + r('?.a', n))],
  classes: [700, (n) => run(r('(class{static x=', n) + 1 + r('})', n))], patterns: [3250, (n) => run('(' + r('[', n) + 'a' + r(']', n) + ')=>1')],
  powers: [8500, (n) => run(1 + r('**1', n))], recursion: [9500, (n) => { const f = (k) => k && f(k - 1); f(n); }], methods: [2300, (n) => { const f = (k) => k && [1].map(() => f(k - 1)); f(n); }],
  evals: [1000, (n) => { globalThis.level = (k) => k && (0, eval)(`level(${k - 1})`); globalThis.level(n); }], generators: [4000, (n) => { function* g(k) { if (k) yield* g(k - 1); } g(n).next(); }],
  join: [4600, (n) => lists(n).join()], replacer: [2600, (n) => JSON.stringify(lists(n), (_, v) => v)], reviver: [2100, (n) => JSON.parse(r('[', n) + r(']', n), (_, v) => v)],
  clone: [3650, (n) => structuredClone(lists(n))], serialize: [3300, (n) => v8.deserialize(v8.serialize(lists(n)))], proxies: [7750, (n) => proxies(n).a], traps: [1100, (n) => { proxies(n).a = 1; }],
  getters: [2800, (n) => { const o = { get a() { return n-- && o.a; } }; o.a; }],
};
const endless = {
  sum: (n) => run(1 + r('+1', n)) === n + 1, and: (n) => run(r('1&&', n) + 2) === 2, or: (n) => run(r('0||', n) + 2) === 2, choice: (n) => run(r('0?1:', n) + 2) === 2, text: (n) => run('""' + r('+"a"', n)).length === n,
  parse: (n) => JSON.parse(r('[', n) + r(']', n)).length === 1, stringify: (n) => JSON.stringify(lists(n)).length === 2 * n + 1 && JSON.stringify(objects(n)).length === 6 * n + 1,
  bound: (n) => nest(n, (f) => f.bind(null), (a) => a + 1)(2) === 3, made: (n) => new (nest(n, (f) => f.bind(null), class { a = 1; }))().a === 1, through: (n) => proxies(n, (a) => a + 1)(2) === 3,
  isArray: (n) => Array.isArray(proxies(n, [])), prototypes: (n) => nest(n, (p) => Object.create(p), { a: 1 }).a === 1,
  causes: (n) => util.inspect(nest(n, (cause) => new Error('x', { cause }), new Error('y'))).length > 0, promises: (n) => nest(n, (p) => p.then(() => 1), Promise.resolve()) instanceof Promise,
};
const forever = {
  replacing: () => JSON.stringify({}, () => ({ a: 1 })), toJSON: () => { const o = { toJSON: () => ({ o }) }; JSON.stringify(o); }, proxy: () => { const p = new Proxy({}, { get: (t, k, self) => self[k] }); p.a; },
  sort: () => { const f = () => [2, 1].sort(f); f(); }, valueOf: () => { const o = { valueOf: () => +o }; +o; }, prototype: () => { const p = {}; Object.setPrototypeOf(p, new Proxy(p, {})); p.a; },
};

let wrong = 0;
const say = (what) => { wrong++; console.log(what); };
const fails = (what, f) => { try { f(); say(`${what} does not end`); } catch (err) { if (err?.name !== 'RangeError') say(`${what}: ${err}`); } };
for (const [name, [least, f]] of Object.entries(deep)) {
  try { f(least); } catch (err) { say(`${name} at ${least}: ${err}`); }
  fails(name, () => f(1000000));
}
for (const [name, f] of Object.entries(endless)) { try { if (!f(100000)) say(`${name}: wrong result`); } catch (err) { say(`${name}: ${err}`); } }
for (const [name, f] of Object.entries(forever)) fails(name, f);
try { new RegExp(r('(', 3000000) + r(')', 3000000)); say('patterns do not end'); } catch (err) { if (err.name !== 'SyntaxError') say(`pattern: ${err}`); }
if ([3, 1, 2].sort().join() !== '1,2,3' || (0, eval)('1+1') !== 2 || JSON.stringify([{ a: 1 }]) !== '[{"a":1}]') say('the engine is not as it was');
if (wrong === 0) console.log('ok');
process.exitCode = wrong > 0 ? 1 : 0;
