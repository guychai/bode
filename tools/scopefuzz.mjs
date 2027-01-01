#!/usr/bin/env node
// Random functions that are hot and whose scopes change late: sloppy `eval` that declares, assigns and deletes, `with` over objects that get and lose
// names, `arguments`, closures over all of that, and globals that come and go. bode has to agree with Node with and without machine code.
//
//   node tools/scopefuzz.mjs [--closures] [--count N] [--seed N] [--bin PATH] [--node PATH] [--jobs N] [--seconds N] [--show N] [--case SEED]
//
// --closures  instead of all that: functions without `eval` and `with` that share variables, made before and after these are written, in loops, on conditions, in classes,
//            heads of loops, defaults and `finally`, and called at once or much later; also where each function waits for its first call (see late.blood)
// --seconds  begins no program after that time (default 50)
// --case     prints the program of one seed, and what differs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectJit } from './jit_check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A program: function f is called 200 times, and says what it sees; at 80, 120 and 160 the world around it changes, and its evals get other texts from 20, 60, 100 or 150 on. */
function make(seed) {
  let s = seed * 2654435761 >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const R = (n) => Math.floor(rnd() * n), of = (l) => { const x = l[R(l.length)]; return typeof x === 'function' ? x() : x; };
  const names = ['a', 'b', 'c', 'd', 'x', 'y', 'z', 'g0']; let depth = 0; const v = () => of(names);
  const lit = () => of(['1', '2.5', '"s"', 'true', 'null', 'undefined', '-0', '[1]', '({ v: 3 })', '7n', 'n', 'n & 7', '1e10']);
  const e = () => { if (depth > 3) return of([v, lit]); depth++; const t = of([v, v, v, lit, () => `(${v()} + ${e()})`, () => `(${v()} = ${e()})`, () => `typeof ${v()}`, () => `${v()}++`, () => `(${v()} += 1)`, () => `(() => ${e()})()`, () => `(${v()} ??= ${e()})`,
    () => `arguments[${R(3)}]`, () => 'arguments.length', () => `(arguments[${R(3)}] = ${e()})`, () => `delete ${v()}`, () => `delete arguments[${R(3)}]`, () => `k${R(2)}?.(${e()})`, () => `(${e()} < ${e()})`, () => `(${e()}, ${e()})`, () => `eval(${JSON.stringify(e())})`, () => `[${e()}, ${e()}]`, () => `({ ${v()} })`, 'typeof this', 'new.target']); depth--; return t; };
  const evalText = () => of([() => `var ${v()} = ${e()}`, () => `var ${v()}`, () => `function ${v()}() { return ${lit()}; }`, () => `let ${v()} = ${e()}; ${e()}`, () => `delete ${v()}`, e, e, () => `{ function ${v()}() { return ${e()}; } }`, () => `"use strict"; var ${v()} = ${e()}; ${e()}`, () => `k${R(2)} = () => ${e()}`, () => `for (var ${v()} of [1, 2]);`, () => `try { throw 5 } catch (${v()}) { var ${v()} = ${e()}; }`, () => `arguments = ${lit()}`, () => `var arguments = ${lit()}`, () => `class ${v()} {}; ${e()}`]);
  const obj = () => of(['w0', 'w1', 'w2', () => `({ ${v()}: ${lit()} })`, 'globalThis', () => `Object.create(w${R(3)})`]);
  const st = (d) => of([() => `say(${e()});`, () => `say(${e()});`, () => `${e()};`, () => `say(eval(T[${R(6)}][n < ${of([20, 60, 150])} ? 0 : n % 4]));`, () => `say(eval(T[${R(6)}][n < 100 ? 0 : n % 4]));`,
    ...(d > 2 ? [] : [() => `with (${obj()}) { ${st(d + 1)} ${st(d + 1)} }`, () => `with (${obj()}) { ${st(d + 1)} }`, () => `{ let ${v()} = ${e()}; ${st(d + 1)} k0 = () => ${e()}; ${st(d + 1)} }`, () => `for (let i = 0; i < 3; i++) { ${st(d + 1)} ${st(d + 1)} }`, () => `for (let ${v()} of [1, "q"]) { ${st(d + 1)} k1 = () => ${v()}; }`, () => `try { ${st(d + 1)} ${st(d + 1)} } catch (${v()}) { ${st(d + 1)} }`, () => `if (n > ${of([10, 90, 140])}) { ${st(d + 1)} }`, () => `(function (${v()}) { ${st(d + 1)} ${st(d + 1)} })(${e()});`, () => `((${v()}) => { ${st(d + 1)} })(${e()});`]),
    () => `var ${v()} = ${e()};`, () => `var ${v()};`, () => `k${R(2)} = () => ${e()};`, () => `say(k${R(2)}?.());`, () => `${v()} = ${e()};`]);
  const world = () => of([() => `w${R(3)}.${v()} = ${lit()};`, () => `delete w${R(3)}.${v()};`, () => `Object.defineProperty(w${R(3)}, '${v()}', { get() { return n; }, set(q) { say(q); }, configurable: true });`, () => `w${R(3)}[Symbol.unscopables] = { ${v()}: ${of(['true', 'false'])} };`, () => `globalThis.${v()} = ${lit()};`, () => `delete globalThis.${v()};`, () => `Object.setPrototypeOf(w${R(3)}, w${R(3)});`, () => `Object.freeze(w${R(3)});`]);
  // (not a pattern or a rest: there V8 lets `var` in an eval make a new variable beside the parameter, against the standard)
  const params = of(['a, b, c', 'a, b = a, c', 'a, b, c, d', 'a, b, c = eval("var d = 5; a")', 'a, b, c = () => a', '', 'a']);
  const body = Array.from({ length: 4 + R(5) }, () => { const t = st(0); return R(4) ? `try { ${t} } catch (e1) { say(e1?.name + ' ' + e1?.message); }` : t; }).join('\n  ');
  return `var log = [], sum = 0, n = 0, k0, k1, ops = 0; var g0 = 1;
${names.slice(0, 7).filter(() => R(6)).map((q) => `globalThis.${q} = ${lit().replace('n & 7', '3')};`).join(' ')}
const show = (v, d = 0) => { try { return typeof v === 'function' ? 'fn' : typeof v === 'bigint' ? v + 'n' : Object.is(v, -0) ? '-0' : v && typeof v === 'object' ? (v === globalThis ? 'global' : v === w0 || v === w1 || v === w2 ? 'w' : d > 2 ? '..' : Array.isArray(v) ? '[' + v.slice(0, 5).map((x) => show(x, d + 1)).join() + ']' : Object.keys(v).slice(0, 5).map((q) => q + ':' + show(v[q], d + 1)).join()) : typeof v === 'string' ? v.slice(0, 40) : String(v); } catch (e) { return '!' + e?.name; } };
const say = (v) => { if (++ops > 60) return; log.push(n + ' ' + show(v)); return v; };
const w0 = { a: 1, x: 'wx' }, w1 = { b: 2, g0: 5, c: null }, w2 = { __proto__: { d: 4 }, y: 1.5 };
const T = ${JSON.stringify(Array.from({ length: 6 }, () => [e(), evalText(), evalText(), evalText()]))};
function f(${params}) {
  ${body}
  return ${e()};
}
const all = [];
for (; n < 200; n++) { ops = 0; log = [];
  if (n === 80 || n === 120 || n === 160) { try { if (n === 80) { ${world()} } if (n === 120) { ${world()} ${world()} } if (n === 160) { ${world()} } } catch (e) { say(e?.name); } }
  try { say(${params.startsWith('{') ? 'f({ a: n, b: n & 3 }, 2)' : `f(n, ${of(['n & 3', '"p"', '1.5'])}${of(['', ', 9', ', 9, 10'])})`}); } catch (e) { say('T ' + e?.name + ' ' + (e instanceof Error ? e.message : show(e))); }
  let text = log.join(';'); let h = 0; for (let i = 0; i < text.length; i++) h = h * 31 + text.charCodeAt(i) | 0; all.push(h); if (n % 40 === 39 || n === 0 || n === 121 || n === 81) console.log(n, text.slice(0, 1500)); }
console.log(all.join());
`; }

/** A program of some functions that are called often: what they leave in `k` are functions that use their variables, and is called then and at the end. */
function makeClosures(seed) {
  let s = seed * 2654435761 >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const R = (n) => Math.floor(rnd() * n), of = (l) => { const x = l[R(l.length)]; return typeof x === 'function' ? x() : x; };
  const ALL = ['a', 'b', 'c', 'd', 'x', 'y', 'u', 'w'];
  // Every second function is spare: few variables, many writes to them, and one or two functions that only read them, made now and then. Where many share a variable its scope
  // stays in any case, and a mistake in the order of things would not show. For the same reason nothing further on in the text writes to what such a function has used (mostly):
  // then a write that comes after it all the same is one that runs in another order than it is written.
  let NAMES = ALL, spare = false, left = 0, used = new Set();
  // the blocks around, each with the names it declares for itself; `fn` starts a function, whose `var`s are in `vars`
  let blocks = [], deep = 0, strict = false;
  // (a name that was used already is seldom declared in the same block: most functions would end there with an error)
  const v = () => { const x = of(NAMES); for (let i = blocks.length - 1; i >= 0; i--) { if (blocks[i].own.has(x) || blocks[i].vars.has(x)) break; blocks[i].used.add(x); } return x; };
  const fresh = () => { const b = blocks.at(-1), early = R(40) === 0, l = NAMES.filter((x) => !b.own.has(x) && !b.vars.has(x) && (early || !b.used.has(x))); return l.length ? of(l) : null; };
  const own = () => { const x = fresh(); if (x) blocks.at(-1).own.add(x); return x; };
  const forVar = () => {
    const l = NAMES.filter((x) => { for (let i = blocks.length - 1; i >= 0; i--) { if (blocks[i].own.has(x)) return false; if (blocks[i].fn) return true; } return true; });
    if (!l.length) return null;
    const x = of(l);
    for (let i = blocks.length - 1; i >= 0; i--) { blocks[i].vars.add(x); if (blocks[i].fn) break; }
    return x;
  };
  const inside = (fn, names, f) => { blocks.push({ own: new Set(names), vars: new Set(), used: new Set(), fn }); deep++; const r = f(); deep--; blocks.pop(); return r; };
  const lit = () => of(['1', '2.5', '"s"', 'null', 'undefined', '-0', '[1, 2]', '({ p: 3, q: "q" })', 'n', 'n & 7', 'n % 3']);
  const when = () => of(['n % 3 === 1', 'n > 150', 'n & 1', () => `${v()}`, 'n === 77', 'true']);
  /** A function as an expression. */
  const reads = () => { const l = [v(), v()].slice(R(2)); if (R(6)) for (const x of l) used.add(x); return l.length > 1 ? `[${l}]` : l[0]; };
  const to = () => { const l = spare ? NAMES.filter((x) => !used.has(x)) : []; return l.length ? of(l) : spare ? 'z9' : v(); };
  const fun = () => (spare ? `() => ${reads()}` : deep > 5 ? `() => ${v()}` : of([() => `() => ${e()}`, () => `() => ${e()}`, () => `() => ${e()}`, () => `() => [${v()}, ${v()}]`, () => `(q) => q + ${v()}`, () => { const x = v(); return inside(true, [], () => `(${x} = ${e()}) => ${e()}`); }, () => `() => { ${write()}; return ${v()}; }`,
    () => inside(true, [], () => `function () { ${body(1)} return ${e()}; }`), () => inside(true, [], () => `() => { ${body(1)} return ${e()}; }`), () => { const x = v(); return inside(true, [], () => `function ${x}() { ${body(1)} return typeof ${x} + ${e()}; }`); }]));
  const write = () => of([() => `${to()} = ${e()}`, () => `${to()} += 1`, () => `${to()}++`, () => `[${to()}, ${to()}] = [${e()}, ${e()}]`, () => `({ p: ${to()}, q: ${to()} = ${e()} } = { p: ${e()} })`, () => `(${to()}) = ${e()}`, () => `${to()} ??= ${e()}`, () => `${to()} &&= ${e()}`]);
  const e = () => { if (spare) return of([v, lit, lit, () => `(${v()} + 1)`]); if (deep > 4) return of([v, lit]); deep++; const t = of([v, v, v, lit, () => `(${v()} + ${e()})`, () => `(${write()})`, () => `typeof ${v()}`, () => `(${fun()})()`, () => `[1, 2].map(${fun()})`, () => `(${when()} ? ${e()} : ${fun()})`, () => `(${when()} && ${fun()})`, () => `{ m() { return ${e()}; }, get p() { return ${e()}; } }`.replace(/^/, '(').replace(/$/, ')') + of(['.m()', '.p', '']),
    () => `(${e()}, ${e()})`, () => `later(${fun()})`, () => `\`\${${e()}}\``]); deep--; return t; };
  const block = (f, names = []) => `{ ${inside(false, names, f)} }`;
  // what runs in another order than it is written: here stand writes, and functions that are only made now and then
  const seldom = () => (!spare ? `(${when()} ? later(${fun()}) : 0)` : left-- > 0 ? `(${of(['n & 1', 'n % 3 === 1', 'n > 150', 'n % 5 > 1'])} ? later(${fun()}) : 0)` : `(${to()} = ${e()})`), some = () => of([() => `(${to()} = ${e()})`, () => `(${to()} = ${e()})`, () => `${to()}++`, seldom, seldom, e]);
  const key = () => `[(${some()}, ${of(['"p"', '"q"', '0', 1])})]`, place = () => of([to, to, () => `O${key()}`, () => `O${key()}`]), may = () => of(['', () => ` = ${some()}`, () => ` = ${some()}`]);
  const pattern = () => of([() => `[${place()}${may()}]`, () => `[${place()}${may()}, ${place()}${may()}]`, () => `[, ...${place()}]`, () => `{ ${key()}: ${place()}${may()} }`, () => `{ p: ${place()}${may()}, ${key()}: ${place()}${may()} }`,
    () => `[[${place()}${may()}] = (${some()}, [])]`, () => `{ q: { ${key()}: ${place()} } = (${some()}, {}) }`]);
  const valued = (p) => `(${some()}, ${of([seldom, some])}, ${p[0] === '[' ? of(['[]', '[1]', '[[4], 5]']) : of(['{}', '{ p: 1 }', '{ q: { p: 2 }, 0: 3 }'])})`;
  const places = () => { const p = pattern(); return [p, valued(p)]; };
  // (declared: names alone, each once)
  const declared = () => { const x = own(), y = own(); return y ? of([() => [`[${x}${may()}, ${y}${may()}]`, valued('[')], () => [`{ ${key()}: ${x}${may()}, ${key()}: ${y}${may()} }`, valued('{')]]) : null; };
  const cases = () => {
    const l = Array.from({ length: 2 + R(3) }, () => `case ${of([() => R(5), () => `(${some()}, ${R(5)})`, () => `(${some()}, ${R(5)})`, some])}: ${body(2)} ${of(['break;', 'break;', ''])}`);
    if (R(3)) l.splice(R(l.length + 1), 0, `default: ${body(2)} ${of(['break;', ''])}`);
    if (R(3) === 0 && (!spare || left-- > 0)) { const x = spare ? 'z' : own(); if (x) { l.splice(spare ? l.length : R(l.length + 1), 0, `case ${R(5)}: function ${x}() { ${inside(true, [], () => `return ${spare ? reads() : e()}`)}; } ${body(1)}`); l.splice(R(l.length + 1), 0, `case ${R(5)}: ${write()}; ${spare ? 'later' : 'k.push'}(${x}); ${body(1)}`); } }
    return l.join(' ');
  };
  // (a loop whose variable the body writes to may never end)
  const round = (f) => `{ if (--fuel < 0) break; ${inside(false, [], f)} }`;
  const reassigned = () => { const [p, q] = places(); return `(${p} = ${q});`; }, chosen = () => `switch (n % 5) { ${inside(false, [], cases)} }`;
  const st = () => (spare ? of([() => `say(${e()});`, () => `${write()};`, () => `${write()};`, () => `${seldom()};`, reassigned, reassigned, reassigned, () => `O${key()} ${of(['=', '+=', '??='])} ${some()};`, () => `say([${some()}, ${some()}]);`,
    () => `say({ ${key()}: ${some()}, ${key()}: ${some()} });`, () => `if (${of(['n & 1', 'n % 3', 'n > 90'])}) return ${e()};`, ...(deep > 2 ? [] : [chosen, chosen, chosen, chosen, () => `if (n & ${of([1, 2, 4])}) ${block(() => body(2))} else ${block(() => body(2))}`,
      () => { const [p, q] = places(); return `for (${p} of [${q}, ${q}]) ${round(() => body(1))}`; }, () => { const [p, q] = places(); return `for (${p} of ${seldom()} ? [] : [${q}]) ${round(() => body(1))}`; },
      () => `try ${block(() => `${body(1)} if (n & 1) throw ${some()}; ${body(1)}`)} catch ${block(() => body(2))} finally ${block(() => body(1))}`])]) : of([() => `say(${e()});`, () => `say(${e()});`, () => `${write()};`, () => `${write()};`, () => `k.push(${fun()});`, () => `k.push(${fun()});`, () => `k.push(${fun()});`,
    () => { const x = own(); return x ? `${of(['let', 'const'])} ${x} = ${e()};` : ''; }, () => { const x = own(); return x ? `const ${x} = ${e()};` : ''; }, () => { const x = own(); return x ? `let ${x};` : ''; }, () => { const x = own(); return x ? `const ${x} = ${fun()};` : ''; },
    () => { const x = own(), y = own(); return y ? `const { p: ${x} = ${e()}, q: ${y} = ${fun()} } = ${of(['{}', '{ p: 1 }', '{ q: n }'])};` : x ? `let [${x}] = [${e()}];` : ''; },
    () => { const x = forVar(); return x ? `var ${x} = ${e()};` : ''; }, () => { const x = forVar(); return x ? `var ${x};` : ''; }, () => (blocks.filter((b) => b.fn).length > 1 ? '' : `say(k[k.length - ${1 + R(3)}]?.(n));`),
    () => { const [p, q] = places(); return `(${p} = ${q});`; }, () => { const [p, q] = places(); return `say((${p} = ${q}));`; }, () => { const d = declared(); return d ? `${of(['let', 'const'])} ${d[0]} = ${d[1]};` : ''; },
    () => `O${key()} ${of(['=', '+=', '??='])} ${some()};`, () => `say([${some()}, ${some()}, ${some()}]);`, () => `say({ ${key()}: ${some()}, ${key()}: ${some()} });`, () => `say(\`\${${some()}} \${${some()}}\`);`,
    ...(deep > 3 ? [] : [() => `switch (${of(['n % 5', some])}) { ${inside(false, [], cases)} }`, () => `switch (n % 5) { ${inside(false, [], cases)} }`, () => `switch (n % 5) { ${inside(false, [], cases)} }`,
      () => { const [p, q] = places(); return `for (${p} of [${q}, ${q}]) ${round(() => body(2))}`; }, () => `for (O${key()} of [${some()}, 2]) ${round(() => body(2))}`, () => `for (O${key()} in { r: ${some()}, t: 2 }) ${round(() => body(1))}`,
      () => inside(false, [], () => { const d = declared(); return d ? `for (${of(['let', 'const'])} ${d[0]} of [${d[1]}, ${d[1]}]) ${round(() => body(2))}` : ''; }),
      () => `if (${when()}) ${block(() => body(2))}`, () => `if (${when()}) ${block(() => body(1))} else ${block(() => body(2))}`, () => `if (${when()}) return ${of([e, fun])};`, () => block(() => body(3)),
      () => { const i = v(); return `for (let ${i} = 0; ${i} < 3; ${i}++) ${round(() => body(2))}`; }, () => { const i = v(); return `for (let ${i} = 0, z = ${fun()}; ${i} < 2; ${i}++) ${round(() => `k.push(z); ${body(1)}`)}`; },
      () => `for (const ${v()} of [1, ${e()}]) ${round(() => body(2))}`, () => `for (const ${v()} in { r: 1, t: 2 }) ${round(() => body(2))}`, () => `for (const [${v()}, z = ${fun()}] of [[1], [2, 3]]) ${round(() => body(2))}`, () => `for (${v()} of [n, 5]) ${round(() => body(2))}`,
      () => { const x = forVar(); return x ? `for (var ${x} of [n, 6]) ${round(() => body(2))}` : ''; }, () => `for (let z = 0; z++ < 3;) ${round(() => `${body(1)} if (${when()}) ${of(['continue', 'break'])}; ${body(1)}`)}`, () => `{ let z = 0; while (z++ < 2) ${round(() => body(2))} }`, () => `{ let z = 0; do ${round(() => body(2))} while (z++ < 1); }`,
      () => `switch (n % 4) { case 0: ${inside(false, [], () => `${body(1)} case ${1 + R(2)}: ${body(1)} ${of(['break;', ''])} default: ${body(1)}`)} }`, () => { const x = v(); return `try ${block(() => `${body(1)} if (${when()}) throw ${e()}; ${body(1)}`)} catch (${x}) ${block(() => body(2), [x])}`; },
      () => `try ${block(() => body(2))} finally ${block(() => body(1))}`, () => { const b = blocks.at(-1); if (b.fns?.size > 1) return ''; const x = own(); return x ? `function ${x}() { ${inside(true, [], () => `${body(1)} return ${e()}`)}; }` : ''; },
      () => { const x = own(); return x ? `class ${x} { m() { return ${e()}; } static s = ${e()}; [${of(['"u"', () => `typeof ${v()}`])}] = ${e()}; } k.push(() => new ${x}().m());` : ''; }, () => `(${fun()})(${e()});`, () => inside(true, [], () => `say([...(function* () { ${body(2)} yield ${e()}; ${body(1)} yield ${fun()}; })()]);`),
      () => `out: ${block(() => `${body(1)} if (${when()}) break out; ${body(1)}`)}`])]));
  const body = (n) => Array.from({ length: 1 + R(n) }, () => { const t = st(); return R(5) || /^(let|const|var|class|function) /.test(t) ? t : `try { ${t} } catch (z1) { say(z1?.name + ' ' + told(z1)); }`; }).join(' ');
  const one = (i) => {
    strict = R(2) === 0;
    spare = R(2) === 0; left = 1 + R(2); used = new Set(); NAMES = spare ? ALL.slice(0, 3) : ALL;
    const [params, names] = of([['a, b', ['a', 'b']], ['a, b, c', ['a', 'b', 'c']], ['', []], ['a, b = a', ['a', 'b']], ['a, b = () => a, c', ['a', 'b', 'c']], ['{ p: a, q: b = 2 }, c', ['a', 'b', 'c']], ['a, ...b', ['a', 'b']]].map((x) => () => x));
    const kind = of(['function', 'function', 'function', 'arrow', 'generator']), plain = /^[\w, ]*$/.test(params);
    const t = inside(true, names, () => `${strict && plain ? "'use strict'; " : ''}${body(3)} ${body(3)} ${kind !== 'arrow' && R(4) === 0 ? `say(${of(['arguments[0]', 'arguments.length', '(arguments[0] = 9, a)', '(() => arguments[1])()'])});` : ''} ${body(3)} return ${e()};`);
    const given = params[0] === '{' ? '{ p: n, q: "q" }, 2' : of(['n, n & 3', 'n, "p", 1.5', 'n']);
    return kind === 'arrow' ? [`const f${i} = (${params}) => { ${t} };`, `f${i}(${given})`] : kind === 'generator' ? [`function* f${i}(${params}) { ${t} }`, `[...f${i}(${given})]`] : [`function f${i}(${params}) { ${t} }`, `f${i}(${given})`];
  };
  // (functions that are refused, as names are declared twice, are left out here, so that the others are tried)
  const fns = [];
  for (let i = 0; i < 20 && fns.length < 6; i++) { deep = 0; blocks = []; const [text, call] = one(i); try { new Function(text); fns.push([text, call]); } catch {} }
  return `var n = 0, ops = 0, fuel = 0, log = [], k = [], a, b, c, d, x, y, u, w, z9;
const show = (v, d = 0) => { try { return typeof v === 'function' ? 'fn' : typeof v === 'symbol' ? 'symbol' : Object.is(v, -0) ? '-0' : v && typeof v === 'object' ? (d > 2 ? '..' : Array.isArray(v) ? '[' + v.slice(0, 5).map((x) => show(x, d + 1)).join() + ']' : Object.keys(v).slice(0, 5).map((q) => q + ':' + show(v[q], d + 1)).join()) : typeof v === 'string' ? v.slice(0, 40) : String(v); } catch (e) { return '!' + e?.name; } };
const say = (v) => { if (++ops > 60) return; log.push(show(v)); return v; };
// (what is not iterable V8 calls by the default of a pattern, also where that was not used, or ".for")
const told = (e) => String(e?.message).replace(/^[^]* is not iterable[^]*$/, 'not iterable');
const later = (f) => { if (k.length < 300) k.push(f); return f; }, O = {};
${fns.map(([text]) => text).join('\n')}
const calls = [${fns.map(([, call]) => `() => ${call}`).join(', ')}], all = [];
for (; n < 200; n++) for (let i = 0; i < calls.length; i++) {
  ops = 0; fuel = 300; log = []; k = []; a = 'ga'; b = 'gb'; c = 'gc'; d = 'gd'; x = 'gx'; y = 'gy'; u = 'gu'; w = 'gw';
  try { say(calls[i]()); } catch (e) { say('T ' + e?.name + ' ' + told(e)); }
  for (let r = 0; r < 2; r++) for (const f of k.slice(0, 20)) try { const g = f(r); say(g); if (typeof g === 'function') say(g(r)); } catch (e) { say('L ' + e?.name + ' ' + told(e)); }
  const text = log.join(';'); let h = 0; for (let j = 0; j < text.length; j++) h = h * 31 + text.charCodeAt(j) | 0;
  all.push(h); if (n === 0 || n === 77 || n === 199) console.log(i, n, text.slice(0, 1500)); }
console.log(all.join());
`; }

const closures = process.argv.includes('--closures');
if (closures) process.argv.splice(process.argv.indexOf('--closures'), 1);
const o = { count: 300, seed: Date.now() % 1e6 | 0, bin: path.join(root, 'bode'), node: process.execPath, jobs: 2, seconds: 50, show: 10, case: null };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i].slice(2);
  if (a === 'bin' || a === 'node') o[a] = process.argv[++i];
  else if (a in o) o[a] = +process.argv[++i];
  else { console.error(`unknown option ${process.argv[i]}`); process.exit(2); }
}
const engines = [['node', o.node, {}], ['warm', o.bin, {}], ['machine code', o.bin, { BODE_JIT: 'always' }], ['interpreter', o.bin, { BODE_JIT: 'off' }], ['checked, collecting', o.bin, { BODE_JIT: 'heat:40,check', BODE_GC: 'dead,2000' }]];
if (closures) engines.push(['each function waiting', o.bin, { BODE_DEFER: 'always,again', BODE_JIT: 'heat:200' }]);
expectJit(o.bin);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'scopefuzz-'));
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

const ask = ([, bin, env, ...flags], file) => new Promise((done) => {
  const p = spawn(bin, [...flags, file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', late = false;
  const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, 20000);
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  p.on('close', (code, signal) => { clearTimeout(timer); done(late ? null : `${out}${code || signal ? `ended with ${code ?? signal}` : ''}`); });
});
let done = 0, left = 0;
const bad = [], end = Date.now() + o.seconds * 1000;
async function one(seed) {
  const text = (closures ? makeClosures : make)(seed);
  // (much of what comes out is refused as it stands: names declared twice and the like)
  try { new Function(text); } catch { return; }
  // (`var a = delete a` in an eval: the standard settles before the right side where the value goes, V8 looks for the name again and finds the one outside)
  if (/\b(\w+) (\+|\?\?)?= [^;]*\bdelete \1\b/.test(text)) return;
  const file = path.join(temp, `${seed}.js`);
  fs.writeFileSync(file, text);
  if (o.case !== null) console.log(text);
  const all = [];
  for (const e of engines) all.push(await ask(e, file));
  // (a function that calls itself without end counts how much stack there is: what Node with less of it says otherwise is not compared, the rest is, down to the number of each round)
  if (!all.includes(null) && all.some((t) => t !== all[0])) {
    const pieces = (t) => t.split(/(?<=[\n,;])/), usual = pieces(all[0]), less = pieces(await ask(['', o.node, {}, '--stack-size=600'], file) ?? '');
    const tells = usual.map((x, i) => x !== less[i]), apart = tells.filter(Boolean).length;
    if (apart) {
      const others = all.slice(1).map(pieces);
      const wrong = less.length === usual.length && others.some((t) => t.length !== usual.length || t.some((x, i) => !tells[i] && x !== usual[i]));
      if (!wrong) { left++; fs.rmSync(file); console.log(`  seed ${seed} tells how much stack there is: ${less.length === usual.length ? `${apart} of ${usual.length} pieces` : 'all of it'} not compared`); return; }
    }
  }
  fs.rmSync(file);
  // (slow for Node too, or for this machine)
  if (all.includes(null)) { left++; console.log(`  too slow: seed ${seed} with ${engines.filter((_, i) => all[i] === null).map(([name]) => name).join(', ')}`); return; }
  done++;
  const base = all[0].split('\n');
  const who = engines.map(([name]) => name).filter((_, i) => all[i] !== all[0]);
  if (!who.length) return;
  const mine = all.find((t) => t !== all[0]).split('\n'), at = base.findIndex((x, i) => x !== mine[i]);
  bad.push(`${seed} ${who.join(', ')}\n    Node: ${(base[at] ?? '').slice(0, 300)}\n    bode: ${(mine[at] ?? '').slice(0, 300)}`);
}
if (o.case !== null) await one(o.case);
else {
  let next = o.seed;
  await Promise.all(Array.from({ length: o.jobs }, async () => { while (Date.now() < end && next < o.seed + o.count) await one(next++); }));
}
console.log(`${done} programs from seed ${o.case ?? o.seed}: ${bad.length} differ; ${left} left out`);
for (const b of bad.slice(0, o.show)) console.log(`  ${b}`);
process.exitCode = bad.length || !done ? 1 : 0;
