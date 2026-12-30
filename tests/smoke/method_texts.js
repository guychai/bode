// What Node says when a method that the language itself looks for is there, but is no function; and of what the methods of Set are given.
'use strict';
const assert = require('assert');

const S = Symbol, o = (key, v = 4) => ({ [key]: v });
const said = async (f) => { try { await f(); return 'fine'; } catch (e) { return `${e.constructor.name}: ${e.message}`; } };
const looked = (key, v = '4') => `TypeError: '${v}' returned for property '${key}' of object '#<Object>' is not a function`;
const walk = (sort, v) => ({ [sort]() { return { next() { return {}; }, return: v, throw: v }; } });
const star = async (sort, how) => { const w = walk(sort, 4), g = (async function* () { yield* w; })(); await g.next(); await g[how](1); };
const from = (name) => `TypeError: Array.fromAsync requires that the property of the first argument, items[Symbol.${name}], when exists, be a function`;

(async () => { for (const [f, text] of [
  [() => 'abc'.replace(o(S.replace)), 'TypeError: number 4 is not a function'],
  [() => 'abc'.split(o(S.split, 's')), 'TypeError: string "s" is not a function'],
  [() => 'abc'.matchAll(o(S.matchAll, true)), 'TypeError: boolean true is not a function'],
  [() => 'abc'.match(o(S.match)), looked('Symbol(Symbol.match)')],
  [() => 'abc'.search(o(S.search, S('w'))), looked('Symbol(Symbol.search)', 'Symbol(w)')],
  [() => 'abc'.replaceAll(o(S.replace, {}), 'x'), looked('Symbol(Symbol.replace)', '#<Object>')],
  [() => 'a4'.replaceAll({ [S.replace]: null, toString: () => 'a' }, 'x'), 'fine'],
  [() => 1 instanceof o(S.hasInstance), 'TypeError: number 4 is not a function'],
  [() => Iterator.concat(o(S.iterator)), looked('Symbol(Symbol.iterator)')],
  [() => Iterator.from({ next() { return {}; }, return: 4 }).return(), looked('return')],
  [() => Array.fromAsync(o(S.asyncIterator)), from('asyncIterator')], [() => Array.fromAsync(o(S.iterator)), from('iterator')],
  [async () => { const it = o(S.asyncIterator); for await (const x of it); }, 'TypeError: it is not async iterable'],
  [async () => { const it = o(S.iterator); for await (const x of it); }, 'TypeError: it is not async iterable'],
  [async () => { for await (const x of walk(S.asyncIterator, 4)) break; }, 'TypeError: number 4 is not a function'],
  [async () => { for await (const x of walk(S.iterator, 's')) break; }, 'TypeError: string "s" is not a function'],
  [() => star(S.asyncIterator, 'return'), 'TypeError: number 4 is not a function'], [() => star(S.asyncIterator, 'throw'), 'TypeError: number 4 is not a function'],
  [() => star(S.iterator, 'throw'), 'TypeError: number 4 is not a function'],
  [() => { const w = walk(S.iterator, 4), g = (function* () { yield* w; })(); g.next(); g.throw(1); }, 'TypeError: number 4 is not a function'],
  [() => new DisposableStack().use(o(S.dispose)), 'TypeError: Symbol(Symbol.dispose) is not a function'],
  [() => new Set([1]).union(4), 'TypeError: Set.prototype.union argument must be an object'],
  [() => new Set([1]).isSubsetOf(), 'TypeError: Set.prototype.isSubsetOf argument must be an object'],
  [() => new Set([1]).union({}), 'TypeError: The .size property is NaN'], [() => new Set([1]).union({ size: -1.5 }), "RangeError: '-1' is an invalid size"],
  [() => new Set([1]).union({ size: 1, has: 4 }), 'TypeError: string "has" is not a function'], [() => new Set([1]).union({ size: 1, has() {} }), 'TypeError: string "keys" is not a function'],
  [() => new Set([1]).union({ size: 1, has() {}, keys: () => 4 }), 'TypeError: Result of the keys method is not an object'],
  [() => new Set([1]).union({ size: 1, has() {}, keys: () => ({}) }), 'TypeError: string "next" is not a function'],
]) assert.strictEqual(await said(f), text, `${f}`);
console.log('ok'); })();
