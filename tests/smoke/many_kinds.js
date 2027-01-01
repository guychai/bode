'use strict';
// One place reads properties of objects of many shapes, and of texts, numbers and all other values among them; and functions that used up their room for pieces of machine code
// meet something new, and start over
const assert = require('node:assert'), shapes = Array.from({ length: 24 }, (_, i) => ({ ['p' + i]: i, name: 'n' + i }));
const warm = (f) => { for (const o of shapes) for (let i = 0; i < 3000; i++) f(o); return f; };
const big = 7n, sym = Symbol('s'), made = (k) => new Function('x', `return ${k}`);
const reads = { method: made('typeof x.trim'), number: made('x.toFixed'), none: made('x.nothing'), name: made('x.name'), got: made('x.kind'), called: made('x.toString()'), maybe: made('x?.name') };
for (const f of Object.values(reads)) warm(f);
const values = ['abc', 5, 1.5, true, false, { name: 'o' }, [1, 2], 'x', -0, NaN, () => 1, new Map([[1, 2]])];
const same = (f, want, rounds = 20000) => { for (let i = 0; i < rounds; i++) { const k = i % values.length, got = f(values[k]); if (!Object.is(got, want[k])) assert.fail(`${i}: ${String(got)}, not ${String(want[k])}`); } };
const wanted = (f) => values.map(f);
same(reads.method, wanted((v) => typeof v === 'string' ? 'function' : 'undefined'));
same(reads.number, wanted((v) => typeof v === 'number' ? Number.prototype.toFixed : undefined));
same(reads.none, wanted(() => undefined));
same(reads.name, wanted((v) => v.name));
same(reads.maybe, wanted((v) => v?.name));
same(reads.called, wanted((v) => String(v)));

// the prototypes change while the code is hot: a value, a getter that sees the value itself, and nothing again
String.prototype.nothing = 'of texts'; same(reads.none, wanted((v) => typeof v === 'string' ? 'of texts' : undefined));
Object.prototype.nothing = 'of all'; same(reads.none, wanted((v) => typeof v === 'string' ? 'of texts' : 'of all'));
delete String.prototype.nothing; same(reads.none, wanted(() => 'of all'));
delete Object.prototype.nothing; same(reads.none, wanted(() => undefined));
for (const C of [String, Number, Boolean]) Object.defineProperty(C.prototype, 'kind', { configurable: true, get: new Function('return typeof this + typeof this.valueOf();') });
same(reads.got, wanted((v) => /string|number|boolean/.test(typeof v) ? 'object' + typeof v : undefined));
for (const C of [String, Number, Boolean]) Object.defineProperty(C.prototype, 'kind', { configurable: true, get() { return typeof this; } });
same(reads.got, wanted((v) => /string|number|boolean/.test(typeof v) ? typeof v : undefined));
for (const C of [String, Number, Boolean]) delete C.prototype.kind;
same(reads.got, wanted(() => undefined));
// what has no type of its own in machine code, and what has no properties at all
for (let i = 0; i < 2000; i++) {
  assert.strictEqual(reads.called(big), '7'); assert.strictEqual(reads.called(sym), 'Symbol(s)'); assert.strictEqual(reads.none(sym), undefined); assert.strictEqual(reads.maybe(undefined), undefined); assert.strictEqual(reads.maybe(null), undefined);
  for (const v of [undefined, null]) { let text = ''; try { reads.none(v); } catch (err) { text = err.message; } assert.strictEqual(text, `Cannot read properties of ${v} (reading 'nothing')`); }
}

// more pieces than there is room for, again and again: each time all that comes later is new to the function
const COUNT = 70, places = Array.from({ length: COUNT }, (_, i) => `if (k === ${i}) s += o.a${i} ?? 1;`).join(' ');
const many = new Function('o', 'k', `let s = 0; ${places} return s + o.z;`), within = new Function('o', 'k', `let s = ''; try { ${places} if (k === -1) throw new Error('x' + o.z); } catch (err) { s = err.message; } finally { s += '.'; } return s + o.z;`);
const each = new Function('o', 'k', `return [...(function* () { let s = 0; ${places} yield s; yield s + o.z; })()].join()`);
for (let turn = 0; turn < 5; turn++) {
  const two = Array.from({ length: COUNT }, (_, i) => [{ ['t' + turn]: 0, ['a' + i]: 1, z: 1 }, { q: 1, ['t' + turn]: 0, ['a' + i]: 'x', z: 2 }]);
  for (let i = 0; i < 60000; i++) {
    const k = i % COUNT, b = (i / COUNT | 0) % 2, o = two[k][b], start = b ? '0x' : 1;
    if (many(o, k) !== start + o.z) assert.fail(`many, ${turn} ${i}`);
    if (i % 4 === 0 && within(o, k) !== (b ? 'x' : '1') + '.' + o.z) assert.fail(`within, ${turn} ${i}: ${within(o, k)}`);
    if (i % 8 === 0 && each(o, k) !== `${start},${start + o.z}`) assert.fail(`each, ${turn} ${i}`);
  }
  const last = [{ ['u' + turn]: 1, z: 5 }, { y: turn, z: 'six' }, Object.create({ z: 7 }), { get z() { return turn; } }];
  for (let i = 0; i < 40000; i++) {
    const o = last[i >> 2 & 3];
    if (many(o, 99) !== 0 + o.z) assert.fail(`many, late, ${turn} ${i}`);
    if (i % 4 === 0 && within(o, -1) !== 'x' + o.z + '.' + o.z) assert.fail(`within, late, ${turn} ${i}`);
    if (i % 8 === 0 && each(o, 99) !== `0,${0 + o.z}`) assert.fail(`each, late, ${turn} ${i}`);
  }
}
console.log('fine');
