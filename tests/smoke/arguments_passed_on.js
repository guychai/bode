// `f.apply(this, arguments)` after the function has written to its `arguments`, and with all else that a program can do to them
let sum = 0;
const say = (x) => { for (const c of String(x)) sum = (sum * 31 + c.charCodeAt(0)) | 0; };
const told = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
const target = function (a, b, c, d) { return `${typeof this} ${a} ${b} ${c} ${d} ${arguments.length}`; };
const strict = function (a, b) { 'use strict'; return `${this} ${a} ${b} ${arguments.length}`; };
// (as Handlebars wraps its helpers)
const wrap = (f, change) => function () { const last = arguments[arguments.length - 1]; arguments[arguments.length - 1] = change(last); return f.apply(this, arguments); };
const passes = [target, strict, Math.max, String].map((f) => [wrap(f, (x) => x + 1), wrap(f, () => 'new'), function () { return f.apply(this, arguments); }, function () { return Reflect.apply(f, this, arguments); }, function () { arguments[0]++; return f.apply(1, arguments); }]);
const lists = [[1], [1, 2], ['a', 'b', 'c'], [1.5, null, undefined, true], [1, 2, 3, 4, 5, 6, 7, 8], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [], [{}, []]];
for (let i = 0; i < 4000; i++) for (const group of passes) { const l = lists[i % lists.length]; say(told(() => group[i % group.length].apply(i % 3 ? null : 'x', l))); say(told(() => group[0](i, i))); say(told(() => group[2](i, i / 2, 'z'))); }

// each change alone, late, in hot code
const changes = {
  none() {}, shorter(a) { a.length = 1; }, longer(a) { a.length = 4; }, text(a) { a.length = '2'; }, minus(a) { a.length = -0; }, gone(a) { delete a[0]; }, back(a) { delete a[0]; a[0] = 'again'; },
  getter(a) { Object.defineProperty(a, 0, { get() { say('read'); return 'got'; } }); }, frozen(a) { Object.freeze(a); }, more(a) { a[5] = 'five'; }, named(a) { a.name = 1; }, lengthless(a) { delete a.length; }, proto(a) { Object.setPrototypeOf(a, { 1: 'above' }); delete a[1]; }, hidden(a) { Object.defineProperty(a, 1, { enumerable: false }); },
};
const lines = [];
for (const [name, change] of Object.entries(changes)) {
  const pass = new Function('target', 'change', 'return function () { if (arguments[0] === 77) change(arguments); arguments[1] = "w"; return target.apply(this, arguments); }')(target, change);
  const made = new Function('N', 'change', 'return function () { if (arguments[0] === 77) change(arguments); return Reflect.construct(N, arguments); }')(function N(a, b) { this.s = `${a} ${b} ${arguments.length}`; }, change);
  for (let i = 0; i < 300; i++) { say(pass(i % 100, 2, 3)); say(made(i % 100, 2, 3).s); }
  lines.push(`${name}: ${told(() => pass(77, 2, 3))}, ${told(() => made(77, 2, 3).s)}`);
}
console.log(lines.join('\n'));

// a function whose parameters are its arguments has others
function mapped(a, b) { arguments[0] = 'x'; b = 'y'; return target.apply(this, arguments) + a + b; }
for (let i = 0; i < 500; i++) say(mapped(i, i, i));

// undefined and numbers
const add = (a, b) => a + b;
let none;
for (let i = 0; i < 1000; i++) { say(add(none, i)); say(add(i, none)); say(none + i / 2); if (i > 700) say(add([none, 'a', 1, null][i & 3], [i, none, 'b'][i % 3])); }
console.log(sum);
