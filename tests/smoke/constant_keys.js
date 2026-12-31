'use strict';
process.env.TZ = 'UTC';
// `x[KEY]` with a name or symbol that is always the same, for values of all kinds at one place, as libraries ask whether something is one of theirs: before and after the
// code is hot, and with prototypes that change.
const IS = '@@__IS_ONE__@@', SY = Symbol('one'), NUM = '3', LEN = 'length', MINUS = '-1', NOT = 'nobody has this';
const show = (name, v) => console.log(name, JSON.stringify(v, (k, x) => (x === undefined ? 'undefined' : typeof x === 'function' ? `f ${x.name}` : typeof x === 'symbol' ? String(x) : typeof x === 'bigint' ? `${x}n` : x)));
class One { get [SY]() { return this.v; } get late() { return `late ${this.v}`; } constructor(v) { this.v = v; } }
One.prototype[IS] = true;
const many = {};
for (let i = 0; i < 300; i++) many[`k${i}`] = i;
many[IS] = 'many';
const dict = Object.create(null);
for (let i = 0; i < 40; i++) dict[`d${i}`] = i;
delete dict.d3;
dict[SY] = 'dict';
const values = [new One(1), { [IS]: 5 }, { a: 1 }, [1, 2, 3, 4], 'some text', '', 5, 1.5, true, false, Symbol('v'), 7n, () => 1, many, dict, new Map(), new Date(0), Object.create({ [SY]: 'up' }), new Uint8Array(4), new Proxy({ [IS]: 'behind' }, {}), Object.freeze([1])];
const ways = {
  is: (x) => x[IS], sy: (x) => x[SY], num: (x) => x[NUM], len: (x) => x[LEN], minus: (x) => x[MINUS], not: (x) => x[NOT], iterator: (x) => x[Symbol.iterator], tag: (x) => x[Symbol.toStringTag],
  both: (x) => x && (Symbol.iterator && x[Symbol.iterator] || x['@@iterator']), called: (x) => (x['toString'] ? x['toString']() : 'none'), late: (x) => x['late'], middle: (x) => `${typeof x[IS]}${typeof x[SY]}`,
};
const all = (when) => { for (const k in ways) show(`${when} ${k}`, values.map((x) => { try { const r = ways[k](x); return k === 'is' || typeof r !== 'object' ? r : 'object'; } catch (e) { return e.name; } })); for (const k in ways) show(`${when} ${k} none`, [null, undefined].map((x) => { try { return ways[k](x); } catch (e) { return e.message; } })); };
all('cold');
const warm = () => { for (let i = 0; i < 4000; i++) for (const k in ways) { if (k === 'called' && i % 9) continue; ways[k](values[i % 19]); } };
warm();
all('hot');
const now = (name) => { for (const k of ['is', 'sy', 'not', 'middle']) show(`${name} ${k}`, values.map((x) => ways[k](x))); };
String.prototype[IS] = 'text';
Number.prototype[SY] = 'number';
now('given');
Object.defineProperty(Boolean.prototype, IS, { configurable: true, get() { return `${typeof this} ${this}`; } });
Object.defineProperty(String.prototype, SY, { configurable: true, get() { return `${typeof this} ${this}`; } });
warm();
now('getters');
Object.prototype[NOT] = 'all';
now('all');
delete Object.prototype[NOT];
delete String.prototype[IS];
delete String.prototype[SY];
delete Number.prototype[SY];
delete Boolean.prototype[IS];
now('gone');
String.prototype.toString = function () { return 'mine'; };
show('own toString', ['a', 5].map((x) => ways.called(x)));
warm();
all('at last');
