#!/usr/bin/env node
// Writes lib/internal/intl/numbers/*.js: how the languages write numbers, from the data of ICU in the Node.js that runs this script (see NOTICE for its
// license). A file has what ICU's bundles of one language say themselves, by their names (which bundle continues which is in parents.js, by gen_dates.mjs):
// { least, wide, own, usual, money, narrow, percent, and for each kind of digits { symbols, patterns, short, long, range } }.
// It also writes rules.js, the rules for plurals.
// Usage: node tools/gen_numbers.mjs
import { deflateRawSync } from "node:zlib";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { icuData, bundle } from "./icu_data.mjs";

const intl = new URL("../lib/internal/intl/", import.meta.url).pathname, out = `${intl}numbers/`;
const { exe, table } = icuData(), read = (name, folder = "") => (table.has(`${folder}${name}.res`) ? bundle(exe, table.get(`${folder}${name}.res`), table.get(`${folder}pool.res`)) : {});
const bundles = [...table.keys()].filter((n) => /^(?:root|[a-z]{2,3}(?:_\w+)?)\.res$/.test(n)).map((n) => n.slice(0, -4));
const SYMBOLS = ["decimal", "group", "minusSign", "plusSign", "percentSign", "nan", "infinity", "exponential", "approximatelySign", "currencyDecimal", "currencyGroup"], PATTERNS = ["decimalFormat", "percentFormat", "currencyFormat", "accountingFormat"];

const isEmpty = (v) => v === undefined || (typeof v === "object" && Object.keys(v).length === 0);
/** Aliases are kept as "@digits/table/…". */
function plain(v) {
  if (typeof v === "string") return v;
  if (typeof v.alias === "string") { if (!v.alias.startsWith("/LOCALE/NumberElements/")) throw new Error(v.alias); return `@${v.alias.slice(23)}`; }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
}
const only = (o, names) => (o === undefined ? undefined : typeof o.alias === "string" ? plain(o) : Object.fromEntries(names.filter((k) => o[k] !== undefined).map((k) => [k, plain(o[k])])));
// Currencies that somewhere have a pattern and signs of their own.
const supplemental = read("supplementalData", "curr/"), special = new Set(bundles.flatMap((name) => Object.entries(read(name, "curr/").Currencies ?? {}).filter(([, v]) => v.length > 2).map(([code]) => code)));

const parents = { exports: {} };
new Function("module", readFileSync(`${intl}parents.js`, "utf8"))(parents);
const parentOf = new Map(Object.entries(parents.exports).flatMap(([parent, names]) => names.split(" ").map((name) => [name, parent])));
/** The bundles that a bundle continues. */
function behind(name) {
  if (name === "root") return [];
  const parent = parentOf.get(name) ?? (name.includes("_") ? name.slice(0, name.lastIndexOf("_")) : "root");
  return parent[0] === "=" ? behind(parent.slice(1)) : [parent, ...behind(parent)];
}
function numbers(name) {
  const b = read(name), money = read(name, "curr/"), units = read(name, "unit/"), all = {};
  if (b["%%ALIAS"]) return all;
  for (const [digits, v] of Object.entries(b.NumberElements ?? {})) {
    if (digits === "minimumGroupingDigits") all.least = Number(v);
    if (typeof v === "string") continue;
    const range = v.miscPatterns && only(v.miscPatterns, ["range"]);
    const kept = { symbols: only(v.symbols, SYMBOLS), patterns: only(v.patterns, PATTERNS), short: only(v.patternsShort, ["decimalFormat", "currencyFormat"]), long: only(v.patternsLong, ["decimalFormat"]), range: typeof range === "string" ? range : range?.range };
    // (what is not there for some digits is that of the Latin ones, without being told)
    for (const k of Object.keys(kept)) {
      if (kept[k]?.[0] === "@" && kept[k].startsWith("@latn/")) kept[k] = undefined;
      else if (typeof kept[k] === "object" && digits !== "latn") for (const [table, v] of Object.entries(kept[k])) if (v === `@latn/${{ patterns: "patterns", short: "patternsShort", long: "patternsLong" }[k]}/${table}`) delete kept[k][table];
      if (isEmpty(kept[k])) delete kept[k];
    }
    if (!isEmpty(kept)) all[digits] = kept;
  }
  if (money.CurrencyUnitPatterns !== undefined) all.wide = money.CurrencyUnitPatterns;
  // [pattern, decimal, group], or 0 where a bundle has the currency without them
  const own = Object.fromEntries([...special].filter((code) => money.Currencies?.[code] !== undefined).map((code) => [code, money.Currencies[code][2] ?? 0]));
  if (!isEmpty(own)) all.own = own;
  // the currency of the region, if it has such a pattern: ICU takes it for all that have none
  const region = /_([A-Z]{2})$/.exec(name)?.[1], usual = supplemental.CurrencyMap[region]?.find((c) => c.to === undefined)?.id;
  if (special.has(usual) && [name, ...behind(name)].map((other) => read(other, "curr/").Currencies?.[usual]).find((v) => v !== undefined)?.[2] !== undefined) all.usual = usual;
  // symbols of currencies; the code itself is only there to say so where a bundle behind has another one
  for (const [kind, table, at] of [["money", "Currencies", (v) => v[0]], ["narrow", "Currencies%narrow", (v) => v]]) {
    const symbols = Object.fromEntries(Object.entries(money[table] ?? {}).filter(([code, v]) => /^[A-Z]{3}$/.test(code) && (at(v) !== code || kind === "narrow" || behind(name).some((other) => { const v = read(other, "curr/").Currencies?.[code]; return v !== undefined && v[0] !== code; }))).map(([code, v]) => [code, at(v)]));
    if (!isEmpty(symbols)) all[kind] = symbols;
  }
  // the sign for percent as a unit; patterns only have it for numbers that are not short
  const percent = Object.fromEntries([["short", units.unitsShort], ["narrow", units.unitsNarrow]].map(([width, table]) => [width, table?.concentr?.percent]).filter(([, forms]) => forms !== undefined && typeof forms.alias !== "string").map(([width, forms]) => [width, Object.fromEntries(Object.entries(forms).filter(([, v]) => typeof v === "string" && v.includes("{0}")))]).filter(([, forms]) => !isEmpty(forms)));
  if (!isEmpty(percent)) all.percent = percent;
  return all;
}

const pack = (value) => { const bytes = Buffer.from(JSON.stringify(value)); return `${bytes.length}:${deflateRawSync(bytes, { level: 9 }).toString("base64")}`; };
const escaped = (value) => JSON.stringify(value).replace(/[\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const shared = { exports: {} };
new Function("module", readFileSync(`${intl}shared.js`, "utf8"))(shared);
const languages = new Map(["root", ...shared.exports.locales.split("|").map((line) => line.split(" ")[0])].map((l) => [l, {}]));
for (const name of bundles) {
  const all = numbers(name), language = name.split("_")[0];
  if (isEmpty(all)) continue;
  if (!languages.has(language)) languages.set(language, {}); // what stands behind others ("no")
  languages.get(language)[name] = all;
}
// A language in a script and a region whose symbols of currencies ICU takes from the region's usual script, as it has none for this one (Serbian in Cyrillic letters
// in Montenegro): what a program sees in Node.js decides.
for (const key of table.keys()) {
  const [, language, script, region] = /^([a-z]{2,3})_([A-Z][a-z]{3})_(\w+)\.res$/.exec(key) ?? [], other = read(`${language}_${region}`, "curr/")["%%ALIAS"], name = key.slice(0, -4);
  if (language === undefined || table.has(`curr/${key}`) || other === undefined || other.split("_")[1] === script) continue;
  const all = languages.get(language), first = (chain, kind) => Object.assign({}, ...[...chain].reverse().map((bundle) => all[bundle]?.[kind]));
  for (const [kind, currencyDisplay] of [["money", "symbol"], ["narrow", "narrowSymbol"]]) {
    const own = first([name, ...behind(name)], kind), theirs = first([other, ...behind(other)], kind);
    const unlike = Object.entries(theirs).filter(([code, symbol]) => own[code] !== symbol), shown = (currency) => new Intl.NumberFormat(name.replaceAll("_", "-"), { style: "currency", currency, currencyDisplay }).formatToParts(1).find((p) => p.type === "currency").value;
    if (unlike.length === 0 || !unlike.every(([code, symbol]) => shown(code) === symbol)) continue;
    console.log(`${name} has the symbols of ${other}: ${unlike.join(" ")}`);
    all[name] = { ...all[name], [kind]: { ...all[name]?.[kind], ...Object.fromEntries(unlike) } };
  }
}
// (a bundle that says nothing but that a currency has nothing of its own is needed only if one behind it says otherwise)
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const [language, all] of languages) writeFileSync(`${out}${language}.js`, `'use strict';\n// Written by tools/gen_numbers.mjs from ICU ${process.versions.icu}. Do not edit.\nmodule.exports = ${language === "root" || language === "en" ? escaped(all) : isEmpty(all) ? "{}" : `'${pack(all)}'`};\n`);

// ---- the rules for plurals: for each set of them the languages that have it, and what is asked for each category, in the order in which ICU asks

function pluralRules() {
  const { locales, locales_ordinals: ordinals, rules } = read("plurals"), ranges = read("pluralRanges");
  const sets = (table) => {
    const by = new Map();
    for (const [locale, set] of Object.entries(table)) {
      const text = JSON.stringify(Object.entries(rules[set] ?? {}).map(([category, rule]) => [category, rule.split("@")[0].trim()]).filter(([, rule]) => rule !== ""));
      by.set(text, [...(by.get(text) ?? []), locale]);
    }
    return Object.fromEntries([...by].map(([text, names]) => [names.join(" "), Object.fromEntries(JSON.parse(text))]));
  };
  const between = new Map();
  for (const [locale, set] of Object.entries(ranges.locales)) between.set(set, [...(between.get(set) ?? []), locale]);
  return { cardinal: sets(locales), ordinal: sets(ordinals), ranges: Object.fromEntries([...between].map(([set, names]) => [names.join(" "), Object.fromEntries(ranges.rules[set].map(([start, end, result]) => [`${start} ${end}`, result]))])) };
}
writeFileSync(`${intl}rules.js`, `'use strict';\n// Written by tools/gen_numbers.mjs from ICU ${process.versions.icu}. Do not edit.\nmodule.exports = ${escaped(pluralRules())};\n`);
