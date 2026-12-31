// A function behind a label at the top of eval code is declared like `var`: it may be declared again, also by eval code in it.
const T = (s) => { try { console.log(s.padEnd(110), '=>', new Function('log', s)([])); } catch (e) { console.log(s.padEnd(110), '=>', e.name, e.message); } delete globalThis.g; };
for (const s of [
  "eval('lab: function g() { return 1 } eval(\"function g() { return 2 }\")'); return g()", "eval('lab: function g() {} eval(\"var g\")'); return typeof g", "eval('lab: function g() {} { eval(\"function g() {}\") }'); return typeof g",
  "eval('l: m: function g() {} for (var w of [1, 2]) { eval(\"{ eval(\\\\\"function g() { return w }\\\\\") }\") }'); return g()", "eval('var t = typeof g; lab: function g() {}'); return t", "eval('lab: function g() {} g = 5'); return g",
  "eval('lab: function g() { return 1 } function g() { return 2 }'); return g()", "eval('function g() { return 1 } lab: function g() { return 2 }'); return g()", "eval('lab: function g() {} var g = 3'); return g", "eval('lab: function g() {} let g'); return 1", "eval('let g; lab: function g() {}'); return 1",
  "let g; eval('lab: function g() {}')", "{ let g; eval('lab: function g() {}') }", "eval('{ lab: function g() {} } '); return typeof g", "eval('{ lab: function g() {} eval(\"var g\") }')", "'use strict'; eval('lab: function g() {}')",
  "eval('lab: function g() {}'); return delete g", "(0, eval)('lab: function g() {} eval(\"function g() { return 7 }\")'); return globalThis.g()", "(0, eval)('lab: function g() {}'); return Object.getOwnPropertyDescriptor(globalThis, 'g').configurable",
  "const h = (function () { eval('lab: function g() { return g; }'); return g; })(); return h() === h", "eval('lab: function g() { return 1 }'); eval('lab: function g() { return 2 }'); return g()",
]) T(s);
