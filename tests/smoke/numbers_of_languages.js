// Usual numbers are formatted by what is known of their kind; the parts are made one by one. Both have to say the same, and what Node says.
const assert = require('node:assert');
const { createHash } = require('node:crypto');
const kinds = [{}, { minimumFractionDigits: 2 }, { maximumFractionDigits: 0 }, { minimumFractionDigits: 1, maximumFractionDigits: 6 }, { maximumFractionDigits: 16 }, { useGrouping: false }, { useGrouping: 'min2' }, { useGrouping: 'always' },
  { style: 'currency', currency: 'USD' }, { style: 'currency', currency: 'EUR', currencySign: 'accounting' }, { style: 'currency', currency: 'JPY', currencyDisplay: 'code' }, { style: 'currency', currency: 'CHF', currencyDisplay: 'name' },
  { style: 'percent' }, { style: 'unit', unit: 'liter', unitDisplay: 'long' }, { minimumIntegerDigits: 4 }, { maximumSignificantDigits: 3 }, { signDisplay: 'always' }, { signDisplay: 'negative' }, { roundingMode: 'floor' }, { notation: 'compact' }, { roundingIncrement: 5, minimumFractionDigits: 2, maximumFractionDigits: 2 },
  { trailingZeroDisplay: 'stripIfInteger', minimumFractionDigits: 2 }];
const values = [0, -0, 1, -1, 12, 999, 1000, -1000, 9999, 12345, 1234567, 123456789, 0.5, 0.05, 0.005, 0.0005, -0.0004, 1.005, 1.5, 2.5, 9.995, 9.9995, 99.9999, 999.9999, -999.9995, 1234.5678, 0.1 + 0.2, 1e-7, 1.25e-6, 1e14 + 0.5, 999999999999999, 1e15, 1e21, 1e100, 1.7976931348623157e308, 5e-324, NaN, Infinity, -Infinity];
let seed = 5;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = 0; i < 60; i++) values.push((random() - 0.3) * 10 ** Math.floor(random() * 18 - 4), Math.round(random() * 1e7) / 10 ** Math.floor(random() * 6));
const all = createHash('sha256');
for (const l of ['en-US', 'de', 'en-IN', 'fr', 'es', 'pl', 'ar-EG', 'he', 'de-CH', 'hi', 'ja', 'pt-PT']) {
  for (const o of kinds) {
    const f = new Intl.NumberFormat(l, o);
    for (const v of values) {
      const text = f.format(v);
      assert.strictEqual(text, f.formatToParts(v).map((p) => p.value).join(''), `${l} ${JSON.stringify(o)} ${v}`);
      if (Object.keys(o).length === 0) assert.strictEqual(v.toLocaleString(l), text);
      all.update(`${text}\n`);
    }
  }
}
for (let i = 0; i < 20; i++) assert.strictEqual((1234.5).toLocaleString(i % 2 ? 'de' : 'en-US') + (1234.5).toLocaleString(undefined), (i % 2 ? '1.234,5' : '1,234.5') + (1234.5).toLocaleString());
assert.throws(() => (1).toLocaleString('x'), RangeError);
console.log(all.digest('hex').slice(0, 16));
