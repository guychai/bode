// `valueOf` and `toString` of texts, numbers and booleans give what they were called on, whatever arguments they get: as in libraries that call `o.valueOf(o)`
const out = [], tally = (f, l, n = 4000) => { const seen = new Map(); for (let i = 0; i < n; i++) { let r; try { r = f(l[i % l.length], i); } catch (e) { r = e; } const k = r instanceof Error ? `${r.name}: ${r.message}` : `${typeof r} ${String(r)}`; seen.set(k, (seen.get(k) || 0) + 1); } return [...seen].map(([k, v]) => `${k} x${v}`).join(' | '); };
const make = (body) => new Function('return function (o, i) { ' + body + ' }')();
const joined = ['ab', 'c'].join(''), all = { texts: ['a', joined, '', 'ü' + joined], numbers: [1, -0, 2.5, NaN, 2 ** 40], booleans: [true, false], symbols: [Symbol.iterator, Symbol('x')], bigints: [1n, 2n ** 70n], wrapped: [Object('w'), Object(7), Object(false)], objects: [{ toString: () => 'obj' }, [1, 2]], mixed: ['t', 3, true, 1.5, Object('b'), 4n], nothing: ['x', undefined, 5, null] };
const bodies = {
  'valueOf(o)': 'return o.valueOf(o);', 'valueOf of itself twice': 'return o.valueOf(o, o).valueOf(i);', 'valueOf(call)': 'return o.valueOf(String(i), i);',
  'as immutable': 'return o !== null && o !== undefined && o.valueOf !== Object.prototype.valueOf && typeof o.valueOf === "function" ? o.valueOf(o) : o;',
  'kept behind it': 'const a = [o.valueOf(o), i & 1]; return String(a[0]) + a[1];', 'an argument that changes o': 'return o.valueOf(o = i & 3);', 'from a list': 'return o.valueOf(...[o, i]);', 'by call': 'return Object.getPrototypeOf(o).valueOf.call(o, i);',
};
for (const [name, body] of Object.entries(bodies)) for (const [kind, l] of Object.entries(all)) out.push(`${name}, ${kind}: ${tally(make(body), l, 2000)}`);
for (const kind of ['texts', 'booleans', 'mixed']) out.push(`toString(16), ${kind}: ${tally(make('return o.toString(16);'), all[kind], 2000)}`);
out.push(`toString(i), numbers: ${tally(make('return o.toString(2 + (i & 1));'), [1, 2.5, 255], 600)}`);
out.push(`toString(99): ${tally(make('return o.toString(99);'), ['t', 5], 600)}`);
// other methods take the place of these, and go again
for (const [c, l] of [[String, all.texts], [Number, all.numbers], [Boolean, all.booleans]]) {
  const f = make('return o.valueOf(o);'), old = Object.getOwnPropertyDescriptor(c.prototype, 'valueOf'), steps = [];
  steps.push(tally(f, l, 3000)); c.prototype.valueOf = function (x) { return `own ${typeof this} ${String(x)}`; }; steps.push(tally(f, l, 300)); Object.defineProperty(c.prototype, 'valueOf', old); steps.push(tally(f, l, 3000));
  Object.defineProperty(c.prototype, 'valueOf', { get() { return () => 'from a getter'; }, configurable: true }); steps.push(tally(f, l, 300)); Object.defineProperty(c.prototype, 'valueOf', old); steps.push(tally(f, l, 300));
  out.push(`${c.name} changed: ${steps.join(' // ')}`);
}
// texts that only this keeps alive
{ const f = make('return [o.valueOf(i + o), o].join("-");'); let n = 0; for (let i = 0; i < 20000; i++) n += f('k' + i, i).length; out.push(`texts of their own: ${n}`); }
console.log(out.join('\n'));
