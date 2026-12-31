#!/usr/bin/env node
// Writes lib/internal/intl/locales/*.js: names and patterns of the locales bode's Intl knows, read
// from the CLDR data in the Node.js that runs this script (see NOTICE for its license). Those of
// dates are written by gen_dates.mjs.
// Usage: node tools/gen_intl.mjs [language... | shared | likely | tags]
import { deflateRawSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const out = new URL("../lib/internal/intl/locales/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const categories = (L, type) => new Intl.PluralRules(L, { type }).resolvedOptions().pluralCategories;
/** A number for each plural category of the locale. */
function samples(L) {
  const rules = new Intl.PluralRules(L), found = {};
  for (const n of [1, 2, 3, 5, 0, 4, 6, 7, 8, 11, 12, 20, 21, 22, 100, 1000000, 0.5, 1.5]) found[rules.select(n)] ??= n;
  return found;
}
const numberParts = new Set(["integer", "group", "decimal", "fraction", "minusSign", "plusSign"]);
/** What surrounds the number: "{0} km", or with `cut` its parts with the given types marked. */
function around(parts) {
  let text = "", seen = false;
  for (const { type, value } of parts) if (numberParts.has(type)) { if (!seen) text += "{0}"; seen = true; } else text += value;
  return text;
}
function perCategory(found, make) {
  const all = Object.fromEntries(Object.entries(found).map(([c, n]) => [c, make(n)])), other = all.other ?? Object.values(all).at(-1);
  const rest = Object.entries(all).filter(([c, v]) => c !== "other" && v !== other);
  return rest.length === 0 ? other : { ...Object.fromEntries(rest), other };
}
const UNITS = ["acre", "bit", "byte", "celsius", "centimeter", "day", "degree", "fahrenheit", "fluid-ounce", "foot", "gallon", "gigabit", "gigabyte", "gram", "hectare", "hour", "inch", "kilobit", "kilobyte", "kilogram", "kilometer", "liter", "megabit",
  "megabyte", "meter", "microsecond", "mile", "mile-scandinavian", "milliliter", "millimeter", "millisecond", "minute", "month", "nanosecond", "ounce", "percent", "petabyte", "pound", "second", "stone", "terabit", "terabyte", "week", "yard", "year"];
const COMPOUND = ["kilometer-per-hour", "mile-per-hour", "meter-per-second", "liter-per-kilometer", "mile-per-gallon"];

function numbers(L, found) {
  const nf = (o) => new Intl.NumberFormat(L, { numberingSystem: "latn", ...o });
  const units = {};
  for (const unitDisplay of ["long", "short", "narrow"]) units[unitDisplay] = Object.fromEntries([...UNITS, ...COMPOUND].map((unit) => [unit, perCategory(found, (n) => around(nf({ style: "unit", unit, unitDisplay }).formatToParts(n)))]));
  const per = {};
  // "" is the pattern of units without one of their own: {0} is the upper unit with its number, {1} the lower one.
  for (const unitDisplay of ["long", "short", "narrow"]) {
    const plain = (unit) => nf({ style: "unit", unit, unitDisplay }), own = (unit) => plain(unit).format(5), low = (unit) => plain(unit).format(1).replace(/[1\u0661\u0967]/, "").trim();
    const made = (unit) => plain(`acre-per-${unit}`).format(5).replace(own("acre"), "{0}");
    per[unitDisplay] = { "": made("byte").replace(low("byte"), "{1}") };
    for (const unit of UNITS) if (unit !== "acre" && made(unit) !== per[unitDisplay][""].replace("{1}", low(unit))) per[unitDisplay][unit] = made(unit);
  }
  return { units, per };
}

const CURRENCIES = Intl.supportedValuesOf("currency");
/** The codes that have a name in English, of those that `codes` lists. */
const named = (type, codes) => { const d = new Intl.DisplayNames("en", { type, fallback: "none" }); return codes.filter((c) => { try { return d.of(c) !== undefined; } catch { return false; } }); };
const LETTERS = [..."abcdefghijklmnopqrstuvwxyz"], PAIRS = LETTERS.flatMap((a) => LETTERS.map((b) => a + b)), TRIPLES = PAIRS.flatMap((x) => LETTERS.map((c) => x + c));
const SCRIPTS = named("script", TRIPLES.flatMap((x) => LETTERS.map((c) => x[0].toUpperCase() + x.slice(1) + c)));
const REGIONS = named("region", [...PAIRS.map((x) => x.toUpperCase()), ...Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, "0"))]);
/** Languages, and those of a region or in a script whose name is not made of the names of the two in every language. */
const LANGUAGES = [...named("language", [...PAIRS, ...TRIPLES]), ..."en-US en-GB en-AU en-CA es-ES es-MX es-419 fr-CA fr-CH de-AT de-CH pt-BR pt-PT zh-Hans zh-Hant nl-BE fa-AF ro-MD sw-CD ar-001 nds-NL hi-Latn sr-ME az-Arab".split(" ")];
const OLD_CURRENCIES = named("currency", TRIPLES.map((x) => x.toUpperCase())).filter((c) => !CURRENCIES.includes(c)), ALL_CURRENCIES = [...CURRENCIES, ...OLD_CURRENCIES];

function display(L, found) {
  const list = (type, codes, more = {}) => { const d = new Intl.DisplayNames(L, { type, fallback: "none", ...more }); return codes.map((c) => { const v = d.of(c); return v === undefined ? "" : `${c}:${v}`; }).filter(Boolean).join("|"); };
  const shorter = (type, codes) => { const d = new Intl.DisplayNames(L, { type }), s = new Intl.DisplayNames(L, { type, style: "short" }); return list(type, codes.filter((c) => d.of(c) !== s.of(c)), { style: "short" }); };
  // (only those that differ from the name)
  const plural = {}, plain = new Intl.DisplayNames(L, { type: "currency" });
  const shown = (currency, n) => new Intl.NumberFormat(L, { style: "currency", currency, currencyDisplay: "name", numberingSystem: "latn", minimumFractionDigits: 0, maximumFractionDigits: 2 }).formatToParts(n).findLast((p) => p.type === "currency").value; // (a symbol may stand before the number, too)
  // (without what else the language puts between the number and any name: "de " in Romanian)
  const without = Object.fromEntries(Object.values(found).map((n) => [n, shown("QQQ", n).split("QQQ")])), bare = (text, [before, after]) => text.slice(before.length, text.length - after.length);
  for (const currency of ALL_CURRENCIES) { const p = perCategory(found, (n) => bare(shown(currency, n), without[n])); if (p !== plain.of(currency)) plural[currency] = p; }
  const fields = {}, name = (type, code) => new Intl.DisplayNames(L, { type }).of(code), whole = name("language", "tr-Cyrl-FJ"), pieces = [["language", "tr"], ["script", "Cyrl"], ["region", "FJ"]].map(([t, c]) => name(t, c));
  // what stands between and after the names of language, script and region
  const compose = [whole.slice(pieces[0].length, whole.indexOf(pieces[1])), whole.slice(whole.indexOf(pieces[1]) + pieces[1].length, whole.indexOf(pieces[2])), whole.slice(whole.indexOf(pieces[2]) + pieces[2].length)];
  for (const style of ["long", "short", "narrow"]) fields[style] = Object.fromEntries(["era", "year", "quarter", "month", "weekOfYear", "weekday", "day", "dayPeriod", "hour", "minute", "second", "timeZoneName"].map((c) => [c, new Intl.DisplayNames(L, { type: "dateTimeField", style }).of(c)]));
  return { regions: list("region", REGIONS), shortRegions: shorter("region", REGIONS), shortLanguages: shorter("language", LANGUAGES), languages: list("language", LANGUAGES), standardLanguages: list("language", LANGUAGES.filter((l) => l.includes("-")), { languageDisplay: "standard" }), scripts: list("script", SCRIPTS), currencies: list("currency", ALL_CURRENCIES), plural, fields, compose, calendars: list("calendar", Intl.supportedValuesOf("calendar")) };
}

function lists(L) {
  const all = {};
  for (const type of ["conjunction", "disjunction", "unit"]) for (const style of ["long", "short", "narrow"]) {
    const f = new Intl.ListFormat(L, { type, style }), lit = (items) => f.formatToParts(items).filter((p) => p.type === "literal").map((p) => p.value);
    const [pair] = lit(["A", "B"]), four = lit(["A", "B", "C", "D"]);
    all[`${type} ${style}`] = [pair ?? "", four[0] ?? "", four[1] ?? "", four[2] ?? ""];
  }
  return all;
}
const RELATIVE = ["second", "minute", "hour", "day", "week", "month", "quarter", "year"];
function relative(L, found) {
  const all = {};
  for (const style of ["long", "short", "narrow"]) {
    all[style] = {};
    const always = new Intl.RelativeTimeFormat(L, { style, numberingSystem: "latn" }), auto = new Intl.RelativeTimeFormat(L, { style, numeric: "auto", numberingSystem: "latn" });
    for (const unit of RELATIVE) {
      const words = {};
      for (const n of [-2, -1, 0, 1, 2]) { const p = auto.formatToParts(n, unit); if (p.length === 1 && p[0].type === "literal") words[n] = p[0].value; }
      all[style][unit] = [perCategory(found, (n) => around(always.formatToParts(-n, unit))), perCategory(found, (n) => around(always.formatToParts(n, unit))), words];
    }
  }
  return all;
}

const zoneName = (L, timeZone, timeZoneName, t) => new Intl.DateTimeFormat(L, { timeZone, timeZoneName, hour: "numeric" }).formatToParts(t).find((p) => p.type === "timeZoneName").value;
/** How offsets are written; names of zones are in zones/, by gen_zone_names.mjs. */
function zones(L) {
  const gmt = [zoneName(L, "UTC", "shortOffset", 0).replace(/\p{Nd}/u, "0"), ...["Etc/GMT+5", "Etc/GMT-5"].map((z) => zoneName(L, z, "shortOffset", 0).replace(/\p{Nd}/u, "{0}")), /\p{Nd}{2}(\P{Nd}*)\p{Nd}{2}/u.exec(zoneName(L, "Asia/Kolkata", "longOffset", 0))[1]];
  const exact = zoneName(L, "Etc/GMT+5", "longOffset", 0).replace(/\p{Nd}{2}\P{Nd}*\p{Nd}{2}/u, "{0}");
  if (exact !== gmt[1]) gmt.push(exact); // (Hebrew: a mark more if there are minutes)
  return { gmt };
}

function dataOf(L) {
  const found = samples(L), numbering = new Intl.NumberFormat(L).resolvedOptions().numberingSystem;
  return { language: L === "pt-PT" ? L : L.split("-")[0], numberingSystem: numbering, colon: new Intl.DurationFormat(L, { style: "digital", numberingSystem: "latn" }).formatToParts({ hours: 1 }).find((p) => p.type === "literal").value, numbers: numbers(L, found), display: display(L, found), lists: lists(L), relative: relative(L, found), zones: zones(L) };
}
/** Lists such as "de:German|fr:French". */
const isList = (text) => typeof text === "string" && text.split("|").every((p) => /^[\w-]+:/.test(p));
/** What of `b` differs from `a`; undefined if nothing does. What is gone is null. Of a list as above it is \x02 and the entries that differ, empty ones for what is gone; other lists are taken as a whole. */
function difference(a, b) {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined;
  if (isList(a) && isList(b)) {
    const [x, y] = [a, b].map((l) => new Map(l.split("|").map((p) => [p.slice(0, p.indexOf(":")), p]))), out = [...y].filter(([k, p]) => x.get(k) !== p).map(([, p]) => p);
    for (const k of x.keys()) if (!y.has(k)) out.push(`${k}:`);
    return `\x02${out.join("|")}`;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) || Array.isArray(b)) return b;
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = k in b ? difference(a[k], b[k]) : null; if (d !== undefined) out[k] = d; }
  return out;
}
const pack = (value) => { const bytes = Buffer.from(JSON.stringify(value)); return `${bytes.length}:${deflateRawSync(bytes, { level: 9 }).toString("base64")}`; };
/** Whether formats of two locales look the same. */
const print = (L) => {
  const names = (type) => new Intl.DisplayNames(L, { type }), regions = names("region"), currencies = names("currency"), languages = names("language");
  const units = (unitDisplay) => [...UNITS, ...COMPOUND, "acre-per-byte"].map((unit) => { const f = new Intl.NumberFormat(L, { style: "unit", unit, unitDisplay, numberingSystem: "latn" }); return [f.format(1), f.format(5)]; });
  return JSON.stringify([REGIONS.map((r) => regions.of(r)), ALL_CURRENCIES.map((c) => currencies.of(c)), LANGUAGES.map((l) => languages.of(l)), units("long"), units("short"), units("narrow"),
    new Intl.NumberFormat(L).resolvedOptions().numberingSystem, ["long", "short", "narrow"].map((style) => { const f = new Intl.RelativeTimeFormat(L, { style, numeric: "auto", numberingSystem: "latn" }); return RELATIVE.map((unit) => [-3, -2, -1, 0, 1, 2, 3].map((n) => f.format(n, unit))); }), zones(L)]);
};

/** The locales there is data for, by language. */
function locales() {
  const has = (t) => ["NumberFormat", "Segmenter"].some((name) => resolves(name, t)), letters = [..."abcdefghijklmnopqrstuvwxyz"], out = {};
  const regions = REGIONS;
  for (const a of letters) for (const b of letters) for (const c of ["", ...letters]) {
    const l = a + b + c;
    if (!has(l)) continue;
    out[l] = regions.map((r) => `${l}-${r}`).filter(has);
    for (const s of SCRIPTS) if (has(`${l}-${s}`)) out[l].push(`${l}-${s}`, ...regions.map((r) => `${l}-${s}-${r}`).filter(has));
  }
  return out;
}

/**
 * Likely scripts and regions: "Latn-DE:de nds;Cyrl-RU:ru …" for languages, then full tags for what an unknown language
 * with some script or region is, and for languages with another script or region than theirs if that changes the rest.
 */
function likely() {
  const letters = [..."abcdefghijklmnopqrstuvwxyz"], max = (t) => new Intl.Locale(t).maximize().toString(), same = (t) => new Intl.Locale(t).toString() === t;
  const languages = letters.flatMap((a) => letters.flatMap((b) => ["", ...letters].map((c) => a + b + c))).filter((l) => l !== "und" && same(l) && max(l) !== l);
  const regions = letters.flatMap((a) => letters.map((b) => (a + b).toUpperCase())).concat(["001", "003", "005", "013", "150", "419"]).filter((r) => same(`und-${r}`) && r !== "ZZ");
  const scripts = letters.flatMap((a) => letters.flatMap((b) => letters.flatMap((c) => letters.map((d) => a.toUpperCase() + b + c + d)))).filter((s) => s !== "Zzzz" && same(`und-${s}`) && (s === "Latn" || max(`und-${s}`) !== `en-${s}-US`));
  const groups = {}, more = {};
  for (const l of languages) (groups[max(l).slice(l.length + 1)] ??= []).push(l);
  for (const r of regions) { const m = max(`und-${r}`); if (m !== `en-Latn-${r}`) more[`und-${r}`] = m; }
  for (const s of scripts) {
    const own = more[`und-${s}`] = max(`und-${s}`), language = own.slice(0, own.indexOf("-"));
    for (const r of regions) { const m = max(`und-${s}-${r}`); if (m !== `${language}-${s}-${r}`) more[`und-${s}-${r}`] = m; }
  }
  for (const l of languages) {
    const [script, region] = max(l).slice(l.length + 1).split("-");
    for (const s of scripts) if (s !== script) { const m = max(`${l}-${s}`); if (m !== `${l}-${s}-${region}`) more[`${l}-${s}`] = m; }
    for (const r of regions) if (r !== region) { const m = max(`${l}-${r}`); if (m !== `${l}-${script}-${r}`) more[`${l}-${r}`] = m; }
  }
  return pack([`;${Object.entries(groups).map(([k, v]) => `${k} ${v.join(" ")} ;`).join("")}`, Object.entries(more).map(([k, v]) => `${k}:${v}`).join(" ")].map((text) => text.toLowerCase()));
}

/**
 * What is known of tags, regions and scripts, and which class of Intl knows which locales. Lists of "from:to" are joined by spaces.
 */
function tags(all) {
  const letters = [..."abcdefghijklmnopqrstuvwxyz"], two = letters.flatMap((a) => letters.map((b) => a + b)), three = two.flatMap((x) => letters.map((c) => x + c)), codes = [...two, ...three];
  // (canonical forms by Intl.Locale: getCanonicalLocales() leaves two letters alone, even "tw", which is "ak")
  const canon = (t) => new Intl.Locale(t).toString(), max = (t) => new Intl.Locale(t).maximize(), text = (o) => Object.entries(o).map(([a, b]) => `${a}:${b}`).join(" ").toLowerCase();
  const languages = Object.fromEntries(codes.map((l) => [l, canon(l)]).filter(([l, c]) => l !== c));
  const upper = two.map((x) => x.toUpperCase()), all999 = Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, "0")), regions = {}, several = {}, signs = {};
  const known = codes.filter((l) => !(l in languages) && max(l).toString() !== l), scripts = SCRIPTS;
  for (const r of [...upper, ...all999]) {
    const c = canon(`und-${r}`).slice(4), sign = canon(`sgn-${r}`);
    if (!sign.startsWith("sgn")) signs[r] = sign;
    if (c === r) continue;
    regions[r] = c;
    // some fell apart: the likely region of the language decides, if it is one of the parts
    const parts = new Set([c, ...known.map((l) => canon(`${l}-${r}`).slice(l.length + 1)), ...scripts.map((x) => canon(`und-${x}-${r}`).slice(9))]);
    if (parts.size > 1) several[r] = [...parts].join("+");
  }
  // names of subdivisions have up to three letters or digits after the region
  const units = [...letters, ..."0123456789"], ends = units.flatMap((a) => ["", ...units].flatMap((b) => (b === "" ? [a] : ["", ...units].map((c) => a + b + c)))), subdivisions = {};
  for (const r of REGIONS.filter((r) => /^[A-Z]{2}$/.test(r)).map((r) => r.toLowerCase())) for (const e of ends) { const t = `en-u-rg-${r}${e}`, c = Intl.getCanonicalLocales(t)[0]; if (c !== t && r + e !== "yes") subdivisions[r + e] = c.slice(8); }

  // regions: hours, first day of the week and weekend, with the languages that differ
  const tagsOf = Object.entries(all).flatMap(([l, more]) => [l, ...more]), grouped = (entries) => { const by = {}; for (const [k, v] of entries) (by[v] ??= []).push(k); return by; };
  const current = [...upper, ...all999].filter((r) => !(r in regions) && r !== "ZZ");
  const hourOf = (t) => new Intl.Locale(t).getHourCycles().join("+"), weekOf = (t) => { const w = new Intl.Locale(t).getWeekInfo(); return `${w.firstDay}/${w.weekend.join("+")}`; };
  // what most have is left out
  const usual = (by) => { const [most] = Object.entries(by).sort(([, a], [, b]) => b.length - a.length)[0]; delete by[most]; return { "": most, ...Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.join(" ")])) }; };
  const hours = usual(grouped(current.map((r) => [r, hourOf(`zxx-${r}`)]))), weeks = usual(grouped(current.map((r) => [r, weekOf(`und-${r}`)])));
  const hoursOwn = {};
  for (const t of new Set([...tagsOf.map((t) => { const { language, region } = max(t); return `${language}-${region}`; }), ...Object.keys(all).map((l) => `${l}-001`)])) { const own = hourOf(t); if (own !== hourOf(`zxx-${t.split("-")[1]}`)) hoursOwn[t] = own; }
  const rightToLeft = scripts.filter((x) => new Intl.Locale(`und-${x}`).getTextInfo().direction === "rtl").join(" ");
  const collationsOf = (t) => new Intl.Locale(t).getCollations().join("+"), root = collationsOf("en"), collations = {};
  for (const t of [...tagsOf, ...known]) { const own = collationsOf(t), up = t.includes("-") ? collations[t.replace(/-[^-]*$/, "")] ?? collations[t.split("-")[0]] ?? root : root; if (own !== up) collations[t] = own; }

  // each class: the languages and tags that it does not know
  const missing = {};
  for (const name of ["Collator", "NumberFormat", "DateTimeFormat", "PluralRules", "ListFormat", "RelativeTimeFormat", "Segmenter", "DisplayNames", "DurationFormat"]) {
    const has = new Set(Intl[name].supportedLocalesOf(tagsOf)), out = [];
    // (a tag is supported if what it begins with is, but only a tag of its own shows in resolvedOptions())
    const own = (t) => has.has(t) && resolves(name, t);
    for (const [l, more] of Object.entries(all)) { const gone = [l, ...more].filter((t) => !own(t)); if (gone.length === more.length + 1) out.push(`${l}*`); else out.push(...gone); }
    missing[name] = out.join(" ");
  }
  // languages of which nothing but the rules for plurals is known
  const only = codes.filter((l) => !(l in all) && resolves("PluralRules", l)).join(" ");
  const punctuation = tagsOf.filter((t) => new Intl.Collator(t).resolvedOptions().ignorePunctuation).join(" ");
  return { languages: text(languages), regions: text(regions), several: text(several), signs: text(signs), subdivisions: text(subdivisions), hours, hoursOwn: text(hoursOwn), weeks, rightToLeft: rightToLeft.toLowerCase(), collations, rootCollations: root, missing, plurals: only, punctuation,
    worldZones: new Intl.Locale("en-001").getTimeZones().join(" ") };
}
const resolves = (name, t) => new Intl[name](t, name === "DisplayNames" ? { type: "region" } : {}).resolvedOptions().locale === t;

const wanted = process.argv.slice(2), all = locales();
for (const [language, tags] of Object.entries(all)) {
  if (wanted.length > 0 && !wanted.includes(language)) continue;
  const base = dataOf(language), looks = new Map([[print(language), 0]]), variants = {}, hubs = [["", base]];
  // Variants are kept as what differs from the language, or from a variant that many others are like.
  const isHub = (tag) => /-(?:[A-Z][a-z]{3}|001|150|419|GB|MX)$/.test(tag);
  for (const tag of [...tags.filter(isHub), ...tags.filter((t) => !isHub(t))]) {
    const look = print(tag);
    if (looks.has(look)) { variants[tag] = looks.get(look); continue; }
    const data = dataOf(tag), ways = hubs.map(([hub, d]) => { const changes = difference(d, data); return changes === undefined ? (hub === "" ? 0 : `=${hub}`) : `${hub}^${pack(changes)}`; });
    variants[tag] = ways.reduce((a, b) => (`${a}`.length <= `${b}`.length ? a : b));
    looks.set(look, variants[tag] === 0 ? 0 : `=${tag}`);
    if (isHub(tag)) hubs.push([tag, data]);
  }
  const text = JSON.stringify([language === "en" ? base : pack(base), variants]).replace(/[\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  writeFileSync(`${out}${language}.js`, `'use strict';\n// Written by tools/gen_intl.mjs from CLDR ${process.versions.cldr}. Do not edit.\nmodule.exports = ${text};\n`);
}
const module = (name, value) => writeFileSync(`${out}../${name}.js`, `'use strict';\n// Written by tools/gen_intl.mjs from CLDR ${process.versions.cldr}. Do not edit.\nmodule.exports = ${JSON.stringify(value)};\n`);
if (wanted.length === 0 || wanted.includes("tags")) module("tags", tags(all)); // likewise
if (wanted.length === 0 || wanted.includes("likely")) module("likely", likely()); // takes some minutes
if (wanted.length === 0 || wanted.includes("shared")) {
  const digits = Object.fromEntries(Intl.supportedValuesOf("currency").map((currency) => [currency, new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits]).filter(([, d]) => d !== 2));
  module("shared", { locales: Object.entries(all).map(([l, tags]) => [l, ...tags.map((t) => t.slice(l.length + 1))].join(" ")).join("|"), currencies: CURRENCIES.join(" "), units: UNITS, currencyDigits: digits });
}
