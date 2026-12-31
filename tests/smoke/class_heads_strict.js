// All of a class is strict, also what it extends and the computed keys of its members, in code that is not strict.
const T = (body, make = Function) => {
  try { const r = new make('f', 'u', 'log', body)({ x: 1, g() { return {}; }, q: Object.freeze([1]) }, undefined, log); console.log(body.padEnd(90), r); } catch (e) { console.log(body.padEnd(90), e.name, e.message); }
  delete globalThis.zz;
};
const log = [], Gen = (function* () {}).constructor, Async = (async () => {}).constructor;
const keys = [
  "zz = 'k'", "[zz] = ['k']", "{ zz } = { zz: 1 }", "zz ??= 'k'", "zz += 1", "zz++", "Object.freeze(f).x = 5", "Object.freeze(f).x++", "Object.freeze(f).x += 1", "Object.freeze(f).new = 1", "f.q[0] = 2", "f.q[0]++",
  "[f.q[0]] = [1]", "{ a: f.q.b } = { a: 1 }", "for_ = 1", "delete Object.freeze(f).x", "delete f.q[0]", "delete f.q[1]", "delete f.x", "f.x = 5, f.x", "f['x'] = 6, f.x", "f.g().y = 1", "u.x = 1", "u[0] = 1", "'abc'.length = 1", "'abc'[0] = 1", "(5).a = 1",
  "eval('zz = 1')", "eval('var here = 1; typeof here'), typeof here", "eval('with (f) x')", "(0, eval)('zz = 1; typeof zz')", "(function () { return typeof this; })()", "(() => { zz = 'k'; })()", "new class { [zz = 'k'] = 1 }", "`${zz = 'k'}`", "f.g`${zz = 'k'}`", "typeof zz", "true ? zz = 1 : 2",
];
for (const k of keys) {
  const e = k.startsWith('{') || k.includes(', ') ? `(${k})` : k;
  for (const s of [`class A { [${e}]() {} } return Reflect.ownKeys(A.prototype).join()`, `class A extends (${e}, Object) {} return 'fine'`, `return class { static [${e}] = 1 } && 'fine'`]) T(s);
}
// what follows and what is around stays as it was
T("class A { [(() => 'k')()]() {} } zz = 1; return typeof zz");
T("const a = [zz = 1, class { ['q'] = 1 }, Object.freeze(f).x = 5, delete f.x]; return a.length");
T("return [class { [f.x = 'k']() {} }, Object.freeze(f).x = 3, delete f.x, f.x].slice(1).join()");
T("class A { ['a'] = (() => { try { zz = 1; } catch (e) { return e.message; } })() } return new A().a");
T("try { class A { [zz = 1]() {} } } catch (e) { zz = 2; return zz; }");
// in a `with` and beside what `eval` declares
T("with (f) { class A { [x = 7]() {} } } return f.x");
T("with (Object.freeze(f)) { class A { [x = 7]() {} } } return f.x");
T("with (f) { class A { [zz = 7]() {} } } return typeof zz");
T("with (f) { class A { [g()]() {} } } return 'fine'");
T("with ({ get x() { delete this.x; return 1; } }) { class A { [x + (x = 2)]() {} } } return 'fine'");
T("eval('var v = 1'); class A { [v = 'w']() {} } return v + Reflect.ownKeys(A.prototype)[1]");
T("eval(''); class A { [zz = 'w']() {} } return typeof zz");
T("return (function n() { class A { [n = 'w']() {} } return typeof n; })()");
T("return (function n() { n = 1; class A { ['w']() {} } return typeof n; })()");
T("return ({ __proto__: { set s(v) { log.push(v); } }, m() { class A { [super.s = 1]() {} } return log.pop(); } }).m()");
T("return Object.freeze({ m() { class A { [super.s = 1]() {} } return 'fine'; } }).m()");
T("return Object.freeze({ m() { super.s = 1; class A { ['q']() {} } return 'fine'; } }).m()");
// where a function waits in the middle of a key
const g = new Gen('f', "class A { [f.x = yield 1]() {} static [(yield 2, delete f.x)] = 1 } return 'fine'")(Object.freeze({ x: 1 }));
try { console.log(g.next(), g.next('a')); } catch (e) { console.log(e.name, e.message); }
const h = new Gen('f', "class A { [f.x = yield 1]() {} } f.x = 3; Object.freeze(f).x = 4; class B { [(yield f.x, zz = 1)]() {} }")({ x: 1 });
try { console.log(h.next(), h.next('a'), h.next()); } catch (e) { console.log(e.name, e.message); }
// often enough for machine code
const often = new Function('f', 'n', "let s = 0; for (let i = 0; i < n; i++) { f.x = i; class A { [f.y = 'k' + (i & 1)]() { return i; } } s += new A()[f.y](); try { class B { [zz = i]() {} } } catch (e) { s += e.message.length; } } return s");
console.log(often({}, 3000), typeof zz);
const frozen = new Function('f', "let s = 0; for (let i = 0; i < 3000; i++) { f.x = i; try { class A extends (f.x = 1, Object) {} } catch (e) { s += e.message.length; } } return s");
console.log(frozen(Object.freeze({ x: 1 })));
new Async('f', "class A { [f.x = await 1]() {} }")(Object.freeze({ x: 1 })).catch((e) => console.log(e.name, e.message));
