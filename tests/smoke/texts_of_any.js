// `'' + x` and its like where x is of many types at one place, also when some of them come late; JSON.stringify of single values
'use strict';
let sum = 0, ends = [];
const say = (x) => { for (const c of String(x)) sum = (sum * 31 + c.charCodeAt(0)) | 0; };
const told = (f, x) => { try { return typeof (x = f(x)) + ':' + String(x); } catch (e) { return `${e.name}: ${e.message}`; } };
const object = { toString() { return 'text'; }, valueOf() { return 7; } }, dated = { [Symbol.toPrimitive](hint) { return `for ${hint}`; } };
const values = ['a', 1, 2.5, '', true, 'é\u{1F600}', -0, 0, NaN, null, undefined, Infinity, -Infinity, 1e21, 1e-7, 0.000001, 123456789012, 2 ** 31, -(2 ** 31), 2 ** 53, -1.25, false, 5n, 'x'.repeat(40), object, dated, [1, [2, 3]], Symbol('s'), 0.1 + 0.2, 1 / 3, 1e300, 5e-324];
const makers = [
  (x) => '' + x, (x) => x + '', (x) => { let h = ''; h += x; return h; }, (x) => { let h = 'long enough to be the start '; h += x; h += '<'; h += x; return h; }, (x) => '<' + x + '>', (x) => `${x}`, (x) => 'k' + x + x,
  (x) => JSON.stringify(x), (x) => '[' + JSON.stringify(x) + ']', (x) => String(x),
];
const texts = makers.map((f) => new Function('return ' + f)());
// from all at once, one after the other, and each by itself first
for (let i = 0; i < 3000; i++) for (const f of texts) say(told(f, values[i % values.length]));
for (const f of makers.map((f) => new Function('return ' + f)())) for (let k = 0; k < values.length; k++) { for (let i = 0; i < 150; i++) say(told(f, values[k])); say(told(f, values[(k * 7) % values.length])); }
for (const v of values) ends.push(makers.map((f) => told(f, v)).join(' | '));
console.log(ends.join('\n'));

// numbers of which each is another one
const f = new Function('x', "return '' + x"), g = new Function('x', 'return JSON.stringify(x)');
for (const v of ['s', 1, 2.5, true, null, 's']) for (let i = 0; i < 300; i++) f(v);
for (let i = 0; i < 20000; i++) { const x = i & 1 ? i / 8 : i & 2 ? -i : i * 1.1; if (f(x) !== String(x) || g(x) !== String(x)) throw new Error('wrong: ' + String(x)); say(f(x)); }

// what is made is as good as any other text: as a key, as the start of a sum, and next to the one it came from
const o = { 1: 'one', 2.5: 'two', a: 'three', true: 'four', null: 'five' };
for (let i = 0; i < 2000; i++) { const x = [1, 2.5, 'a', true, null][i % 5], k = f(x); say(o[k]); let s = '' + x; const was = s; s += 'more'; s += i; if (was !== String(x) || s !== String(x) + 'more' + i) throw new Error('changed'); say(s); }

// JSON.stringify asks numbers for nothing, and is any function once it is replaced
Number.prototype.toJSON = () => 'never';
for (let i = 0; i < 300; i++) say(g(i) + g(i / 2) + g(true));
const real = JSON.stringify;
for (let i = 0; i < 300; i++) { if (i === 200) JSON.stringify = (x) => 'mine ' + x; say(g(i)); }
JSON.stringify = real;
console.log(sum);
