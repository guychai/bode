'use strict';
// Where it is told that something is wrong with a pattern, `delete`, `++` or an assignment with an operator: line and column, as in Node.
const t = (name, f) => { let r; try { r = f(); } catch (e) { r = `${e.message} @ ${String(e.stack).match(/(\d+:\d+)\)?\n/)[1]}`; } console.log(name, '=>', r); };
let u; const o = {}, k = 'x';
t('p1', () => { const {
 ['ab']: x } = u; });
t('p2', () => { const {
   ab: x } = u; });
t('p3', () => { const {
   ab } = u; });
t('p4', () => { const {
   ab = 5 } = u; });
t('p5', () => { const {
   ab: x = 5 } = u; });
t('p6', () => { const {
   ab: { x } } = u; });
t('p7', () => { const {
   'ab': x } = u; });
t('p8', () => { const {
   5: x } = u; });
t('p9', () => { const {
   ...x } = u; });
t('p10', () => { const {
   } = u; });
t('p11', () => { const { a: {
   b: x } } = o; });
t('p12', () => { const { a: {
   [k]: x } } = o; });
t('p13', () => { const { a: {
   } } = o; });
t('p14', () => { let x; ({
   ab: x } = u); });
t('p15', () => { ({
   ab: o.x } = u); });
t('p16', () => { ({
   ab: o['x'] } = u); });
t('p17', () => { let x; ({
   ab: x = 4 } = u); });
t('p18', () => { let x; for (const {
   ab: x } of [u]); });
t('p19', () => { (({
   ab: x }) => x)(u); });
t('p20', () => { (({
   ab }) => ab)(u); });
t('p21', () => { (({
   [k]: ab }) => ab)(u); });
t('p22', () => { const [{
   ab: x }] = [u]; });
t('p23', () => { const { a: { b: {
   ab: x } } } = { a: {} }; });
t('p24', () => { const {
   ab: [x] } = u; });
t('p25', () => { const {
   ab: [x], c: y } = {}; });
t('p26', () => { const {
   ab: x, [k]: y } = u; });
t('p27', () => { const {
   ab: {x}, } = { }; });
t('p28', () => { const { k: [{
   ab: x }] } = { k: [] }; });
{ const o = {}, n = null, q = { a: 5, b: { c: null } };
t('a1', () => { const { ab: [x] } = o; });
t('a2', () => { const { c, ab: [x] } = o; });
t('a3', () => { const { ab: [x] = u } = o; });
t('a4', () => { const { ab: { c: [x] } } = { ab: {} }; });
t('a5', () => { let x; ({ ab: [x] } = o); });
t('a6', () => { const { a: [x] } = q; });
t('a7', () => { const { b: { c: [x] } } = q; });
t('a8', () => { (({ ab: [x] }) => x)(o); });
t('a9', () => { for (const { ab: [x] } of [o]); });
t('a10', () => { const { ab: [] } = o; });
t('a11', () => { const { ab: [x], ...r } = f(); function f() { return o; } });
t('a12', () => { const { ab: [[x]] } = { ab: [] }; });
t('a13', () => { const { ['ab']: [x] } = o; });
t('a14', () => { const [[x]] = [o]; });
t('a15', () => { const { c, ab: [x] = 5 } = o; });
t('a16', () => { const { b: { d, c: [x] } } = q; });
t('a17', () => { const { ab: { x } } = o; });
t('a18', () => { const { ab: { [1]: x } } = o; });
t('a19', () => { const { ab: {} } = o; });
t('a20', () => { const { c, ab: {} } = o; });
t('a21', () => { const [{}] = [u]; });
t('a24', () => { (({ ab: [x] }) => x)({ ab: 5 }); });
t('a25', () => { (({ ab: [x] }) => x)({ ab: null }); });
t('a26', () => { const { ab: [x] } = { ab: null }; });
t('a27', () => { const { ab: [x] } = { ab: {} }; });
t('a28', () => { try { throw {}; } catch ({ ab: [x] }) { } });
t('a29', () => { let x; ({ ab: [o.p.q] } = { ab: 1 }); });
t('a30', () => { const { ab: [x] } = JSON.parse('{}'); });
t('a31', () => { const { c, d: { e } } = o; });
}
const S = (src) => { let r; try { r = (0, eval)(`'use strict'; (fz, f, o, k, s, u) => {\n${src} }`)(Object.freeze({ a: 1, x: { y: Object.freeze({ z: 1 }) } }), (x) => x, { s: Symbol('q'), get n() { return 1; }, [Symbol.iterator]: 2n ** 0n, b: { c: 1 } }, 'a', Symbol.iterator, undefined); } catch (e) { r = e.message + ' @ ' + (String(e.stack).match(/<anonymous>:(\d+:\d+)\)?\n/)?.[1] ?? '?'); } console.log(src, '=>', r); };
for (const x of ['delete fz.a', 'delete fz["a"]', 'delete fz[k]', 'let q = 1; delete fz[k]', 'delete f().a', 'delete f()[k]', 'delete fz.x.y.z', 'delete f().x.y.z', 'delete fz.x.y["z"]', 'return delete fz.a', 'return 1 + delete fz.a', 'return delete fz[`a`]', 'return delete fz[k + ""]', 'const k = "a"; if (o) { delete fz[k]; }', 'return delete new Proxy({}, { deleteProperty() { return false; } }).a', 'delete (fz.a)', 'delete u.a', 'delete u[k]', 'delete u.a.b', 'delete u?.a; delete fz?.a', 'delete fz?.x?.y.z', 'u[k]++', '++u[k]', 'u[k] += 1', 'u["k"]++', 'u.x[k]++', 'o.x[k]++', 'o.x.y++', 'o.x["y"]++', 'fz.a++', 'fz[k]++', 'fz["a"]++', 'fz[k] = 1', 'fz[k] += 1', 'u[k] ??= 1', 'o.x[k] ||= 1', 'u[k + 1]++', 'u[f()]++', 'o[s]++; o.x[s]++', 'k++; --fz.a', 'const k = 1; u[k]++', 'u[0]++', 'u[k]', 'u[k]()', 'u[k] = 1', 'let k = 1; u[k]++', 'u[o.k]++', 'u[k][k]++',
  'o.s++', '++o.s', 'o["s"]++', '--o["s"]', 'o.n++', '--o.n', 'o["n"]++', 'let k2 = "n"; o[k2]++', 'let k2 = "n"; ++o[k2]', 'let k2 = "n"; return o[k2]++', 's++', '++s', 'const c = 1; c++', 'const c = 1; ++c', 'const c = 1; c += 1', 'return   o.n++', 'return fz.x.y.z++', 'fz.x.y.z += 1', 'fz.x.y["z"] += 1', 'fz.x.y.z ??= 1; fz.x.y.q ??= 1', 'fz[k + ""]++', 'f(1, fz.a++)', 'f(fz.a++, 1)', 'u.x ??= 1', 'u["x"] ??= 1', 'u[k] &&= 1', 'u[k + 1] += f(1)', 'u[f(k)] += 1', 'u[k] = f(1)', 'u[k][k] += 1', 'o.b.q[k] += 1', 'o.b.c.d.e += 1', 'o.s += 1', 'o[k] += s', 'o["s"] += 1', 'delete f(fz)[k]', 'delete fz.x.y[k + "z"]', 'if (1) delete fz.a', 'f(delete fz.a)', 'f(1, delete fz.a)', 'f(1, delete fz[k])', 'const q = delete fz.a', 'let q; q = delete fz.a', 'let q = [1, delete fz.a]', 'return !delete fz.a', 'return 1, delete fz.a', 'o.q = delete fz.a', 'for (;;) delete fz.a', 'while (delete fz.a);', 'return (() => delete fz.a)()', 'return delete this.a', 'return (o.b, delete fz.a)', 'o.b; delete fz.a', 'return o.b && delete fz.a', 'return o.b ? delete fz.a : 1', 'delete fz\n  .a', 'delete Object.freeze([1])[0]', 'delete Array.prototype', 'delete globalThis.undefined', 'delete Array["prototype"]', 'delete Math.PI', 'delete fz?.a', 'return delete fz?.[k]', 'delete f(fz)?.a', 'delete (() => {}).prototype; delete (function () {}).prototype', 'delete [].length', 'delete "abc".length', 'delete "abc"[0]', 'delete s.description; delete fz[s]; delete null[k]', 'delete (f(1), fz.a)', 'delete (f(1), fz).a', 'delete f(1)[f(2)][f(3)]', 'delete new f().a',
  'let q = 1; q += s', 'let q = 1; q += f(s)', 'let q = s; q += 1', 'let q = 1; q -= 1n', 'let q = 1, p = 1n; q *= p', 'let q = 1, p = 1n; f(1); q *= p', 'let q = 1; return q += s', 'let q = s; f(1, q += 1)', 'let q = s; f(1, q -= k)', 'let q = s; q += k + 1', 'o.b.c += s', 'o.b.c += f(s)', 'o.b.c += f(s) + 1', 'o.b.c -= 1n', 'o.b["c"] -= 1n', 'o.b[k + "c"] -= 1n', 'o[s] += 1', 'o[s] += k', 'o[s] -= 1', 'o[s]++; o[s]--; o[s] += 1', 'o[s] += o.b.c', 'let k2 = "s"; o[k2]++', 'let k2 = "s"; ++o[k2]', 'let k2 = "s"; f(1, o[k2]++)', 'let q = s; f(1, q++)', 'let q = s; ++q', 'let q = s; return -q', 'o.s++; ', 'f(o).s++', '++f(o).s', 'f(o)[k + "s"]++', 'o[f("s")]++', 'f(1, o.s++)', 'undefinedName += 1', 'undefinedName++', 'f(1, undefinedName++)', 'f(1); ++undefinedName', 'const c = 1; f(c++)', 'const c = 1; f(1, ++c)', 'const c = 1; c += 1', 'const c = 1; c ??= 1; c &&= 2', 'const c = 1; c = 2', 'const c = 1; f(1, c = 2)', 'const c = 1; [c] = [2]', 'const c = 1; ({ c } = {})', 'const c = 1; for (c of [1]);', '--s', 'for (;;) s++', 'c++; let c', 'c += 1; let c', '(fz.a)++', '++(fz.a)', '++(fz["a"])', 'fz . a ++', '++ fz . a', 'f(1), f.q.r', 'f(1), undefinedName', 'f(1), undefinedName()', 'f(1), u.x()', 'return f(1), o.b.c.d.e', 'for (f(1), delete fz.a;;);', 'f(1), f(...u)', 'f(1), f(...o.q)', 'f(1), o.zz()', 'f(1), -s', 'f(1), s + 1']) S(x);
