// Plural rules, relative times and percentages of whole and other numbers, and the case of letters by language: the short ways give what the long ones do. Compared with Node.
'use strict';
const assert = require('node:assert');
const { createHash } = require('node:crypto');
const numbers = [0, -0, 1, 2, 3, 5, 7, 8, 10, 11, 12, 21, 22, 100, 101, 1000, 1234, 1e6, 2e6, -1, -2, -1000, 1.5, 0.5, -1.5, 1e14, 1e15, 123456789012];
const parts = [...numbers, 0.57, 0.565, 0.005, 0.0049, 0.995, 0.99999, 0.01, 0.1, 0.123456, -0.123, -0.001, 1e-7, 1e-6, 1e12, 9.99e12, 1e13, 1e21, 123456789.12345, NaN, Infinity, 0.285, 0.145, 1.005];
const units = ['second', 'minutes', 'hour', 'day', 'weeks', 'month', 'quarter', 'year'];
const digest = (f) => { const h = createHash('sha256'); f((text) => h.update(`${text}\n`)); return h.digest('hex').slice(0, 16); };
const languages = ['en', 'de', 'es', 'pl', 'ar', 'fr', 'hi', 'ja', 'cs', 'cy', 'lv', 'he', 'en-IN', 'de-CH', 'lt'];
for (const l of languages) {
  console.log(l, digest((add) => {
    for (const o of [{}, { type: 'ordinal' }, { minimumFractionDigits: 1 }, { maximumSignificantDigits: 2 }, { minimumIntegerDigits: 3 }, { notation: 'compact' }, { maximumFractionDigits: 0 }, { roundingIncrement: 5, maximumFractionDigits: 0 }]) {
      const rules = new Intl.PluralRules(l, o);
      add(numbers.map((n) => rules.select(n)));
      add(JSON.stringify(rules.resolvedOptions()));
    }
  }), digest((add) => {
    for (const o of [{}, { numeric: 'auto', style: 'short' }, { style: 'narrow' }]) {
      const time = new Intl.RelativeTimeFormat(l, o);
      for (const u of units) for (const n of numbers) { const text = time.format(n, u); assert.strictEqual(text, time.formatToParts(n, u).map((p) => p.value).join('')); add(text); }
    }
  }), digest((add) => {
    for (const o of [{}, { maximumFractionDigits: 2 }, { minimumFractionDigits: 1 }, { maximumFractionDigits: 20 }, { signDisplay: 'always' }, { useGrouping: false }]) {
      const percent = new Intl.NumberFormat(l, { style: 'percent', ...o });
      for (const n of parts) { const text = percent.format(n); assert.strictEqual(text, percent.formatToParts(n).map((p) => p.value).join('')); add(text); }
    }
  }));
}
// the language of the call before must not stay
for (const l of [undefined, 'en', 'tr', 'tr', undefined, 'lt', ['tr'], 'de-DE', [], 'az']) console.log(l, 'Iİıi ß'.toLocaleLowerCase(l), 'Iİıi ß'.toLocaleUpperCase(l));
const fails = (f) => { try { return f(); } catch (e) { return `${e.name}: ${e.message}`; } };
for (const l of ['x_', '', 'en']) for (let i = 0; i < 2; i++) console.log(fails(() => 'I'.toLocaleLowerCase(l)));
const time = new Intl.RelativeTimeFormat('en');
for (const a of [[1, 'daysss'], [1, 's'], [1, ''], [NaN, 'day'], [Infinity, 'day'], ['3', 'day'], [1]]) console.log(fails(() => time.format(...a)));
