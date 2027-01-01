// What symbols are as texts: of all lengths, with and without a description, and after what a program changes
'use strict';
const long = 'd'.repeat(5000), wide = '\u{1F600}é\ud800', parts = ['ab', 'cd'].map((x) => x.repeat(300)).join('-'), text = 'the text it is cut from';
const all = [Symbol(), Symbol(undefined), Symbol(''), Symbol('a'), Symbol(' b )'), Symbol(wide), Symbol(long), Symbol(parts), Symbol(text.slice(4, 8)), Symbol(text + all0()), Symbol(5), Symbol(null), Symbol.for('a'), Symbol.for(''), Symbol.for(long), Symbol.iterator, Symbol.asyncIterator];
function all0() { return '!'.repeat(40); }
const sum = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return `${s.length}:${h}:${s.slice(0, 20)}:${s.slice(-9)}`; };
const ways = { toString: (s) => s.toString(), String: (s) => String(s), called: (s) => Symbol.prototype.toString.call(s), object: (s) => Object(s).toString(), description: (s) => String(s.description), same: (s) => String(s.toString() === String(s) && s.toString() === `Symbol(${s.description ?? ''})`), key: (s) => ({ [s]: 1, [s.toString()]: 2 })[`Symbol(${s.description ?? ''})`] + '' };
for (const w in ways) { const last = []; for (let i = 0; i < 300; i++) for (let k = 0; k < all.length; k++) { const t = sum(ways[w](all[k])); if (last[k] !== t) console.log(w, k, last[k] = t); } }
const tried = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
for (let i = 0; i < 4; i++) { const r = [() => Symbol.prototype.toString.call('x'), () => Symbol.prototype.toString.call({}), () => `${all[3]}`, () => all[3] + '', () => Symbol(all[3]), () => Symbol('x'.repeat(2 ** 29 - 24)).toString().length, () => Symbol.keyFor(all[12]), () => String(Symbol.keyFor(all[3]))].map(tried).join('\n'); if (i % 3 === 0) console.log(r); }
Symbol.prototype.toString = () => 'mine'; console.log(all[3].toString(), String(all[3])); delete Symbol.prototype.toString; console.log(all[3].toString(), tried(() => String(all[3])));
