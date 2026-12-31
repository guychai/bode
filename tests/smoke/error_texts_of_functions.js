// What Node calls a function in the text of an error, which depends on what is in it, and an expression whose value is iterated.
const u = () => undefined, f = () => 3, o = { f, g: { f } };
const srcs = [
 "const [a] = f().x", "const [a] = f().x.y", "const [a] = f()()", "const [a] = f().x()", "const [a] = o.f().x", "const [a] = f(1, 2)[0]", "const [a] = f() + 1", "const [a] = (f().x)", "const [a] = -f()", "const [a] = f().x ?? f()", "const [a] = (1, f().x)", "const [a] = new f().x", "const [a] = f`a`.x", "const [a] = f().x + 1", "const [a] = f() ? 1 : 2", "const [a] = u().x", "const [a] = [f()][1]", "const [a] = new (f().x)", "const [a] = new (class { x() {} })().x", "const [a] = f(f()).x", "const [a] = (f)().x", "const [a] = (() => 3)().x", "const [a] = f().x = 1",
 "Math.max(1, ...f()(), 2)", "Math.max(1, ...f().x, 2)", "Math.max(1, ...f(), 2)", "Math.max(1, ...o.f().f(), 2)", "new Set(...f().x)", "new Set(1, ...f()(1), 2)", "Math.max(1, ...u(), 2)", "Math.max(1, ...o.g.f(f()), 2)", "Math.max(1, ...[f()].map(f)[0](), 2)", "Math.max(1, ...(() => f)()(), 2)",
 "[...new (f().x)()]", "for (const x of new (f().x)()) ;", "const [a] = new (f().x)()", "[...f(() => 1)()]", "[...f(...[1]).x]",
];
const fns = ["function () { 1; 2 }", "function () { let a; 1 }", "function () { { var q; } 1; 2 }", "async function () { 1; 2 }", "async function (a = 1) { 1; 2 }", "async function (a = 1) { let b; 2 }", "async () => 1", "async () => { 1; 2 }", "async (a = 1) => { 1; 2 }", "(a = 1) => { 1; 2 }", "(a = 1) => { let b; 1; 2 }", "(a = 1) => 1", "async (a = 1) => 1", "function* () { 1; 2 }", "function* () {}", "async function* () { 1 }", "async function* (a = 1) { 1; 2 }", "async function* (a = 1) { let b; 1; 2 }", "function* (a = 1) { let b; 1; 2; }", "function* (a = 1) { }", "function (...a) { 1; 2 }", "function ({ a }) { 1; 2 }", "function () { eval('1'); 1; 2 }", "function (a = 1) { eval('1'); 1; 2 }", "function (a = 1) { (() => eval('1')); 1; 2 }", "function (a = 1) { 'use strict1'; 2 }", "function (a = 1) { if (1) { var q } 2; 3 }", "function (a = 1) { for (var q of []) ; 2; 3 }", "function (a = 1) { for (let q of []) ; 2; 3 }", "function (a = 1) { try {} catch (e) { var e } 2; 3 }", "function (a = 1) { { function q() {} } 2; 3 }", "function (a = 1) { 'use x'; { function q() {} } 2; 3 }", "function (a = 1) { function q() {} 2; 3 }", "function (a = 1) { class A {} 2; 3 }", "function (a = 1) { switch (1) { case 1: var z } 2; 3 }", "function (a = 1) { x: var z; 2; 3 }", "function (a = 1) { () => { var z }; 2; 3 }", "function (a = 1) { return; 2; 3 }", "function () { return 1; 2; 3 }", "function () { ; ; }", "function () { if (1) {} else {} }", "function () { for (;;) { 1; 2 } }", "function () { x: ; }", "function () { x: 1; y: function z() {} }", "class { m() { 1; 2 } }", "function (a = 1) { 2; 3; { let r; } }", "function (a = 1) { 'use strict1'; { function q() {} } }", "function (a = 1) { arguments; 2 }", "function (a) { arguments; let b; 2 }", "function n() { 1; 2 }", "function () { debugger; throw 1 }", "function () { while (0) ; do ; while (0); }", "function () { var a = 1, b = 2; }", "function () { let a = 1, b = 2; }"];
for (const x of fns) srcs.push(`(${x}).x()`);
srcs.push("[...(function () { 1; 2 })]", "[...(function () { 1; 2 }).x]", "[...(async () => { 1; 2 }).x]");
for (const s of srcs) { try { new Function('f', 'u', 'o', s)(f, u, o); console.log('fine', s) } catch (e) { console.log(s.padEnd(60), e.message.replaceAll('(intermediate value)', 'P')); } }
// what a step of an iterator gives instead of an object is named, at the first step and later
const seq = (...r) => ({ [Symbol.iterator]() { let i = 0; return { next() { return r[i++]; } }; } }), aseq = (...r) => ({ [Symbol.asyncIterator]() { let i = 0; return { next() { return r[i++]; } }; } });
(async () => {
  const one = { done: false, value: 1 };
  for (const g of [async () => { for await (const x of seq(5)); }, async () => { for await (const x of seq(one, 5)); }, async () => { for await (const x of seq(one, one, 'abc')); }, async () => { for await (const x of aseq(one, null)); }]) {
    try { await g(); console.log('fine'); } catch (e) { console.log(String(g), e.message); }
  }
})();
// the default of an array pattern, which V8 names if the pattern is in another one, and where that is
for (const s of [
 "[[a] = f.y] = []", "[[a] = f.g()] = []", "[[] = u] = []", "[[a] = (-f)] = []", "[[a] = (f.y + 1)] = []", "[[a] = f.h.y] = []", "[[a] = id(3)] = []", "[[a] = new Date] = []", "[[a] = 5] = []", "[[a] = u] = [,]",
 "[{ x: [a] = f.y }] = [{}]", "({ x: [a] = f.y } = {})", "({ x: [a] = u } = {})", "({ x: [a] = f.g() } = {})", "let [[c] = f.y] = []", "let { x: [c] = f.y } = {}", "let { x: [c] = u } = {}", "let [[c] = u] = []",
 "let { x: { z: [c] = f.y } = {} } = {}", "for (const [[c] = f.y] of [[]]) ;", "for (let { x: [c] = f.y } of [{}]) ;", "for ([[a] = f.y] of [[]]) ;", "[[a] = f?.y] = []", "[[a] = id`x`] = []", "[[a] = f['y']] = []",
 "[[a] = f[a]] = []", "[[a] = (f.y)] = []", "[[a] = (0, f.y)] = []", "[[a] = a = f.y] = []", "[[a] = null] = []", "[[a] = {}] = []", "[[a] = o] = []", "[[a] = () => 1] = []", "[[a] = f.y || f.y] = []", "[[a] = -id(1)] = []",
 "[[a] = id(1) + 1] = []", "[[a] = f.y ? 1 : 2] = []", "[[a] = await_] = []", "[[a] = this] = []", "[[a] = true] = []", "[[a] = 'x' - 1] = []", "[[a] = f.g(1, 2)] = []", "[[a] = new f.g(1)] = []", "[[a] = new f.g] = []",
 "[[a] = id(id)(1)] = []", "[[a], b] = [f.y]", "[[a]] = [f.y]", "[[[a] = f.y] = []] = []", "[...[a, [b] = f.y]] = []", "[a, [b] = f.y] = [1]", "(([[c] = f.y]) => 1)([])", "(({ x: [c] = f.y }) => 1)({})", "(([c] = f.y) => 1)()",
 "(function ([c] = f.y) {})()", "(function ([[c] = f.y]) {})([])", "(([c] = f.g()) => 1)()", "var [[c] = f.y] = []", "const [[c] = f.y] = []", "[[a] = f.y, b] = [undefined, 2]", "[{ a } = f.y] = []", "[{ a } = u] = []",
 "[{ a } = f.g()] = []", "({ x: { a } = f.y } = {})", "let [{ c } = f.y] = []", "[[a] = f.y] = [null]", "[[a] = f.y] = [5]", "[[a] = 'ab'] = [7]", "u[[[a] = f.y]]", "x = [[a] = f.y]", "id([[a] = f.y])", "({ x: [a] = f.y })",
 "x = { x: [[a] = f.y] }", "[[a] = f.y, b] = [[a] = f.y]", "[[a] = u += 1] = []", "[[a] = u++] = []", "[[a] = !u] = []", "[[a] = typeof u] = []", "[[a] = void u] = []", "[[a] = +u] = []", "[[a] = ~u] = []", "[[a] = u ?? u] = []",
 "[[a] = `x${u}` * 1] = []", "[[a] = class {}] = []", "[[a] = function () {}] = []", "[[a] = /x/] = []", "[[a] = 1n] = []", "[[a] = f[0]] = []", "[[a] = f[u]] = []", "[[a] = (f.g())] = []", "[[a] = (u, f.g())] = []",
 "[[a] = (u)] = []", "[[a] = ((u))] = []", "[[a] = -(1 + u)] = []", "[[a] = u == u] = []", "[[a] = u in {}] = []", "[[a] = eval('1')] = []", "[[a] = f.y = u] = []", "[[a] = [b] = []] = [1]",
 "[[a] = delete f.y] = []", "for ([[a] = f.y] in { x: 1 }) ;", "for (const [[z] = f.y] in { '': 1 }) ;", "(([c] = id(1)) => 1)()", "(([c] = new Date) => 1)()", "(([c] = (f.g())) => 1)()", "(function([c] = f.g(1)) {})()",
 "({ m([c] = f.g(1)) {} }).m()", "(([c] = f.y.z()) => 1)()", "(([c] = f.g() + 1) => 1)()", "(([c] = u, [d] = f.g()) => 1)([])", "(([c] = u) => 1)(2)", "(([c] = f.g()) => 1)(2)", "(({ c } = f.g()) => 1)()", "(([c] = id`x`) => 1)()",
 "[[a] = this.x] = []", "let [z] = f.g()", "[a] = f.g()", "[a] = f.y", "[a] = [[b] = f.y]", "try { throw [] } catch ([[c] = f.y]) {}", "try { throw { x: 1 } } catch ({ x: [c] = f.y }) {}",
]) {
  try { (0, eval)(`"use strict"; (function (f, u, id) { let a, b, x; const y = () => 1;\n${s}\n})`).call({}, { y: undefined, g() {}, h: { y: 1 } }, undefined, (v) => v); console.log(s.padEnd(60), 'fine'); } catch (e) {
    console.log(s.padEnd(60), e.message, !/\?\.|u\+\+|[!~+-]u|void|delete| \? |\[b\]|let \[z\]/.test(s) ? /<anonymous>:(\d+:\d+)\)/.exec(e.stack)?.[1] : '');
  }
}
// a key of undefined is named, unless it is an object that V8 cannot name by its constructor
class A {} class B { toString() { return 'zz'; } } class C { get [Symbol.toStringTag]() { return 'tag'; } }
const things = { a: 'a', n: 1, half: 1.5, big: 1n, yes: true, nul: null, und: undefined, sym: Symbol('s'), obj: {}, arr: [], arr1: [1], A: new A, B: new B, C: new C, date: new Date(0), re: /a/, err: new Error('x'), map: new Map, bare: Object.create(null), prox: new Proxy({}, {}), prom: Promise.resolve(1),
  str: new String('q'), num: new Number(1), own: { toString() { return 'x'; } }, tag: { [Symbol.toStringTag]: 'T' }, fn: function f() {}, cls: A, ta: new Uint8Array(1), args: (function () { return arguments; })(), buf: Buffer.from('a'), gen: (function* () {})() };
for (const [name, k] of Object.entries(things)) for (const v of [undefined, null]) {
  const texts = [() => v[k], () => { v[k] = 1; }, () => { v[k]++; }, () => { v[k] += 1; }, () => { v[k] ??= 1; }, () => v[k](), () => { [v[k]] = [1]; }].map((g) => { try { g(); return 'fine'; } catch (e) { return e.message.replace(/Cannot (read|set) properties of (undefined|null)/, '$1'); } });
  console.log(name.padEnd(5), String(v).padEnd(10), texts.join(' | '));
}
// expressions in computed keys have no text, but those in functions there have
const g = (s) => { try { console.log(s.padEnd(80), new Function('f', 'u', `let a, b, x; ${s}`)({ g() {}, y: undefined }, undefined)); } catch (e) { console.log(s.padEnd(80), e.message.replaceAll('(intermediate value)', 'P')); } };
for (const s of [
 "class A { [u()]() {} }", "class A { [[...3]] = 1 }", "class A { [f.g()()] = 1 }", "class A { static [new u] = 1 }", "class A { get [f.y.z()]() {} }", "class A { [(() => u())()]() {} }",
 "class A { [(() => { const [a] = u })()] = 1 }", "class A extends u() {}", "class A { x = u() } new A", "class A { [([[a] = u] = [], 1)]() {} }", "class A { [({ a } = null)]() {} }", "class A { [({ } = u)] = 1 }",
 "class A { [u`x`]() {} }", "class A { [f.g``()] = 1 }", "class A { [u ()()] = 1 }", "({ [u()]: 1 })", "({ [u()]() {} })", "({ get [u()]() {} })", "({ [[...3]]: 1 })", "({ [f.g(...3)]: 1 })", "({ [f.g(...null)]: 1 })", "({ [f.g(1, ...3)]: 1 })", "({ [f.g(...{ [Symbol.iterator]() { return {}; } })]: 1 })", "({ [f.y]: b } = u)", "({ [f.y]: b } = f.y)", "({ [(({ [f.y]: b } = u))]: 1 })", "class A { [f.g(...u)] = 1 }",
 "({ [u()]: a } = {})", "const { [u()]: q } = {}", "(({ [u()]: q }) => 1)({})", "class A { [(([z]) => 1)()] = 1 }", "class A { [(({ z }) => 1)()] = 1 }", "x = { a: u() }", "x = { a: u(), [1]: 2 }", "x = { [1]: u() }",
 "x = { a: { [u()]: 1 } }", "x = { ...u() }", "for (const x of class { [u()] = 1 });",
]) g(s);
// what is in a function that does not seem to be called at once has not been parsed when its text is needed
for (const f of ['function () { 1; 2 }', 'async function () { 1; 2 }', 'function* () { 1; 2 }', 'function n(a = 1) { 1; 2 }', '() => { 1; 2 }', 'async () => { 1; 2 }', '{ m() { 1; 2 } }', '[function () { 1; 2 }]'])
  for (const w of ['x = @.y()', 'x = (@).y()', 'x = ( @).y()', 'f(@).y()', 'x = [@].y()', 'x = [(@)].y()', 'x = (1, @).y()', 'x = (@, 1).y()', 'x = @()()', 'x = (@)()()', 'x = (!@).y()', 'x = (-@).y()', '!@()()', 'x = `${@}`.y()', 'return @()()']) {
    const s = w.replace('@', f);
    try { new Function(s); } catch { continue; }
    g(s);
  }
// `yield*` in an async generator, in a key too
(async () => {
  for (const k of ['yield* 3', '{ x: 1, [yield* 3]: 0 }', 'class { [yield* 3] = 1 }', '[yield* 3]', '{ x: yield* u }', '{ [yield* u]: 1 }']) {
    try { await new (async function* () {}).constructor('u', `const x = ${k}`)().next(); console.log(k, 'fine'); } catch (e) { console.log(k, e.message); }
  }
})();
