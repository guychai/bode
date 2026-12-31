// Functions that V8 compiles at once, since a `(` or `!` stands before them, or since they are called or a tag where they stand, get no name from what is around them.
'use strict';
let sink = [];
globalThis.w = () => { sink.push(/at (.*)/.exec(new Error().stack.split('\n')[2])[1].replace(/\(?(\/|eval at).*/, '').trim() || '-'); };
const t = (src) => { sink = []; let e = ''; try { (0, eval)('var x,y,z,o={};' + src); } catch (er) { e = er.message; } console.log(src.replaceAll('\n', '⏎'), ' # ', sink.join(' | '), e); };
const F = 'function () { w(); }';
for (const f of ['(...a) => w()', F]) for (const s of [
 `z = (${f})(x = 1, z)`, `z = (${f})((x = 1), z)`, `(${f})(x = 1)`, `z = (${f})(1)`, `z = (${f})(x = w)`, `z = (${f})(x = Object())`, `z = (${f})(x += 1)`, `z = (${f})(o.p = 1)`, `z = (${f})({ p: 1 })`, `z = (${f})([x = 1])`,
 `z = (${f})(() => { x = 1; })`, `(${f})(y => 1)`, `(${f})(y = () => 1)`, `z = [(${f})(x = 1)]`, `var q = (${f})(x = 1)`, `(${f})\`\${x = 1}\``, `o.k = (${f})(x = 1)`, `z = (${f})(1, x = 1)`, `z = [${f}, x = 1][0]()`, `z = (${f}, x = 1); `, `z = [${f}, x = 1]; z[0]()`, `z = [x = 1, ${f}]; z[1]()`, `(${f})(...[x = 1])`,
 `(1, ${f})(x = 1)`, `new (function () { w(); })(x = 1)`, `z = ((${f}))(x = y = 1)`, `z = { a: ${f}, b: (x = 1) }; z.a()`, `z = [${f}, { b: 1 }]; z[0]()`, `z = ((${f}), 1); `, `(x = 1, ${f})()`, `z = (${f}).call(x = 1)`, `(${f})(({ x = 1 } = {}))`, `(${f})(([x = 1] = []))`, `(${f})((x ||= 1))`, `((p = 1) => w())(x = 1)`, `(${f})((p = 1) => 1)`,

]) t(s);
for (const f of ['() => w()', F, 'async () => w()', 'class { constructor() { w(); } }', 'class { static m = w() }']) for (const s of [
 `z = [(F), x = 1]; z[0]()`, `z = [((F)), x = 1]; z[0]()`, `z = [1, (F), x = 1]; z[1]()`, `(F)?.(x = 1)`, `(F)?.call(x = 1)`, `(F)?.call(1, x = 1)`, `(F)["call"](x = 1)`, `o.p = (F); (0, o.p)()`, `o.p = F; (0, o.p)()`, `o.p = ((F)); (0, o.p)()`,
 `((F)(x = 1), y = 1)`, `(() => { (F)(x = 1); })()`, `(() => (F)(x = 1))(y = 1)`, `((F)(x = 1), F)(y = 1)`, `(F)((F)(x = 1), y = 1)`, `(F)(1)(x = 1)`, `o.k = [F, (F)(x = 1)]; (0, o.k[0])()`, `o.k = { a: (F) }; (0, o.k.a)()`, `o.k = [(F)]; (0, o.k[0])()`, `o.k = [F]; (0, o.k[0])()`,
 `o.k = (1, F); (0, o.k)()`, `o.k = (F, F); (0, o.k)()`, `o.k = 1 ? (F) : 0; (0, o.k)()`, `o.k = (F) || 0; (0, o.k)()`, `(F)(...(x = 1, []))`, `new (F)(x = 1)`, `new ((F))(x = 1)`, `new (1, F)(x = 1)`, `new (F)`, `o.p = new (F)(x = 1)`, `(F) \n (x = 1)`, `(F)(x = 1, F)`, `(F)(x = F)`, `[F][0](x = 1)`, `({ a: F }).a(x = 1)`, `({ a: (F) }).a(x = 1)`, `(z = F)(x = 1)`, `(o.p = F)(x = 1)`, `(o.p = (F))(x = 1)`, `(F || 0)(x = 1)`, `(1 && (F))(x = 1)`, `(1 ? F : 0)(x = 1)`, `(1 ? (F) : 0)(x = 1)`, `(x = 1, (F))(y = 1)`, `(0, (F))(y = 1)`, `z = (F) == (x = 1)`, `z = [F, (F), y = 1]; z[0](); z[1]()`, `z = [(F), F, y = 1]; z[0](); z[1]()`, `z = [F, (1), y = 1]; z[0]()`,
 `z = [F, (F)(1), y = 1]; z[0]()`, `z = [F, (F)(x = 1), y = 1]; z[0]()`, `z = [F, new (F)(x = 1), y = 1]; z[0]()`, `z = [F, o.toString(), y = 1]; z[0]()`, `z = [F, o.toString((F)), y = 1]; z[0]()`,

]) t(s.replaceAll('F', f));
for (const s of [
 `(function n() { w(); }).call(${F}, x = 1)`, `o.q = [${F}]; (function n() { w(); }).call(o.q[0])`, `(${F}).call(class {}, x = 1)`, `(${F}).call(class Q {}, x = 1)`, `(${F}).call(Object.assign(() => 1, { p: 1 }), 1)`, `o.q = [${F}]; o.q[0].f = ${F}; o.q[0].f()`,
 `(${F}); o.p = (1, ${F}); (0, o.p)()`, `(function () {}, 1); o.p = (1, ${F}); (0, o.p)()`, `(function () {}); x = function () {}; o.p = (1, ${F}); (0, o.p)()`, `(function () {}); x = () => 1; o.p = (1, ${F}); (0, o.p)()`, `(function () {}); (() => 1); o.p = (1, ${F}); (0, o.p)()`,
 `(function () {}); (function () { o.p = (1, ${F}); (0, o.p)() })()`, `(function () {}); (() => { o.p = (1, ${F}); (0, o.p)() })()`, `(function () { (function () {}); })(); o.p = (1, ${F}); (0, o.p)()`, `(function () {}); class A { x = 1; m() {} } o.p = (1, ${F}); (0, o.p)()`, `(function () {}); class A {} o.p = (1, ${F}); (0, o.p)()`, `(function () {}); function g() {} o.p = (1, ${F}); (0, o.p)()`,
 `!function () {}, o.p = (1, ${F}); (0, o.p)()`, `!function () {}(), ${F}()`, `!${F}(x = 1)`, `!${F}(x = 1), ${F}(y = 1)`, `+${F}(x = 1)`, `void ${F}(x = 1)`, `(async function () { w(); })(x = 1)`, `o.p = (async function () { w(); }); (0, o.p)()`, `o.p = (0, async function () { w(); }); (0, o.p)()`,
 `o.p = (a => w()); (0, o.p)()`, `o.p = (async a => w()); (0, o.p)()`, `o.p = ((a) => w()); (0, o.p)()`, `o.p = ((a = (1)) => w()); (0, o.p)()`, `o.p = ((a, b) => w()); (0, o.p)()`, `o.p = (([a]) => w()); (0, o.p)([])`, `o.p = (((a) => w())); (0, o.p)()`, `o.p = (async (a) => w()); (0, o.p)()`, `o.p = (async () => w()); (0, o.p)()`,
 `o.p = ((a, b) => { o.q = () => w(); }); (0, o.p)(); (0, o.q)()`, `(function () { o.q = () => w(); }); o.q?.()`, `((a) => { o.q = () => w(); })(); (0, o.q)()`, `((a) => { o.q = () => () => w(); })(); (0, (0, o.q)())()`, `((a) => { return [() => w(), 1]; })()[0]()`, `y = ((a) => { return [() => w(), 1]; })()[0]; y()`, `o.k = ((a) => [() => w(), 1])()[0]; (0, o.k)()`, `o.k = ((a, b) => ({ m: () => w() }))().m; (0, o.k)()`, `o.k = (() => ({ m: () => w() }))().m; (0, o.k)()`, `o.k = (function () { return [() => w(), 1]; })()[0]; (0, o.k)()`,
 `o.p = (function* () { w(); }); (0, o.p)().next()`, `(function* () { w(); })(x = 1).next()`, `o.p = (class { constructor() { w(); } }); new (0, o.p)`, `o.p = ({ m: function () { w(); } }); (0, o.p.m)()`, `z = [(1, ${F}), x = 1]; z[0]()`, `(${F}).call(${F}, x = 1)`, `(${F}).apply(x = 1, y = [])`, `setTimeout.call.call(${F}, x = 1)`, `o.p = { q: [(${F}), y = 1] }; (0, o.p.q[0])()`,
 `o.p = \`\${(${F})}\``, `o.p = (${F}).bind(x = 1); (0, o.p)()`, `(${F})\`a\``, `${'z = '}${F}\`\${x = 1}\``, `z = (1, ${F})\`\${x = 1}\``, `z = ${F}(x = 1)`, `z = ${F}?.(x = 1)`, `new ${F}(x = 1)`, `new (${F})()`, `[1].forEach((${F}), x = 1)`, `[1].forEach(${F}, x = 1)`, `o.p = (/* a */ ${F}); (0, o.p)()`, `o.p = ((/* a */) => w()); (0, o.p)()`,

]) t(s);
