// `var` in a sloppy eval that names a parameter is that parameter, however it is declared, as long as no parameter has an expression. (V8 makes a new variable for a rest and for what is in a pattern.)
const T = (s) => { let r; try { r = (0, eval)(s); } catch (e) { r = e.message; } console.log(s.padEnd(80), '=>', r); };
for (const s of [
  "(function (b) { return eval('var b; b'); })(7)", "(function (a, ...b) { return eval('var b; b.length'); })(1, 2, 3)", "(function ([b]) { return eval('var b; b'); })([7])", "(function ({ b }) { return eval('var b; b'); })({ b: 7 })",
  "(function (...b) { eval('var b = 5'); return b; })(1)", "(function ([b]) { eval('var b = 5'); return b; })([1])", "(function (...b) { eval('eval(\"var b\")'); return b[0]; })(7)", "(function (...b) { with ({}) return eval('var b; b[0]'); })(7)",
]) T(s);
