'use strict';
// Sorting by the rules of languages, upper case in Greek, and the names of time zones in dates long ago or far ahead: all as Node has them.
const sorted = (locale, options, text) => console.log(`${locale} ${JSON.stringify(options)}: ${text.split(' ').sort(new Intl.Collator(locale, options).compare).join(' ')}`);
for (const locale of ['en', 'de', 'sv', 'da', 'cs', 'es', 'es-u-co-trad', 'fr-CA', 'vi', 'pl', 'hu', 'lt', 'tr', 'cy']) {
  sorted(locale, {}, 'cote côte coté côté Ödland öde Oder zebra ähnlich Apfel ąb łan lama Lima đen den dzsem dzur chata cena hrad inny Ina ıslak llama luz lys nyár nuda ngoc não ñandú ødem aalborg wal val zürich þing thing æble');
}
for (const options of [{ sensitivity: 'base' }, { sensitivity: 'accent' }, { sensitivity: 'case' }, { sensitivity: 'variant' }, { caseFirst: 'upper' }, { caseFirst: 'lower' }, { numeric: true }, { ignorePunctuation: true }]) {
  sorted('en', options, 'a10 a9 a010 A9 a-10 a.9 á9 Á9 a b B A résumé resume Resume RÉSUMÉ co-op coop CO-OP 1000000 999999 12345678901234567890 12345678901234567891');
}
sorted('ru', {}, 'привет Ёлка елка ель мир abc Ελλάδα 日本 1');
sorted('el', {}, 'άλφα Άλφα ᾳ αι βήτα abc привет');
sorted('ja', {}, '漢字 かな カナ がな ガナ カー かあ 日本 中国 abc Ελλάδα 한국 ｶﾅ');
sorted('zh', {}, '中国 阿 八 北京 上海 abc 重庆 长 一');
sorted('zh-Hant', {}, '中國 阿 八 北京 上海 abc 重慶 長 一');
sorted('zh-u-co-stroke', {}, '中国 阿 八 北京 上海 abc 重庆 长 一');
sorted('ko', {}, '한국 가 각 나라 漢字 abc 伽');
sorted('th', {}, 'เก กา แก ไก ขา เขา กก');
sorted('de-u-co-phonebk', {}, 'Muller Müller Mueller Mufti Ärger Adler Afrika');
sorted('de', { usage: 'search' }, 'Muller Müller Mueller Mufti Ärger Adler Afrika');
sorted('sv', { usage: 'search' }, 'ärlig arlig zebra östra ostra');
const compare = new Intl.Collator('en').compare;
for (const [a, b] of [['e\u0301', 'é'], ['a\u0323\u0302', 'ậ'], ['a\u0302\u0323', 'ậ'], ['\0', ''], ['\u0301', ''], ['\ud800', '\ud801'], ['l·', 'l'], ['ﬁ', 'fi'], ['각', '\u1100\u1161\u11a8'], ['\t', ' '], ['', ' '], ['a', 'A'], ['a b', 'a-b'], ['Z', 'a'], ['~', '$'], ['\ufdd0', 'z']]) console.log(JSON.stringify([a, b]), compare(a, b), compare(b, a), a.localeCompare(b));
console.log(new Intl.Collator('zh').resolvedOptions().collation, new Intl.Collator('zh-TW').resolvedOptions().collation, new Intl.Collator('de').resolvedOptions().collation);

// a word that is nothing but ή keeps its accent; ypsilon and iota get a dialytika where the accent before them goes
for (const text of ['ή', 'Ή', 'ή αυτό', 'μή', 'άυλος', 'Μαΐου', 'όι', 'ᾳ', 'ῷ', 'ΰ', 'α\u0301\u0308', 'ἤ', 'Å é 각 \u212b', 'σς', 'ά\u0327', 'καϊμάκι']) console.log(text, [...text.toLocaleUpperCase('el')].map((c) => c.codePointAt(0).toString(16)).join(' '), text.toLocaleUpperCase(['el-GR']) === text.toLocaleUpperCase('el'));

// the name is that of the same day in a year like it, whatever the offset beside it is
for (const zone of ['Europe/Berlin', 'America/New_York', 'Australia/Sydney', 'Europe/London', 'Europe/Dublin', 'America/Sao_Paulo', 'Asia/Kolkata', 'UTC']) {
  process.env.TZ = zone;
  for (const time of [-1e13, -2e12, -1.3e12, -9e11, -1e9, -1, 0, 1e9, 2147483647000, 2147483647001, 3e12, 3.015e12, 8.64e15, -8.64e15, Date.UTC(1900, 6, 1), Date.UTC(2100, 1, 28)]) console.log(zone, new Date(time).toString());
}
// the first letters decide, although the marks behind them make them the same: Swedish has ę beside ä
console.log(new Intl.Collator('sv').compare('\u0118\u0328\u030c', '\u011a\u0328\u0328'), new Intl.Collator('sv').compare('Ę', 'Z'));
// Serbian in Latin letters has letters of two characters, in Cyrillic ones it has none
for (const locale of ['sr', 'sr-Latn', 'sr-Latn-ME', 'hr']) console.log(locale, ['lz', 'lj', 'll', 'nz', 'Nj', 'nn', 'ma', 'oa'].sort(new Intl.Collator(locale).compare).join(' '), 'lj'.localeCompare('ll', locale));
