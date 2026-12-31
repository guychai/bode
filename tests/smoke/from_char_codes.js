'use strict';
// String.fromCharCode with several arguments, which machine code does for two to four whole numbers.
const out = [];
const two = (a, b) => String.fromCharCode(a, b), three = (a, b, c) => String.fromCharCode(a, b, c), four = (a, b, c, d) => String.fromCharCode(a, b, c, d), five = (a, b, c, d, e) => String.fromCharCode(a, b, c, d, e), some = (...l) => String.fromCharCode(...l);
const units = (s) => typeof s + s.length + ':' + Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16)).join();
const values = [0, 1, 65, 97, 0xE9, 0x4E00, 0xD83D, 0xDE00, 0xFFFF, 0x10000, 0x10041, -1, -65536, 2 ** 31, 2 ** 32 + 66, 2 ** 53 - 1, 65.9, -0.5, NaN, Infinity, 1e300, '66', '', null, undefined, true, { valueOf: () => 67 }];
const round = () => { const r = []; for (let i = 0; i < values.length; i++) for (const step of [1, 5]) { const at = (k) => values[(i + k * step) % values.length]; r.push(units(two(at(0), at(1))), units(three(at(0), at(1), at(2))), units(four(at(0), at(1), at(2), at(3))), units(five(at(0), at(1), at(2), at(3), at(4))), units(some(at(0), at(1), at(2)))); } return r.join('\n'); };
const cold = round();
for (let n = 0; n < 5; n++) {
  for (let i = 0; i < 3000; i++) { const a = i & 0xFFFF, b = i * 7 & 0xFFFF; if (two(a, b) !== String.fromCharCode(a) + String.fromCharCode(b) || three(b, 65, a) !== two(b, 65) + String.fromCharCode(a) || four(a, b, b, a) !== two(a, b) + two(b, a)) { out.push('wrong ' + i); break; } }
  if (round() !== cold) out.push('differs when hot ' + n);
}
// they are texts as others: names of properties, keys, parts of sums
{ const o = { ab: 1, abc: 2, abcd: 3 }, m = new Map([['ab', 4], ['abcd', 5]]); let s = 0, t = ''; for (let i = 0; i < 500; i++) { s += o[two(97, 98)] + o[three(97, 98, 99)] + o[four(97, 98, 99, 100)] + m.get(two(97, 98)) + m.get(four(97, 98, 99, 100)); t += two(48 + i % 10, 32); } out.push(s, t.length, t.slice(-8)); }
{ const order = []; const v = (n) => ({ valueOf() { order.push(n); return n; } }); for (let i = 0; i < 100; i++) three(65, 66, 67); three(v(1), 65, v(2)); out.push(order.join()); try { two(65, 1n); } catch (e) { out.push(`${e}`); } try { two(Symbol(), 1); } catch (e) { out.push(`${e}`); } }
out.push(cold);
console.log(out.join('\n'));
