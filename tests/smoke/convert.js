// Conversions that call JavaScript while an operator or built-in function already has other values in hand: a collection must not take those.
// Prints a line for each, to be compared with Node. Run with frequent collections:
//   BODE_GC=100 bode tests/smoke/convert.js
'use strict';
process.env.TZ = 'UTC';
const churn = () => { const k = []; for (let i = 0; i < 260; i++) k.push('text number ' + i, { i }); return k.length; };
const S = (s) => ({ toString() { churn(); return s + churn(); } });      // a text
const N = (n) => ({ valueOf() { churn(); return n; } });                 // a number or BigInt
const P = (p) => { let v = p; return { toString() { churn(); return [v, ''].join(''); } }; }; // exactly this text, a new one
const name = ['Lock', 'Manager'].join('');
const big = (i) => BigInt('9'.repeat(20) + i);
const J = (v) => JSON.stringify(v, (k, x) => (x instanceof Map || x instanceof Set ? [...x] : x));
function* gen(i) { yield { v: i }; churn(); yield [i, { w: i }]; churn(); yield { x: { y: i } }; churn(); }
function* pairs(i) { for (const x of gen(i)) { churn(); yield [x, { v: i, x }]; } }
const spreadable = (i) => ({ get [Symbol.isConcatSpreadable]() { churn(); return true; }, get length() { churn(); return N(2); }, get 0() { churn(); return { e: i }; }, get 1() { churn(); return [i]; } });
const T = {
  add: (i) => name + i + ' operation ' + S('m'),
  addLeft: (i) => S('a') + (name + i),
  addBoth: (i) => S('a' + i) + S('b' + i),
  addAssign: (i) => { let s = name + i; s += S('x'); s += S('y'); return s; },
  addBig: (i) => String(big(i) + N(big(1))),
  addBig2: (i) => String(N(big(i)) + N(big(2))),
  mulBig: (i) => String(N(big(i)) * N(big(3)) - big(i) / N(3n) % N(big(1)) ** 1n),
  shiftBig: (i) => String((big(i) << N(3n)) & N(big(7)) | big(i) >> N(2n)),
  minus: (i) => (name.length + i + '') - N(2) * (i + '7'),
  equal: (i) => [name + i == P(name + i), P(name + i) == name + i, big(i) == N(big(i)), name + i == P('no')].join(),
  less: (i) => [name + i < P(name + 'z'), P(name + i) >= name, N(big(i)) < big(i + 1), name > P('A')].join(),
  template: (i) => `${name}${i} ${S('t')} ${name + i} ${S('u')} end`,
  concat: (i) => (name + i).concat(S('p'), name + i, S('q'), i),
  join: (i) => [name + i, S('j'), 'z' + i, S('k')].join(P('+' + i)),
  replace: (i) => (name + i + 'abc').replace(P('ab'), P('<' + i + '>')),
  replaceAll: (i) => (name + i + 'abcab').replaceAll(P('ab'), P('<' + i + '>')),
  replaceFn: (i) => (name + i + 'abcab').replace(/a(b)/g, (m, x) => S(x)),
  pad: (i) => [(name + i).padEnd(N(30), P('xy' + i)), (name + i).padStart(N(30), P('xy' + i))].join('|'),
  split: (i) => (name + i + ',' + i + ',c').split(P(','), N(2)).join('|'),
  search: (i) => [(name + i).includes(P('Man'), N(1)), (name + i).indexOf(P('a'), N(6)), (name + i).lastIndexOf(P('a'), N(9)), (name + i).startsWith(P('Man'), N(4)), (name + i).endsWith(P('k'), N(4))].join(),
  slice: (i) => [(name + i).slice(N(2), N(8)), (name + i).substring(N(9), N(1)), (name + i).substr(N(3), N(4)), (name + i).at(N(-1)), (name + i).charCodeAt(N(3))].join(),
  repeat: (i) => (name + i).repeat(N(3)),
  compare: (i) => (name + i).localeCompare(P(name + i)) + (name + i).normalize(P('NFD')),
  html: (i) => (name + i).anchor(P('a"' + i)),
  raw: (i) => String.raw({ raw: ['a' + i, P('b' + i), 'c' + i] }, S('r'), S('s')),
  regexp: (i) => String(new RegExp(P('a' + i), P('gi'))) + new RegExp(P('x' + i)).test(P('yx' + i)),
  exec: (i) => { const r = new RegExp('k(M)(.*)', 'g'); r.lastIndex = N(1); return JSON.stringify(r.exec(P(name + i))) + r.lastIndex; },
  match: (i) => JSON.stringify((name + i + name).match(P('Man(.)'))) + [...(name + i + name).matchAll(P('a(.)'))].map((m) => m[1] + m.index).join(),
  symbol: (i) => String(Symbol(P('s' + i))) + Symbol.for(P('f' + i)).description,
  error: (i) => { const e = new Error(P('m' + i), { get cause() { churn(); return 'c' + i; } }); return e.message + e.cause; },
  errorText: (i) => Error.prototype.toString.call({ name: P('N' + i), message: P('M' + i) }),
  key: (i) => { const o = {}; o[P('k' + i)] = name + i; o[P('l' + i)] ??= [name, i].join(); return JSON.stringify(o) + (P('k' + i) in o) + o[P('k' + i)]; },
  keyAssign: (i) => { const o = { ['k' + i]: name + i }; o[P('k' + i)] += S('v'); return JSON.stringify(o); },
  literal: (i) => JSON.stringify({ [P('a' + i)]: name + i, [P('b' + i)]: [i, name].join(), get [P('c' + i)]() { return 1; } }),
  classKey: (i) => { class C { static [P('a' + i)] = name + i; static [P('m' + i)]() { return 'r' + i; } } return Object.getOwnPropertyNames(C).slice(3) + C['a' + i] + C['m' + i]() + C['m' + i].name; },
  define: (i) => { const o = Object.defineProperty({}, P('d' + i), { get enumerable() { churn(); return true; }, get value() { churn(); return 'v' + i; }, get writable() { churn(); return false; } }); return JSON.stringify(Object.getOwnPropertyDescriptors(o)); },
  reflect: (i) => { const o = {}; Reflect.set(o, P('r' + i), 'v' + i); return Reflect.get(o, P('r' + i)) + Reflect.has(o, P('r' + i)) + Reflect.deleteProperty(o, P('r' + i)) + Object.hasOwn(o, P('r' + i)); },
  entries: (i) => JSON.stringify(Object.fromEntries([[P('a' + i), 'x' + i], [P('b' + i), 'y' + i]])),
  assign: (i) => JSON.stringify(Object.assign({}, { get a() { churn(); return 'a' + i; }, get b() { churn(); return 'b' + i; } }, { get c() { churn(); return { d: 'c' + i }; } })),
  spread: (i) => JSON.stringify({ x: 'x' + i, ...{ get a() { churn(); return 'a' + i; }, get b() { churn(); return 'b' + i; } } }),
  json: (i) => JSON.stringify({ ['k' + i]: { toJSON(k) { churn(); return k + S('j'); } }, n: [name + i, { toJSON() { churn(); return 'e' + i; } }] }, (k, v) => { churn(); return v; }, P('  ')),
  parse: (i) => JSON.stringify(JSON.parse(P('{"a' + i + '":["x' + i + '",{"b":"y' + i + '"}]}'), (k, v) => { churn(); return typeof v === 'string' ? k + v : v; })),
  number: (i) => [parseInt(P('1' + i), N(16)), Number(P('0x' + i)), parseFloat(P('1.' + i)), (i * 1000).toString(N(16)), (i / 7).toFixed(N(3))].join(),
  math: (i) => [Math.max(N(i), N(3), P('5')), Math.hypot(N(3), N(4)), Math.atan2(N(1), N(2)), Math.pow(N(i), N(2)), Math.imul(N(i), P('3'))].join(),
  date: (i) => new Date(N(2020), N(1), N(i), P('3')).getTime() + Date.UTC(N(2000), P('2')) + new Date(P('2020-01-02T03:04:05Z')).toISOString(),
  uri: (i) => encodeURIComponent(P('ä ' + i)) + decodeURIComponent(P('%20' + i)) + escape(P('ü' + i)),
  func: (i) => String(new Function(P('a' + i), P('b' + i), P('return a' + i + ' + b' + i))) + new Function(P('a'), P('b'), P('return a + b'))('x' + i, 'y' + i),
  array: (i) => [Array.from({ get length() { churn(); return N(3); }, get 0() { churn(); return 'a' + i; }, 1: 'b' + i }, (x) => x + S('f')).join(), ['a' + i, 'b' + i, 'c'].indexOf('c', N(1)), ['a' + i, 'b' + i, 'c'].slice(N(0), N(2)).join(), ['a' + i, 'b' + i].concat({ get length() { churn(); return 2; }, get 0() { churn(); return 'q' + i; }, get [Symbol.isConcatSpreadable]() { churn(); return true; } }).join()].join('|'),
  splice: (i) => { const a = ['a' + i, 'b' + i, 'c' + i, 'd' + i]; const b = a.splice(N(1), N(2), 'n' + i, 'm' + i, 'o' + i); return a.join() + '|' + b.join() + a.with(N(1), 'w' + i).join() + a.fill('f' + i, N(1), N(2)).join() + a.toSpliced(N(0), N(1)).join(); },
  sort: (i) => ['c' + i, 'a' + i, S('b'), 'd' + i, S('a')].sort().map(String).join() + ['c' + i, 'a' + i, 'd'].sort((a, b) => N(a < b ? -1 : 1)).join(),
  reduce: (i) => ['a' + i, 'b' + i, 'c' + i].reduce((a, b) => a + S(b), 'z' + i) + ['a' + i, 'b' + i].map((x) => { churn(); return x + i; }).filter(() => churn()).join(),
  typed: (i) => new Uint8Array({ length: N(3), get 0() { churn(); return N(i); }, 1: P('7') }).join(P('-' + i)) + Uint8Array.of(N(i), P('9')).fill(N(4), N(1)).join() + new BigInt64Array([1n, 2n]).fill(N(BigInt(i))).join(),
  map: (i) => [...new Map({ *[Symbol.iterator]() { churn(); yield ['a' + i, { v: 'x' + i }]; churn(); yield ['b' + i, { v: 'y' + i }]; } })].map(([k, v]) => k + v.v).join() + [...new Set({ *[Symbol.iterator]() { churn(); yield 'a' + i; churn(); yield 'b' + i; } }).union({ get size() { churn(); return N(1); }, has() { return true; }, *keys() { churn(); yield 'u' + i; } })].join(),
  group: (i) => JSON.stringify(Object.groupBy(['a' + i, 'b' + i, 'a' + i], (x) => P(x[0] + i))),
  destructure: (i) => { const { [P('a' + i)]: a, ...rest } = { ['a' + i]: 'x' + i, get b() { churn(); return 'b' + i; }, get c() { churn(); return 'c' + i; } }; const [p, ...q] = { *[Symbol.iterator]() { yield 'p' + i; churn(); yield 'q' + i; churn(); yield 'r' + i; } }; return a + JSON.stringify(rest) + p + q; },
  call: (i) => ((...a) => a.join())('a' + i, ...{ *[Symbol.iterator]() { yield 'p' + i; churn(); yield 'q' + i; } }, S('z')) + Reflect.apply(String.prototype.concat, 'k' + i, { get length() { churn(); return N(2); }, get 0() { churn(); return '0' + i; }, get 1() { churn(); return '1' + i; } }),
  proxy: (i) => { const p = new Proxy({ a: 'a' + i }, { ownKeys() { churn(); return ['a', 'b' + i]; }, getOwnPropertyDescriptor(t, k) { churn(); return { value: k + i, enumerable: true, configurable: true }; }, get(t, k) { churn(); return k + '=' + i; } }); return JSON.stringify({ ...p }) + Object.entries(p).join() + Object.values(p).join(); },
  intl: (i) => new Intl.NumberFormat(P('en'), { get minimumFractionDigits() { churn(); return N(2); }, get style() { churn(); return P('decimal'); } }).format(N(i * 1000)),
  buffer: (i) => Buffer.concat([Buffer.from('x' + i), Buffer.from('y' + i)]).toString() + require('util').format('%s %d %j', S('f'), N(i), { a: 'j' + i }),
  // ---- objects in hand
  oKey: (i) => { const o = {}; o[P('k' + i)] = { v: i }; o[P('l' + i)] = [i, { w: i }]; o[P('m' + i)] ??= { x: i }; return J(o); },
  oKeyFresh: (i) => { const r = {}; (r.a = { n: i })[P('p' + i)] = { v: { w: i } }; return J(r) + J([{ z: i }[P('z')], { z: { y: i } }[P('z')]]); },
  oLiteral: (i) => J({ [P('a' + i)]: { v: i }, [P('b' + i)]: [{ v: i }], ...{ get c() { churn(); return { v: i }; }, get d() { churn(); return [i]; } } }),
  oMethods: (i) => { const o = { [P('m' + i)]() { return i; }, get [P('g' + i)]() { return { i }; } }; class C { static [P('s' + i)] = { i }; [P('f' + i)] = [i]; [P('m' + i)]() { return i; } } return J([o['m' + i](), o['g' + i], C['s' + i], new C(), new C()['m' + i]()]); },
  oDefine: (i) => { const o = Object.defineProperties({}, { a: { enumerable: true, get value() { churn(); return { v: i }; }, get writable() { churn(); return true; } }, get b() { churn(); return { get get() { churn(); return () => [i]; }, get enumerable() { churn(); return true; }, get set() { churn(); return undefined; } }; } }); return J(o); },
  oCreate: (i) => J(Object.create({ p: i }, { q: { get value() { churn(); return { v: i }; }, get enumerable() { churn(); return true; } } })),
  oApply: (i) => J(Reflect.apply((...a) => a, null, { get length() { churn(); return N(3); }, get 0() { churn(); return { a: i }; }, get 1() { churn(); return [i]; }, get 2() { churn(); return { c: i }; } })) + J(Math.max.apply(null, { length: 2, get 0() { churn(); return N(i); }, get 1() { churn(); return N(3); } })),
  oConstruct: (i) => J(Reflect.construct(Array, { length: 2, get 0() { churn(); return { a: i }; }, get 1() { churn(); return { b: i }; } })) + J(new (function F(...a) { this.a = a; })(...gen(i))),
  oFrom: (i) => J([Array.from(gen(i)), Array.from(gen(i), (x) => { churn(); return { x }; }), Array.from({ length: 3 }, (_, k) => { churn(); return { k }; }), Array.of({ i }, [i])]),
  oIterate: (i) => { const [a, { v } = {}, ...r] = gen(i); const f = ({ p = (churn(), { d: i }), ...q }, ...z) => [p, q, z]; return J([a, v, r, f({ get x() { churn(); return { x: i }; }, get y() { churn(); return [i]; } }, ...gen(i)), [...gen(i), ...gen(i)]]); },
  oArray: (i) => { const a = [{ a: i }, [i], { c: i }]; return J([a.concat(spreadable(i), [{ d: i }]), a.flatMap((x) => { churn(); return [x, { x }]; }), a.map((x) => { churn(); return { x }; }), a.filter(() => churn()), a.slice(N(0), N(2)), a.with(N(1), { w: i }), a.toSpliced(N(1), N(1), { n: i }, { m: i }), a.fill({ f: i }, N(1), N(2)), a.splice(N(0), N(2), { s: i }), a, a.copyWithin(N(0), N(1)), a.at(N(0))]); },
  oLike: (i) => { const like = () => ({ get length() { churn(); return N(3); }, get 0() { churn(); return { a: i }; }, get 1() { churn(); return [i]; }, get 2() { churn(); return { c: i }; } }); const A = Array.prototype; const out = [];
    for (const [m, ...a] of [['toReversed'], ['with', N(1), { w: i }], ['toSpliced', N(1), N(1), { s: i }], ['slice', N(0)], ['map', (x) => { churn(); return { x }; }], ['filter', () => churn()], ['concat', { d: i }], ['flat'], ['flatMap', (x) => { churn(); return [x, { x }]; }], ['find', () => !churn()], ['findLast', () => churn()], ['reduce', (p, x) => { churn(); return { p, x }; }], ['reduceRight', (p, x) => { churn(); return { p, x }; }], ['toSorted', () => { churn(); return N(-1); }], ['at', N(-1)], ['join', P('+')], ['entries'], ['values']]) { const r = A[m].apply(like(), a); out.push(r?.next ? [...r] : r); }
    return J(out); },
  oSpecies: (i) => { class A extends Array { static get [Symbol.species]() { churn(); return A; } } const a = A.from([{ a: i }, { b: i }, { c: i }]); return J([a.map((x) => { churn(); return { x }; }), a.splice(N(0), N(1), { s: i }), a.concat([{ d: i }]), a.slice(N(1)), a.flat(), a.constructor === A]); },
  oFlat: (i) => J([[{ a: i }, { get length() { return 0; } }, [[{ b: i }], new Proxy([{ c: i }, { d: i }], { get(t, k, r) { churn(); return Reflect.get(t, k, r); } })]].flat(N(Infinity)), Array.prototype.concat.call({ i }, new Proxy([{ c: i }], { get(t, k, r) { churn(); return Reflect.get(t, k, r); } }))]),
  oSort: (i) => J([3, 1, 2, 9, 5, 4].map((k) => ({ k, toString() { churn(); return 's' + this.k; } })).sort()) + J([3, 1, 2, 9, 5, 4].map((k) => ({ k: k + i })).toSorted((a, b) => { churn(); return a.k - b.k; })) + J(Array.prototype.sort.call({ length: 4, get 0() { churn(); return { k: 4 }; }, set 0(v) { churn(); }, 1: { k: 3 }, 2: { k: 2 }, 3: { k: 1 } }, (a, b) => { churn(); return N(a.k - b.k); })),
  oEntries: (i) => { const o = { get a() { churn(); return { a: i }; }, get b() { churn(); return [i]; }, c: { d: i } }; return J([Object.entries(o), Object.values(o), Object.assign({}, o), structuredClone(o), Object.fromEntries(new Proxy(Object.entries(o), { get(t, k, r) { churn(); return Reflect.get(t, k, r); } }))]); },
  oGroup: (i) => J([Object.groupBy(gen(i), (x) => P('g' + (x.v ?? '')))]) + J([...Map.groupBy(gen(i), (x) => { churn(); return i; })]),
  oMaps: (i) => { const m = new Map(pairs(i)); m.forEach((v, k) => { churn(); if (v.v === i) m.set({ k }, { n: i }); if (m.size > 6) m.clear(); }); const w = new WeakMap(pairs(i)); const s = new Set(gen(i)); return J([[...m], [...s].map((x) => w.get(x)), [...s.union(new Set(gen(i)))], [...s.symmetricDifference({ size: 2, has() { churn(); return false; }, keys() { churn(); return gen(i); } })]]); },
  oIterators: (i) => J([gen(i).map((x) => { churn(); return { x }; }).filter(() => churn()).take(N(3)).toArray(), gen(i).flatMap((x) => { churn(); return [{ x }, x]; }).drop(N(1)).toArray(), gen(i).reduce((a, x) => { churn(); return { a, x }; }), Iterator.from({ next() { churn(); return this.d ? { done: true } : { value: { v: this.d = i + 1 } }; } }).toArray()]),
  oJson: (i) => J(JSON.parse('{"a":{"b":[1,{"c":2}]},"d":[3,4]}', (k, v) => { churn(); return typeof v === 'number' ? { v, i } : v; })) + JSON.stringify([{ toJSON() { churn(); return { get x() { churn(); return { y: i }; } }; } }, new Proxy({ p: { q: i } }, {})], ['x', 'y', 'p', P('q')]),
  oText: (i) => ['a', 'b'].map((x) => (x + 'xax').replace(/x(a)?/g, () => ({ toString() { churn(); return '<' + i + '>'; } }))).join() + ((s, ...v) => J([s, s.raw, v]))`a${(churn(), { v: i })}b${[i]}c`,
  oRegExp: (i) => { class R extends RegExp { exec(s) { churn(); const m = super.exec(s); churn(); return m; } } return J(['a1b2c3'.replace(new R('([a-z])(\\d)', 'g'), (m, a, b) => ({ toString() { churn(); return b + a + i; } })), 'a1b2c3'.split(new R('\\d')), [...'a1b2'.matchAll(new R('(?<l>[a-z])', 'g'))].map((m) => m.groups), 'a1b2'.match(new R('[a-z]', 'g'))]); },
  oErrors: (i) => { const e = new AggregateError(gen(i), P('m' + i), { get cause() { churn(); return { c: i }; } }); return J([e.errors, e.message, e.cause]); },
  oProxy: (i) => { const p = new Proxy({}, { ownKeys() { churn(); return ['a', 'b', ['c'].join('')]; }, getOwnPropertyDescriptor(t, k) { churn(); return { get value() { churn(); return { k, i }; }, get enumerable() { churn(); return true; }, configurable: true }; }, get(t, k) { churn(); return k === 'toJSON' ? undefined : { k, i }; }, has() { churn(); return true; }, defineProperty(t, k, d) { churn(); return Reflect.defineProperty(t, k, d); } }); const { a, ...r } = p; return J([Object.entries(p), { ...p }, a, r, Object.getOwnPropertyDescriptors(p)]); },
  oTyped: (i) => J([[...new Float64Array(gen(i).map((x) => N(3)))], [...Uint8Array.from({ length: 3 }, (_, k) => N(k + i))], [...new Uint8Array([3, 1, 2]).sort((a, b) => N(a - b))], [...new Uint8Array([3, 1, 2]).map((x) => N(x + 1))]]),
  oClone: (i) => J(structuredClone({ m: new Map(pairs(i)), s: new Set(gen(i)), get g() { churn(); return [{ i }]; }, d: new Date(i), e: { get h() { churn(); return { i }; } } })),
  oInspect: (i) => require('util').inspect({ a: { [require('util').inspect.custom]() { churn(); return { v: i }; } }, m: new Map(pairs(i)), get g() { return 1; } }, { depth: 5, getters: true }),
  oIntl: (i) => J(new Intl.ListFormat(P('en'), { get type() { churn(); return P('disjunction'); } }).formatToParts((function* () { yield 'a' + i; churn(); yield 'b' + i; churn(); yield 'c' + i; })())) + J(Intl.getCanonicalLocales({ get length() { churn(); return 2; }, get 0() { churn(); return P('en-us'); }, get 1() { churn(); return P('de-at'); } })),
  // ---- the program lets go of what the built-in function has in hand
  goneFilter: (i) => { const a = [{ v: i }, [i], { w: i }]; return J(a.filter((x, k) => { a[k] = 0; x = null; return churn(); })); },
  goneFind: (i) => { const f = (m) => { const a = [{ v: i }, [i], { w: [i] }]; return a[m]((x, k) => { a.length = 0; x = null; return churn(); }); }; return J([f('find'), f('findLast'), f('filter')]); },
  goneIterators: (i) => J([gen(i).filter((x) => { x = null; return churn(); }).toArray(), gen(i).find((x) => { x = null; return churn(); }), [...gen(i).take(2)]]),
  goneReverse: (i) => { const o = { length: 4, get 0() { churn(); return { a: i }; }, set 0(v) { churn(); this.x = v; }, get 3() { churn(); return { d: i }; }, set 3(v) { churn(); this.y = v; }, 1: { b: i }, 2: [i] }; Array.prototype.reverse.call(o); return J([o.x, o.y, o[1], o[2]]); },
  gonePop: (i) => { const p = (m) => { const o = new Proxy([{ a: i }, { b: i }], { deleteProperty(t, k) { const r = delete t[k]; churn(); return r; }, set(t, k, v) { t[k] = v; churn(); return true; } }); return Array.prototype[m].call(o); }; return J([p('pop'), p('shift')]); },
  goneSets: (i) => { const s = new Set(gen(i)), t = { size: 9, has(x) { s.clear(); x = null; return churn(); }, *keys() { yield* gen(i + 1); churn(); } }; return J([s.intersection(t), new Set(gen(i)).union(t), new Set(gen(i)).symmetricDifference(t), new Set(gen(i)).difference({ size: 0, has() {}, keys: t.keys })]); },
  goneMaps: (i) => { const m = new Map(); return J([m.getOrInsertComputed?.({ k: i }, () => { churn(); return { c: i }; }), [...m]]); },
  goneTyped: (i) => { const a = new BigInt64Array([1n, 2n, 3n]); return a.filter((x) => { a.fill(0n); x = null; return churn(); }).join() + a.map((x) => { churn(); return BigInt(i); }).join() + new BigInt64Array(3).fill(N(BigInt(i))).join(); },
  goneSort: (i) => { const a = [3, 1, 2, 5, 4].map((k) => ({ k: k + i })); const r = a.toSorted((x, y) => { a.length = 0; const d = x.k - y.k; x = y = null; churn(); return d; }); const b = [3, 1, 2, 5, 4].map((k) => ({ k: k + i })); b.sort((x, y) => { b.length = 0; const d = x.k - y.k; x = y = null; churn(); return d; }); return J([r, b]); },
  goneFields: (i) => { class A { a = (churn(), { v: i }); b = [this.a, (churn(), i)]; ['c' + i] = { a: this.a }; static s = (churn(), { s: i }); static { churn(); this.t = [this.s]; } } return J([new A(), A.s, A.t]); },
  gonePromise: (i) => { const C = function (f) { f((v) => { C.v = v; churn(); }, (v) => { C.e = v; churn(); }); this.p = { i }; }; C.resolve = (x) => ({ then(f) { churn(); f({ x }); churn(); } }); Promise.all.call(C, gen(i)); const v = C.v; Promise.allSettled.call(C, gen(i)); const w = C.v; Promise.any.call(C, gen(i)); return J([v, w, C.v]); },
  goneProxy: (i) => { const p = new Proxy(function () {}, { get apply() { return undefined; } }); const h = { get apply() { churn(); return (t, that, a) => { churn(); return [that, a]; }; }, get construct() { churn(); return (t, a) => { churn(); return { a }; }; } }; const q = new Proxy(p, h).bind({ t: i }, { a: i }, [i]); return J([q({ b: i }), new q({ c: i })]); },
  goneStack: (i) => { const was = Error.prepareStackTrace; Error.prepareStackTrace = (e, sites) => { churn(); return { m: e.message, n: Array.isArray(sites) }; }; try { return J(new Error('m' + i).stack); } finally { Error.prepareStackTrace = was; } },
};
const only = process.argv.slice(2);
for (const k of Object.keys(T)) {
  if (only.length && !only.includes(k)) continue;
  const all = [];
  for (let i = 0; i < 6; i++) { let v; try { v = String(T[k](i)); } catch (e) { v = e.name + ': ' + e.message; } all.push(v); }
  const h = require('crypto').createHash('sha1').update(all.join('\n')).digest('hex').slice(0, 10);
  console.log(k.padEnd(12), h, all[5].slice(0, 100).replaceAll('\n', ' '));
}
