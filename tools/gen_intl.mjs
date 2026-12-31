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
  const nf = (o) => new Intl.NumberFormat(L, { numberingSystem: "latn", ...o }), part = (f, n, type) => f.formatToParts(n).find((p) => p.type === type)?.value;
  const plain = nf({}), symbols = [part(plain, 1.5, "decimal"), part(nf({ useGrouping: "always" }), 1234567, "group") ?? ",", part(plain, -1, "minusSign"), part(nf({ signDisplay: "always" }), 1, "plusSign"), part(nf({ style: "percent" }), 1, "percentSign"), part(plain, NaN, "nan")];
  const sizes = plain.formatToParts(1234567890).filter((p) => p.type === "integer").map((p) => p.value.length);
  const grouping = [sizes.at(-1), sizes.at(-2), plain.formatToParts(1234).some((p) => p.type === "group") ? 1 : 2];
  const mark = (parts) => parts.map(({ type, value }) => (type === "integer" || type === "decimal" || type === "fraction" ? (type === "integer" ? "0" : "") : type === "currency" ? "¤" : type === "minusSign" ? "-" : type === "percentSign" ? "%" : value)).join("");
  const percent = [1, -1].map((n) => mark(nf({ style: "percent" }).formatToParts(n)));
  const money = {};
  for (const [key, o] of Object.entries({ standard: {}, code: { currencyDisplay: "code" }, accounting: { currencySign: "accounting" }, accountingCode: { currencySign: "accounting", currencyDisplay: "code" } })) money[key] = [1, -1].map((n) => mark(nf({ style: "currency", currency: "XTS", ...o }).formatToParts(n)).replace("XTS", "¤"));
  // a symbol that is not letters may stand closer
  money.standard = [1, -1].map((n) => mark(nf({ style: "currency", currency: "EUR" }).formatToParts(n)));
  money.accounting = [1, -1].map((n) => mark(nf({ style: "currency", currency: "EUR", currencySign: "accounting" }).formatToParts(n)));
  const compact = {};
  for (const compactDisplay of ["short", "long"]) {
    const f = nf({ notation: "compact", compactDisplay });
    compact[compactDisplay] = Array.from({ length: L.startsWith("ja") || L.startsWith("ko") ? 16 : 12 }, (_, i) => {
      const e = i + 3, digits = part(f, 2 * 10 ** e, "integer").length, at = (n) => f.formatToParts(n * 10 ** (e - digits + 1)), rules = new Intl.PluralRules(L), these = {};
      // numbers with as many digits as are shown, one for each category
      for (let v = 10 ** (digits - 1); v < 10 ** digits; v++) these[rules.select(v)] ??= v;
      if (digits === 1) these[rules.select(1.5)] ??= 1.5;
      const has = (parts) => parts.some((q) => q.type === "integer"), whole = at(1);
      const p = perCategory(these, (n) => around(has(at(n)) ? at(n) : at(1.5)));
      // a number may have a word of its own, such as "mille"
      if (!has(whole)) return [digits, p, around(whole)];
      return [digits, p];
    });
  }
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
  const range = nf({}).formatRange(1, 2).replace(/^\p{Nd}|\p{Nd}$/gu, ""), about = around(nf({}).formatRangeToParts(1, 1));
  return { symbols, grouping, percent, money, compact, units, per, range, about };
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
  const symbols = {};
  for (const currencyDisplay of ["symbol", "narrowSymbol"]) symbols[currencyDisplay] = ALL_CURRENCIES.map((currency) => { const s = new Intl.NumberFormat(L, { style: "currency", currency, currencyDisplay, numberingSystem: "latn" }).formatToParts(1).find((p) => p.type === "currency").value; return s === currency ? "" : `${currency}:${s}`; }).filter(Boolean).join("|");
  // (only those that differ from the name)
  const plural = {}, plain = new Intl.DisplayNames(L, { type: "currency" });
  for (const currency of ALL_CURRENCIES) { const p = perCategory(found, (n) => new Intl.NumberFormat(L, { style: "currency", currency, currencyDisplay: "name", numberingSystem: "latn" }).formatToParts(n).find((p) => p.type === "currency").value); if (p !== plain.of(currency)) plural[currency] = p; }
  const wide = around(new Intl.NumberFormat(L, { style: "currency", currency: "EUR", currencyDisplay: "name" }).formatToParts(5).map((p) => (p.type === "currency" ? { type: "literal", value: "¤" } : p)));
  const fields = {}, name = (type, code) => new Intl.DisplayNames(L, { type }).of(code), whole = name("language", "tr-Cyrl-FJ"), pieces = [["language", "tr"], ["script", "Cyrl"], ["region", "FJ"]].map(([t, c]) => name(t, c));
  // what stands between and after the names of language, script and region
  const compose = [whole.slice(pieces[0].length, whole.indexOf(pieces[1])), whole.slice(whole.indexOf(pieces[1]) + pieces[1].length, whole.indexOf(pieces[2])), whole.slice(whole.indexOf(pieces[2]) + pieces[2].length)];
  for (const style of ["long", "short", "narrow"]) fields[style] = Object.fromEntries(["era", "year", "quarter", "month", "weekOfYear", "weekday", "day", "dayPeriod", "hour", "minute", "second", "timeZoneName"].map((c) => [c, new Intl.DisplayNames(L, { type: "dateTimeField", style }).of(c)]));
  return { regions: list("region", REGIONS), shortRegions: shorter("region", REGIONS), shortLanguages: shorter("language", LANGUAGES), languages: list("language", LANGUAGES), standardLanguages: list("language", LANGUAGES.filter((l) => l.includes("-")), { languageDisplay: "standard" }), scripts: list("script", SCRIPTS), currencies: list("currency", ALL_CURRENCIES), symbols, plural, wide, fields, compose, calendars: list("calendar", Intl.supportedValuesOf("calendar")) };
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
function relative(L, found) {
  const all = {};
  for (const style of ["long", "short", "narrow"]) {
    all[style] = {};
    const always = new Intl.RelativeTimeFormat(L, { style, numberingSystem: "latn" }), auto = new Intl.RelativeTimeFormat(L, { style, numeric: "auto", numberingSystem: "latn" });
    for (const unit of ["second", "minute", "hour", "day", "week", "month", "quarter", "year"]) {
      const words = {};
      for (const n of [-2, -1, 0, 1, 2]) { const p = auto.formatToParts(n, unit); if (p.length === 1 && p[0].type === "literal") words[n] = p[0].value; }
      all[style][unit] = [perCategory(found, (n) => around(always.formatToParts(-n, unit))), perCategory(found, (n) => around(always.formatToParts(n, unit))), words];
    }
  }
  return all;
}

// Time zones that names are asked for with, if they have them.
const ZONES = { America_Eastern: "America/New_York", America_Central: "America/Chicago", America_Mountain: "America/Denver", America_Pacific: "America/Los_Angeles", Alaska: "America/Anchorage", Hawaii: "Pacific/Honolulu", Atlantic: "America/Halifax", Newfoundland: "America/St_Johns",
  GMT: "Africa/Abidjan", Britain: "Europe/London", Ireland: "Europe/Dublin", Europe_Western: "Europe/Lisbon", Europe_Central: "Europe/Paris", Europe_Eastern: "Europe/Athens", Moscow: "Europe/Moscow", Turkey: "Europe/Istanbul", Israel: "Asia/Jerusalem", Arabian: "Asia/Riyadh", Gulf: "Asia/Dubai", Iran: "Asia/Tehran",
  Pakistan: "Asia/Karachi", India: "Asia/Kolkata", Nepal: "Asia/Kathmandu", Bangladesh: "Asia/Dhaka", Indochina: "Asia/Bangkok", Indonesia_Western: "Asia/Jakarta", China: "Asia/Shanghai", Hong_Kong: "Asia/Hong_Kong", Taipei: "Asia/Taipei", Singapore: "Asia/Singapore", Philippines: "Asia/Manila", Japan: "Asia/Tokyo", Korea: "Asia/Seoul",
  Australia_Western: "Australia/Perth", Australia_Central: "Australia/Adelaide", Australia_Eastern: "Australia/Sydney", New_Zealand: "Pacific/Auckland", Brasilia: "America/Sao_Paulo", Argentina: "America/Buenos_Aires", Chile: "America/Santiago", Colombia: "America/Bogota", Peru: "America/Lima",
  Africa_Southern: "Africa/Johannesburg", Africa_Eastern: "Africa/Nairobi", Africa_Western: "Africa/Lagos", UTC: "UTC" };
const zoneName = (L, timeZone, timeZoneName, t) => new Intl.DateTimeFormat(L, { timeZone, timeZoneName, hour: "numeric" }).formatToParts(t).find((p) => p.type === "timeZoneName").value;
/** A zone and a time for each of the names in English that src/zone_data.blood has: today if it is still in use, or else its last day. */
const titled = (() => {
  const text = (name) => new RegExp(`${name}: [^=]*= b?"([^"]*)"`).exec(["names", "data"].map((f) => readFileSync(new URL(`../src/zone_${f}.blood`, import.meta.url), "utf8")).join(""))[1].replaceAll("\\\\", "\\");
  const data = text("ZONE_DATA"), titles = text("ZONE_TITLES").split("|"), names = text("ZONE_NAMES").split(/[;|]/).map((z) => z.split(" ")[0]), found = new Map(), today = Date.UTC(2026, 0, 15, 12);
  const order = [...new Set([...Object.values(ZONES), ...names])];
  for (const zone of order) {
    const format = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "long" }), nameAt = (t) => format.formatToParts(t).find((p) => p.type === "timeZoneName").value;
    for (const t of [today, Date.UTC(2026, 6, 15, 12)]) { const n = titles.indexOf(nameAt(t)); if (n > 0 && !found.has(n)) found.set(n, [zone, t]); }
  }
  for (const [k, zone] of names.entries()) {
    let at = 0;
    for (let i = 0; i < 4; i++) at += (data.charCodeAt(k * 4 + i) - 48) * 64 ** i;
    const number = () => { let v = 0; for (let unit = 1; ; unit *= 32) { const d = data.charCodeAt(at++) - 48; v += (d & 31) * unit; if (d < 32) return v; } }, signed = () => { const v = number(); return v % 2 ? -(v - 1) / 2 : v / 2; };
    for (let i = 0; i < 5; i++) number();
    signed();
    let title = number() >> 1, t = 0;
    const pairs = Array.from({ length: number() }, () => [signed(), number() >> 1][1]), count = number();
    for (let i = 0; i < count; i++) {
      t = i === 0 ? signed() : t + number();
      if (title > 0 && title !== 1 && (found.get(title)?.[1] ?? -Infinity) < t * 1000 && !(found.get(title)?.[1] >= today)) found.set(title, [zone, t * 1000 - 6e4]);
      title = pairs[number()];
    }
  }

  // (some are only what a Date says in English, as ICU has them for no time)
  for (const [n, [zone, t]] of found) { const name = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "long" }).formatToParts(t).find((p) => p.type === "timeZoneName").value; if (name !== titles[n]) throw new Error(`${zone} at ${t}: ${name} is not ${titles[n]}`); }
  return [...found].sort((a, b) => a[0] - b[0]);
})();
function zones(L) {
  const gmt = [zoneName(L, "UTC", "shortOffset", 0).replace(/\p{Nd}/u, "0"), ...["Etc/GMT+5", "Etc/GMT-5"].map((z) => zoneName(L, z, "shortOffset", 0).replace(/\p{Nd}/u, "{0}")), /\p{Nd}{2}(\P{Nd}*)\p{Nd}{2}/u.exec(zoneName(L, "Asia/Kolkata", "longOffset", 0))[1]], table = {};
  const exact = zoneName(L, "Etc/GMT+5", "longOffset", 0).replace(/\p{Nd}{2}\P{Nd}*\p{Nd}{2}/u, "{0}");
  if (exact !== gmt[1]) gmt.push(exact); // (Hebrew: a mark more if there are minutes)
  // by the number of the name in English: long, short, and those that don't say which time of the year it is
  for (const [n, [zone, t]] of titled) {
    const plain = ["shortOffset", "longOffset"].map((style) => zoneName(L, zone, style, t)), own = (style) => { const v = zoneName(L, zone, style, t); return plain.includes(v) ? 0 : v; };
    table[n] = [own("long"), own("short"), ...["longGeneric", "shortGeneric"].map((style) => zoneName(L, zone, style, t))];
  }
  return { gmt, table };
}

// The rules for plurals are those of lib/internal/intl/plurals.js; each locale says which it has.
const plurals = {};
{ const m = { exports: plurals }; new Function("module", "exports", readFileSync(new URL("../lib/internal/intl/plurals.js", import.meta.url), "utf8"))(m, plurals); Object.assign(plurals, m.exports); }
const decimal = (n) => { const [whole, rest = ""] = String(n).split("."), all = (whole + rest).replace(/^0+/, ""); return { digits: all.replace(/0+$/, ""), point: all === "" ? 0 : all.length - rest.length }; };
const tried = [...Array(221).keys(), 1000, 1001, 2000, 21000, 10000, 100000, 1000000, 2000000, 1.5, 0.1, 0.2, 0.5, 1.1, 2.1, 1.2, 3.3, 0.11, 10.1, 11.1, 5.6, 0.01];
function pluralRule(L, type) {
  // (zeros after the decimal point count in some of them)
  const samples = [0, 1, 2].map((places) => { const rules = new Intl.PluralRules(L, { type, minimumFractionDigits: places }); return tried.map((n) => [decimal(n), places, rules.select(n)]); }).flat();
  for (const name of Object.keys(plurals[type])) if (samples.every(([d, places, want]) => plurals.select([, , name, name], d, places, 0, type) === want)) return name;
  throw new Error(`${L}: no rule for ${type} plurals`);
}

function dataOf(L) {
  const found = samples(L), numbering = new Intl.NumberFormat(L).resolvedOptions().numberingSystem;
  return { language: L === "pt-PT" ? L : L.split("-")[0], numberingSystem: numbering, colon: new Intl.DurationFormat(L, { style: "digital", numberingSystem: "latn" }).formatToParts({ hours: 1 }).find((p) => p.type === "literal").value, numbers: numbers(L, found), display: display(L, found), lists: lists(L), relative: relative(L, found), zones: zones(L),
    plurals: [categories(L, "cardinal"), categories(L, "ordinal"), pluralRule(L, "cardinal"), pluralRule(L, "ordinal")] };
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
  const n = (o) => { const f = new Intl.NumberFormat(L, o); return [1234.5, 12345678.9, -1].map((v) => f.format(v)); }, d = (o) => new Intl.DateTimeFormat(L, { calendar: "gregory", ...o, timeZone: "UTC" }).format(1e12);
  return JSON.stringify([n({}), n({ style: "percent" }), ...["EUR", "USD", "AUD", "CAD", "INR", "GBP"].map((currency) => n({ style: "currency", currency })), n({ notation: "compact" }), n({ notation: "compact", compactDisplay: "long" }), ...["full", "long", "medium", "short"].map((s) => d({ dateStyle: s, timeStyle: s })), d({}), d({ month: "short", year: "numeric" }),
    d({ month: "short", day: "numeric" }), d({ month: "numeric", day: "numeric" }), d({ weekday: "short", month: "short", day: "numeric" }), d({ hour: "numeric", minute: "numeric" }), new Intl.NumberFormat(L).resolvedOptions().numberingSystem, new Intl.RelativeTimeFormat(L, { style: "short" }).format(-3, "month"),
    ...["America/New_York", "Pacific/Honolulu", "Europe/Paris", "Asia/Kolkata", "Australia/Sydney"].flatMap((zone) => ["short", "long"].map((style) => zoneName(L, zone, style, 1e12)))]);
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
  const only = {};
  for (const l of codes) if (!(l in all) && resolves("PluralRules", l)) only[l] = [categories(l, "cardinal"), categories(l, "ordinal"), pluralRule(l, "cardinal"), pluralRule(l, "ordinal")];
  const punctuation = tagsOf.filter((t) => new Intl.Collator(t).resolvedOptions().ignorePunctuation).join(" ");
  return { languages: text(languages), regions: text(regions), several: text(several), signs: text(signs), subdivisions: text(subdivisions), hours, hoursOwn: text(hoursOwn), weeks, rightToLeft: rightToLeft.toLowerCase(), collations, rootCollations: root, missing, plurals: only, punctuation,
    worldZones: new Intl.Locale("en-001").getTimeZones().join(" ") };
}
const resolves = (name, t) => new Intl[name](t, name === "DisplayNames" ? { type: "region" } : {}).resolvedOptions().locale === t;

const wanted = process.argv.slice(2), all = locales();
for (const [language, tags] of Object.entries(all)) {
  if (wanted.length > 0 && !wanted.includes(language)) continue;
  const base = dataOf(language), rules = (tag) => ["cardinal", "ordinal"].map((type) => pluralRule(tag, type)), looks = new Map([[print(language) + rules(language), 0]]), variants = {}, hubs = [["", base]];
  // Variants are kept as what differs from the language, or from a variant that many others are like.
  const isHub = (tag) => /-(?:[A-Z][a-z]{3}|001|150|419|GB|MX)$/.test(tag);
  for (const tag of [...tags.filter(isHub), ...tags.filter((t) => !isHub(t))]) {
    const look = print(tag) + rules(tag);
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
