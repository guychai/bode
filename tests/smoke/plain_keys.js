// Names and symbols in variables read from numbers, texts and boolean values, characters behind the end of a text, and `x == 'text'` for all kinds of `x`:
// while machine code is at work, and after what it relies on has changed. Expected texts from Node.
let sum = 0, count = 0; const say = (x) => { const t = typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x); count++; for (let i = 0; i < t.length; i++) sum = (sum * 31 + t.charCodeAt(i)) | 0; };
const part = (name) => { console.log(name, count, sum); count = sum = 0; };
const told = (f) => { try { return f(); } catch (e) { return e.name + ': ' + e.message; } };
const name = '$isIt', mark = Symbol('mark'), get = (v, k) => v[k], isIt = (v) => !!v[name], marked = (v) => v[mark], iter = (v) => v != null && v[Symbol.iterator], call = (v, k, ...a) => v[k](...a);
const values = [1, 2.5, -0, 'text', '', true, false, { $isIt: 1, [mark]: 2 }, [1], 7n, Symbol.iterator, () => 1, new Date(0), Object('box')], names = ['toFixed', 'length', 'own', 'constructor', '1', '-1', '0', 'valueOf', '', '__proto__', mark, Symbol.iterator, Symbol.toPrimitive, 1, -1, 2.5, 'charAt', String('to' + 'String')];
const all = () => { for (let i = 0; i < 900; i++) { say(isIt(i)); say(isIt('t' + (i & 3))); say(marked(i)); say(typeof iter(i)); say(typeof iter('x')); say(isIt(i % 2 === 0)); }
  for (let i = 0; i < 1500; i++) { const v = values[i % values.length]; say(isIt(v)); say(String(marked(v))); say(typeof iter(v)); }
  for (let j = 0; j < 12; j++) for (const v of values) for (const k of names) { const x = get(v, k); say(typeof x === 'object' || typeof x === 'function' ? typeof x + (typeof x === 'function' ? x.name : '') : x); }
  for (let i = 0; i < 600; i++) { say(call(i / 4, 'toFixed', 1)); say(call('abc', 'charAt', i & 3)); say(call('abc', i & 1 ? 'slice' : 'substring', 1)); say(told(() => call(i, 'none'))); } };
all(); part('names');
Number.prototype[name] = 1; String.prototype[mark] = 'here'; all(); delete Number.prototype[name]; delete String.prototype[mark]; all();
Object.defineProperty(Number.prototype, name, { configurable: true, get() { 'use strict'; return this === 5; } }); Object.defineProperty(Object.prototype, mark, { configurable: true, value: 'root' }); all(); delete Number.prototype[name]; delete Object.prototype[mark]; all();
{ const { toFixed } = Number.prototype, { charAt } = String.prototype; Number.prototype.toFixed = () => 'fixed'; String.prototype.charAt = function (i) { return this + i; }; all(); Number.prototype.toFixed = toFixed; String.prototype.charAt = charAt; all(); }
part('names that change');
// characters
const at = (s, i) => s[i], walk = (s) => { let i = 0, c, n = 0; while ((c = s[i++]) !== undefined) n += c.charCodeAt(0); return n * 100 + i; }, truth = (s) => { let i = 0, t = ''; while (s[i]) t = s[i++] + t; return t; }, peek = (s) => { let t = ''; for (let i = 0; i <= s.length; i++) t += s[i + 1] === s[i] ? '=' : s[i + 1] ? s[i] : '.'; return t; };
const texts = ['', 'a', 'ab', 'aab', 'grün', '\u{1F600}x', 'lang'.repeat(9), '\0', String.fromCharCode(0x3b1, 0x4e00, 255, 256)], places = [0, 1, 2, 3, -1, -0, 1.5, 99, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 2, 2 ** 32 - 1, 2 ** 32, NaN, '1', '-1', 'length'];
const chars = () => { for (let i = 0; i < 1200; i++) { const s = texts[i % texts.length]; say(walk(s)); say(truth(s)); say(peek(s)); say(at(s, i & 7)); say(at('abc', -(i & 3))); say(at(s, places[i % places.length])); } };
chars(); part('characters');
String.prototype[5] = 'five'; chars(); delete String.prototype[5]; chars(); Object.prototype[2] = 'two'; chars(); delete Object.prototype[2]; String.prototype[-1] = 'last'; chars(); delete String.prototype[-1]; chars();
Object.defineProperty(Object.prototype, 3, { configurable: true, get() { return typeof this; } }); chars(); delete Object.prototype[3]; chars(); part('characters above');
// comparisons
const isProto = (k) => k == '__proto__', notA = (k) => 'a' != k, isSix = (k) => k == '6', isNone = (k) => k == '', isNaNs = (k) => k == 'NaN', sw = (k) => { if (k == 'one') return 1; else if (k == 'two') return 2; else if (k != 'three') return 4; return 3; };
const keys = [1, 6, 0, NaN, 'a', '6', '__proto__', '__pro' + 'to__', '', 'one', 'two', 'three', null, undefined, true, false, Symbol('a'), 6n, { toString() { return '__proto__'; } }, ['a'], ['6'], [], Object('two'), { valueOf() { return 'three'; } }, { [Symbol.toPrimitive]: () => 'one' }, () => 1, { toString() { throw new RangeError('thrown'); } }, Object.create(null)];
const compare = (l) => { for (let i = 0; i < l.length; i++) say(told(() => [isProto(l[i]), notA(l[i]), isSix(l[i]), isNone(l[i]), isNaNs(l[i]), sw(l[i])])); };
for (let i = 0; i < 500; i++) { say(isProto(i)); say(sw(i)); } for (let i = 0; i < 500; i++) { say(isProto('k' + i)); say(isProto(Symbol.iterator)); } for (let i = 0; i < 100; i++) compare(keys); for (let i = 0; i < 40; i++) for (const k of keys) compare([k, k, k]);
part('comparisons');
