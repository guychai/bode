// Tags of locales in their present form, and what is known of regions and languages.
const assert = require('assert');
const canon = (t) => Intl.getCanonicalLocales(t)[0], L = (t) => new Intl.Locale(t);
for (const [from, to] of Object.entries({
  'art-lojban-fonipa': 'jbo-fonipa', 'aar-saaho': 'ssy', 'sgn-840': 'ase', 'ja-latn-hepburn-heploc': 'ja-Latn-alalc97', 'en-aaland': 'en-AX', mol: 'ro', cnr: 'sr-ME',
  'az-su': 'az-AZ', 'en-su': 'en-RU', 'sk-200': 'sk-SK', 'und-u-rg-no23': 'und-u-rg-no50', 'und-u-sd-frgp': 'und-u-sd-gpzzzz', 'und-u-rg-cn11': 'und-u-rg-cnbj',
})) assert.strictEqual(canon(from), to, from);
assert.strictEqual(canon('tw'), 'tw');
assert.strictEqual(`${L('tw')}`, 'ak');
for (const [from, to] of Object.entries({ 'und-Latn-AQ': 'en-Latn-AQ', 'und-Latn': 'en-Latn-US', 'und-Cyrl': 'ru-Cyrl-RU', und: 'en-Latn-US', 'zh-TW': 'zh-Hant-TW' })) assert.strictEqual(`${L(from).maximize()}`, to, from);
for (const [tag, cycle] of Object.entries({ und: 'h12', 'am-001': 'h23', 'fr-CA': 'h23', 'en-CA': 'h12', 'fr-u-rg-uszzzz': 'h12', de: 'h23' })) assert.deepStrictEqual(L(tag).getHourCycles(), [cycle], tag);
assert.deepStrictEqual(L('ar-AF').getWeekInfo(), { firstDay: 6, weekend: [4, 5] });
assert.deepStrictEqual(L('es').getCollations(), ['emoji', 'eor', 'trad']);
assert.deepStrictEqual(L('ar-EG').getNumberingSystems(), ['arab']);
assert.strictEqual(L('ave').getTextInfo().direction, 'rtl');
assert.strictEqual(new Intl.Collator('th').resolvedOptions().ignorePunctuation, true);
assert.strictEqual(new Intl.Collator('af-ZA').resolvedOptions().locale, 'af');
assert.strictEqual(new Intl.PluralRules('iu').select(2), 'two');
assert.deepStrictEqual(['cuz', 'chico', 'dado', 'lz', 'llama'].sort(new Intl.Collator('es-u-co-trad').compare), ['cuz', 'chico', 'dado', 'lz', 'llama']);
assert.strictEqual(new Intl.DisplayNames('de', { type: 'language' }).of('akk'), 'Akkadisch');
assert.strictEqual(new Intl.DisplayNames('en', { type: 'script' }).of('Bass'), 'Bassa Vah');
assert.strictEqual(new Intl.DisplayNames('fr', { type: 'region' }).of('002'), 'Afrique');
assert.strictEqual(new Intl.DisplayNames('en', { type: 'currency' }).of('DEM'), 'German Mark');
// methods that a program replaced do not matter
Array.prototype.push = () => { throw new Error('no'); };
Object.defineProperty(Array.prototype, 0, { set() { throw new Error('no'); }, configurable: true });
assert.deepStrictEqual(Intl.getCanonicalLocales('sl-rozaj-1994').length, 1);
delete Array.prototype[0];
