// Where Intl wants a number, a BigInt is refused, also one that an object gives; and what its errors say.
const tell = (f) => { try { return String(f()); } catch (e) { return `${e.name}: ${e.message}`; } };
const dates = new Intl.DateTimeFormat('en', { timeZone: 'UTC' });
for (const value of [1n, { valueOf: () => 1n }, Symbol('s'), null, '1', NaN]) {
  console.log(typeof value);
  for (const name of ['format', 'formatToParts']) console.log(' ', name, tell(() => dates[name](value)));
  for (const name of ['formatRange', 'formatRangeToParts']) console.log(' ', name, tell(() => dates[name](value, 1)), '|', tell(() => dates[name](1, value)));
  for (const name of ['minimumFractionDigits', 'maximumSignificantDigits', 'minimumIntegerDigits', 'roundingIncrement']) console.log(' ', name, tell(() => new Intl.NumberFormat('en', { [name]: value })));
  console.log('  other options', tell(() => new Intl.DateTimeFormat('en', { fractionalSecondDigits: value })), '|', tell(() => new Intl.DurationFormat('en', { fractionalDigits: value })));
  console.log('  length', tell(() => Intl.getCanonicalLocales({ length: value, 0: 'de' })));
}
console.log(tell(() => dates.formatRange(1)), '|', tell(() => dates.formatRange()));

for (const name of ['ListFormat', 'DurationFormat', 'Segmenter', 'NumberFormat', 'Locale']) console.log(name, [1, null, 'x'].map((o) => tell(() => new Intl[name]('en', o))).join(' | '));
const list = new Intl.ListFormat('en');
for (const value of [1, null, true, {}, Symbol('s'), 1n, () => 1, [1], { [Symbol.iterator]: 1 }, { [Symbol.iterator]: () => 1 }, 'abc', new Set(['a', 'b'])]) console.log(tell(() => list.format(value)));
{ // the method is asked for once
  let asked = 0;
  console.log(list.format({ get [Symbol.iterator]() { asked++; return function* () { yield 'a'; yield `${this.x}`; }; }, x: 'b' }), asked);
}
console.log(tell(() => new Intl.DurationFormat('en').format(1)), '|', tell(() => Temporal.Duration.from(null)));

for (const value of [1, 1n, 'x', null, undefined, {}, [], Symbol('s')]) console.log([
  () => new Uint8Array(1).map(value), () => new Uint8Array(1).filter(value), () => [1].map(value), () => Map.groupBy([1], value), () => Object.groupBy([1], value),
].map(tell).join(' | '));
console.log(tell(() => BigInt(Symbol('s'))), '|', tell(() => new BigInt64Array(1).fill(Symbol('t'))), '|', tell(() => BigInt.asIntN(8, Symbol())));
