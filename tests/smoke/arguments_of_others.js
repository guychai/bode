// `f.arguments`, read by another function while `f` runs, shows the parameters as they are now, also once `f` is machine code and does not read them again. Only for sloppy functions; where
// the function is called with as many arguments as it has parameters
const out = [];
const inner = new Function('w', 'const a = w.f.arguments; return a[1];');
const bodies = {
  plain: 'w.f = f; return inner(w);', added: 'n = n + 1; w.f = f; return inner(w);', text: 'n = n + "x"; w.f = f; return inner(w);', used: 'n = n * 2; w.k = n; w.f = f; return inner(w);', object: 'n = { v: n }; w.f = f; const r = inner(w); return r.v;',
  twice: 'w.f = f; n = n + 1; const a = inner(w); n = n + 1; return a + "," + inner(w);', loop: 'w.f = f; let s = ""; for (let i = 0; i < 3; i++) { n = n + i; s += inner(w); } return s;', deep: 'n = n - 1; w.f = f; return through(w);',
  'in a try': 'try { n = n + 1; w.f = f; return inner(w); } catch { return "caught"; }', 'by a callback': 'n = n + 1; w.f = f; return [0].map(() => inner(w))[0];', 'by a getter': 'n = n + 1; w.f = f; return w.look;', 'of the caller': 'n = n + 1; w.f = f; return f.arguments[1];',
  fewer: 'n = 5; w.f = f; const a = f.arguments; return a.length + "," + (a[1] === undefined ? "none" : a[1]);', same: 'const a = f.arguments; n = n + 1; return a[1] + "," + f.arguments[1] + "," + (a === f.arguments);',
  closed: 'n = n + 1; w.f = f; const g = () => n; return inner(w) + "," + g();', first: 'w.f = f; w = { f }; return inner(w) + "," + (f.arguments[0] === w);',
};
const through = (w) => { const r = inner(w); return r; };
for (const [name, body] of Object.entries(bodies)) for (const hot of [false, true]) {
  // (made by text each time: what is known of one function does not count for the next one)
  const f = new Function('inner', 'through', `return function f(w, n) { ${body} }`)(hot ? (w) => 0 : inner, through), w = { __proto__: { get look() { return inner(this); } } }, top = new Function('f', 'return (w, n) => f(w, n)')(f), seen = new Map();
  if (hot) {
    // it is hot before anything asks; what a frame shows that was at work then is not looked at
    const g = new Function('ask', 'through', `return function f(w, n) { const inner = ask.by; ${body} }`), ask = { by: () => ({ v: 0 }) }, f2 = g(ask, through);
    for (let i = 0; i < 3000; i++) f2(w, 7);
    ask.by = inner;
    f2(w, 7);
    for (let i = 0; i < 3000; i++) { const r = String(f2(w, 7)); seen.set(r, (seen.get(r) || 0) + 1); }
  } else for (let i = 0; i < 5000; i++) { const r = String((i & 1 ? top : f)(w, 7)); seen.set(r, (seen.get(r) || 0) + 1); }
  out.push(`${name}${hot ? ', hot before' : ''}: ${[...seen].map(([v, n]) => `${v} x${n}`).join(' ')}`);
}
console.log(out.join('\n'));
