// `valueOf` and `toString` of values with arguments that mean nothing, which still are evaluated, and while the methods change
let order = 0;
const tick = (x) => { order++; return x; };
const keyOf = (o) => (o.valueOf !== Object.prototype.valueOf && typeof o.valueOf === 'function' ? o.valueOf(o) : o);
const more = (o) => o.valueOf(tick(1), tick(2), tick(3));
const text = (s) => s.toString(tick(16));
const none = (o) => o.valueOf();
const values = ['a', 5, true, 1.5, 'long text '.repeat(3), false, -0, new String('box'), new Number(7), new Date(5), new Date(NaN), { valueOf(x) { return typeof x; } }, [1], 10n];
const show = (v) => (typeof v === 'string' && v.includes('1970') || typeof v === 'string' && v.includes('1969') ? 'a date' : typeof v === 'object' ? 'object' : typeof v === 'bigint' ? `${v}n` : Object.is(v, -0) ? '-0' : `${typeof v} ${v}`);
const all = (list) => { const l = []; for (const v of list) for (const f of [keyOf, more, text, none]) try { l.push(show(f(v))); } catch (e) { l.push(`${e.name}: ${e.message}`); } return l.join(); };
for (const list of [['a', 'b'], [5, 1.5], [true], values]) {
  let t = '', same = 0;
  for (let i = 0; i < 1500; i++) { const u = all(list); if (u === t) same++; t = u; }
  console.log(same, order, t);
}
const sum = (s) => { let n = 0; for (let i = 0; i < 3000; i++) n += s.valueOf(s, i).length; return n; };
console.log(sum('abc'));
const was = String.prototype.valueOf;
String.prototype.valueOf = function (...a) { return 'mine' + a.length; };
console.log(sum('abc'), keyOf('x'), more('x'));
String.prototype.valueOf = was;
console.log(sum('abc'), keyOf('x'), more('x'));
for (const wrong of [null, undefined, {}, Symbol('q')]) try { console.log(String.prototype.valueOf.call(wrong, 1)); } catch (e) { console.log(e.name, e.message); }
