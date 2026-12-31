// Whole texts as keys, over and over: found[text]. They are not hashed anew each time, and stay the texts that they are.
const make = (n, c) => new Array(n).fill(c).join('');
const spent = (f) => { const from = process.cpuUsage().user; f(); return (process.cpuUsage().user - from) / 1e6; };
const long = make(100000, 'x'), equal = make(100000, 'x'), other = make(99999, 'x') + 'y';
const found = Object.create(null);
found[long] = 1;
let sum = 0;
const time = spent(() => { for (let i = 0; i < 40000; i++) { sum += found[long]; if (long in found) sum++; if (found[other] !== undefined) sum = NaN; } });
console.log(sum, time < 3 ? 'at once' : `took ${time} s`);
console.log(found[equal], found[other], Object.keys(found).length);
// whichever two they are, and three
const more = Array.from({ length: 20 }, (_, i) => make(99999, 'x') + i);
const both = spent(() => { for (const k of more) for (let i = 0; i < 4000; i++) if (!(long in found) || k in found || other in found) sum = NaN; });
console.log(sum, both < 3 ? 'at once' : `took ${both} s`);

// many texts in turns, more than are remembered, and collections in between
const texts = Array.from({ length: 40 }, (_, i) => make(60 + i % 7, String.fromCharCode(97 + i % 26)) + i), all = {};
for (let r = 0; r < 50; r++) for (let i = 0; i < texts.length; i++) { const k = texts[i]; all[k] = (all[k] ?? 0) + i; if (all[`${k}?`] !== undefined) throw new Error('wrong'); }
console.log(texts.every((k, i) => all[k] === 50 * i), Object.keys(all).length);
let wrong = 0;
for (let i = 0; i < 20000; i++) {
  const k = make(50, 'k') + (i % 100), o = { [k]: i }; // new strings, whose places others had before
  if (o[k] !== i || o[texts[i % 40]] !== undefined) wrong++;
}
console.log('wrong', wrong);

// a text that grows is another key each time
const steps = {};
let s = make(48, 's');
for (let i = 0; i < 300; i++) { steps[s] = i; s += i % 10; if (steps[s] !== undefined) wrong++; }
s = make(48, 's');
for (let i = 0; i < 300; i++) { if (steps[s] !== i) wrong++; s += i % 10; }
const joined = (a, b) => steps[a + b + a];
for (let i = 0; i < 5000; i++) { steps[texts[1] + i % 3 + texts[1]] = i; if (joined(texts[1], i % 3) !== i) wrong++; }
console.log('wrong', wrong, Object.keys(steps).length);

// deleted, defined, asked for in other ways
delete found[long];
console.log(long in found, found[long], Object.hasOwn(found, long));
Object.defineProperty(found, long, { get: () => 'got', configurable: true });
console.log(found[equal], Reflect.get(found, long), long in found);
class A { static [long]() { return 'called'; } }
console.log(A[long](), A[equal].name.length);
