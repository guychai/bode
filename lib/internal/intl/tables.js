'use strict';
// The tables about tags that locale.js looks things up in, made from their texts once for all contexts: programs get to see none of them.

/** Looks things up in a text such as "from:to from:to", which is less work than to take it apart if few are asked for. */
class Table {
  constructor(text) { this.text = ` ${text} `; }
  get(key) {
    const at = this.text.indexOf(` ${key}:`), from = at + key.length + 2;
    return at === -1 ? undefined : this.text.slice(from, this.text.indexOf(' ', from));
  }
  has(key) { return this.text.includes(` ${key}:`); }
}
const table = (text) => new Table(text);
/** What tools/gen_intl.mjs found out about tags. */
const about = require('internal/intl/tags'), { locales } = require('internal/intl/shared');
const languageAliases = table(about.languages), regionAliases = table(about.regions), signLanguages = table(about.signs), subdivisions = table(about.subdivisions);
// The parts of regions that fell apart.
const partsOfRegions = new Map(about.several.split(' ').map((p) => [p.split(':')[0], p.split(':')[1].split('+')]));
// Languages that were a variant of another, and variants that mean nothing any more.
const variantLanguages = table('art-lojban:jbo cel-gaulish:xtg zh-guoyu:zh zh-hakka:hak zh-xiang:hsn aa-saaho:ssy no-bokmal:nb no-nynorsk:nn hy-arevela:hy hy-arevmda:hyw');
const oldVariants = new Set(['lojban', 'saaho', 'bokmal', 'nynorsk', 'arevela', 'arevmda']);
const typeAliases = {
  __proto__: null, ca: table('islamicc:islamic-civil ethiopic-amete-alem:ethioaa gregorian:gregory'), ks: table('primary:level1 tertiary:level3'), ms: table('imperial:uksystem'),
  m0: table('names:prprname'), tz: table('cnckg:cnsha eire:iedub est:papty gmt0:gmt uct:utc zulu:utc usnavajo:usden aqams:nzakl cnhrb:cnsha cuba:cuhav egypt:egcai'), rg: subdivisions, sd: subdivisions,
};
const boolish = new Set(['kb', 'kc', 'kh', 'kk', 'kn']);

const available = new Set();
for (const line of locales.split('|')) { const [language, ...more] = line.split(' '); available.add(language); for (const m of more) available.add(`${language}-${m}`); }
/** What each class does not know of that: tags, or languages with all their tags. */
const missing = new Map(Object.entries(about.missing).map(([kind, list]) => [kind, new Set(list.split(' '))]));
const ownHours = table(about.hoursOwn), rightToLeft = new Set(about.rightToLeft.split(' '));

module.exports = { Table, about, languageAliases, regionAliases, signLanguages, partsOfRegions, variantLanguages, oldVariants, typeAliases, boolish, available, missing, ownHours, rightToLeft };
