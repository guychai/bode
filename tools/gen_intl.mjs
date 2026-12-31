#!/usr/bin/env node
// Writes lib/internal/intl/locales/*.js: names and patterns of the locales bode's Intl knows, read
// from the CLDR data in the Node.js that runs this script (see NOTICE for its license).
// Usage: node tools/gen_intl.mjs [language... | shared | likely | tags | calendars [language...]]
import { deflateRawSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync, existsSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const out = new URL("../lib/internal/intl/locales/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const date = new Date(Date.UTC(2003, 1, 1, 4, 5, 6)), late = new Date(Date.UTC(2003, 1, 1, 16, 5, 6)); // Saturday
const base = { timeZone: "UTC", calendar: "gregory", numberingSystem: "latn" };
/** The format to look at: some patterns (de-CH, gd, ksh) lose the year, and formatting with them crashes V8. */
const formatOf = (L, options) => {
  for (const locale of [L, L.split("-")[0], "en-GB"]) { const f = new Intl.DateTimeFormat(locale, { ...base, ...options }); if (!options.year || f.resolvedOptions().year) return f; }
};
const uniq = (list) => [...new Set(list)];
const quote = (s) => s.replace(/'/g, "''").replace(/[A-Za-z]+/g, "'$&'");

function names(L) {
  const month = (o, i) => formatOf(L, o).formatToParts(new Date(Date.UTC(2003, i, 15))).find((p) => p.type === "month").value;
  const day = (o, i) => formatOf(L, o).formatToParts(new Date(Date.UTC(2003, 1, 2 + i))).find((p) => p.type === "weekday").value;
  const months = {}, days = {};
  for (const w of ["long", "short", "narrow"]) {
    const list = (o) => (formatOf(L, o).resolvedOptions().locale === L ? Array.from({ length: 12 }, (_, i) => month(o, i)) : list({ month: o.month }));
    const format = list({ month: w, day: "numeric" }), alone = list({ month: w });
    const dated = list({ month: w, year: "numeric" });
    months[w] = uniq([format, alone, dated].map((l) => l.join("|"))).map((l) => l.split("|"));
    const week = (o) => Array.from({ length: 7 }, (_, i) => day(o, i));
    const f = week({ weekday: w, day: "numeric", month: "long", year: "numeric" }), a = week({ weekday: w });
    days[w] = uniq([f, a].map((l) => l.join("|"))).map((l) => l.split("|"));
  }
  const eras = {};
  for (const w of ["long", "short", "narrow"]) eras[w] = [-1e14, 0].map((t) => new Intl.DateTimeFormat(L, { ...base, era: w, year: "numeric" }).formatToParts(t).find((p) => p.type === "era").value);
  const ampm = [date, late].map((d) => new Intl.DateTimeFormat(L, { ...base, hour: "numeric", hour12: true }).formatToParts(d).find((p) => p.type === "dayPeriod")?.value ?? "");
  const periods = {};
  for (const w of ["long", "short", "narrow"]) {
    const by = Array.from({ length: 24 }, (_, h) => new Intl.DateTimeFormat(L, { ...base, hour: "numeric", dayPeriod: w, hour12: true }).formatToParts(Date.UTC(2003, 1, 1, h)).find((p) => p.type === "dayPeriod")?.value ?? "");
    const all = uniq(by);
    // noon and midnight are only the full hour where they have names of their own
    const half = [0, 12].map((h) => new Intl.DateTimeFormat(L, { ...base, hour: "numeric", minute: "numeric", dayPeriod: w, hour12: true }).formatToParts(Date.UTC(2003, 1, 1, h, 30)).find((p) => p.type === "dayPeriod")?.value ?? "");
    for (const v of half) if (!all.includes(v)) all.push(v);
    periods[w] = [all, [...by, ...half].map((v) => all.indexOf(v).toString(36)).join("")];
  }
  const out = { months, days, eras, ampm, periods };
  // some locales say "in the evening" where others say PM
  const plain = new Set(Array.from({ length: 24 }, (_, h) => new Intl.DateTimeFormat(L, { ...base, timeStyle: "short", hour12: true }).formatToParts(Date.UTC(2003, 1, 1, h)).find((p) => p.type === "dayPeriod")?.value));
  Object.defineProperty(out, "flexible", { value: plain.size > 2, enumerable: false });
  return out;
}

/** The pattern behind a format, in CLDR's letters. A name that has several forms is M, L or N (E, c or e for weekdays) by its place in the list. */
function pattern(L, n, options) {
  const f = formatOf(L, options), h24 = f.resolvedOptions().hour12 === false;
  const widths = { long: 4, short: 3, narrow: 5 };
  // the width asked for decides when names of two widths are the same
  const name = (value, table, i, letters, want) => {
    for (const w of [want, "long", "short", "narrow"]) { const form = formOf(value, table, i, w, options, namesFor(L)); if (form !== -1) return letters[form].repeat(widths[w]); }
    return letters[0].repeat(widths[want] ?? 4); // a form used nowhere else
  };
  return lettersOf(f.formatToParts(date), name, h24, options, false, n);
}
/** The names of all months or days in a format with `options`. */
const namesFor = (L) => (options, type) => { const f = formatOf(L, options); return Array.from({ length: type === "month" ? 12 : 7 }, (_, i) => f.formatToParts(new Date(type === "month" ? Date.UTC(2003, i, 1, 4, 5, 6) : Date.UTC(2003, 1, 2 + i, 4, 5, 6))).find((p) => p.type === type)?.value); };
/**
 * Which of the lists of names of width `w` a format with `options` uses, where name `i` is `value`; -1 for none. If this name is the same in several, the others
 * tell. If all names are, those of another width do that has the same pattern.
 */
function formOf(value, table, i, w, options, namesOf) {
  const lists = table[w] ?? [], forms = lists.flatMap((list, form) => (list[i] === value ? [form] : []));
  if (forms.length === 0 || (forms.length === 1 && lists.length > 1)) return forms[0] ?? -1;
  const type = lists[0].length === 7 ? "weekday" : "month";
  const fits = (options, lists, forms) => { const names = namesOf(options, type); return names && forms.find((form) => lists[form].every((v, k) => v === names[k])); };
  if (lists.length > 1) return fits(options, lists, forms) ?? forms[0];
  if (w !== "short" || options[type] !== "short") return 0;
  // (long names of days have patterns of their own only next to long names of months)
  for (const other of type === "weekday" ? ["narrow", "long"] : ["narrow"]) if (table[other].length > 1) return fits({ ...options, [type]: other }, table[other], [...table[other].keys()]) ?? 0;
  return 0;
}
/** The letters for formatted parts of `date` (or of any other time if `loose`). */
function lettersOf(parts, name, h24, options, loose, n) {
  return parts.map(({ type, value }) => {
    if (loose) {
      if (type === "year") return "y"; if (type === "month") return /^\d+$/.test(value) ? "M".repeat(value.length) : name(value); if (type === "day") return "d".repeat(value.length); if (type === "weekday") return name(value, true);
      if (type === "hour") return (h24 ? "H" : "h").repeat(loose);
    }
    switch (type) {
      case "literal": return quote(value);
      case "year": return value === "2003" ? "y" : "yy";
      case "month": return value === "2" ? "M" : value === "02" ? "MM" : name(value, n.months, 1, "MLN", options.month ?? (options.dateStyle === "medium" ? "short" : "long"));
      case "day": return value === "1" ? "d" : "dd";
      case "weekday": return name(value, n.days, 6, "Ece", options.weekday ?? "long");
      case "era": return "G";
      case "hour": return (h24 ? "H" : "h").repeat(value.length);
      case "minute": return "m".repeat(value.length);
      case "second": return "s".repeat(value.length);
      case "dayPeriod": return options.dayPeriod || (n.flexible && (options.timeStyle || options.minute)) ? "B" : "a";
      case "timeZoneName": return "z";
      default: throw new Error(type);
    }
  }).join("");
}

const ZONE_NAMES = ["short", "long", "shortOffset", "longOffset", "shortGeneric", "longGeneric"];
/** Those with a zone's name: lists of hour, minutes and seconds for both cycles, and which list is for which name, first with minutes of "2-digit", then "numeric". */
function zonedClocks(cycles, of) {
  const lists = ["2-digit", "numeric"].flatMap((minute) => ZONE_NAMES.map((timeZoneName) => cycles.flatMap((cycle) => [{}, { minute }, { minute, second: minute }].map((o) => of({ hour: "numeric", ...o, ...cycle, timeZoneName }))).join("|")));
  const zoned = uniq(lists);
  return { zoned: zoned.map((l) => l.split("|")), zonedBy: lists.map((l) => zoned.indexOf(l).toString(36)).join("") };
}
/** The patterns for times of the day. */
function clocks(L, n, calendar = "gregory") {
  const cycles = [{ hour12: true }, { hourCycle: "h23" }], smaller = [{}, { minute: "2-digit" }, { minute: "2-digit", second: "2-digit" }], of = (o) => pattern(L, n, { calendar, ...o });
  return {
    times: [...[...cycles, { hour12: true, dayPeriod: "short" }].flatMap((cycle) => smaller.map((o) => of({ hour: "numeric", ...o, ...cycle }))), of({ minute: "numeric", second: "numeric" })],
    timeStyles: cycles.map((cycle) => ["full", "long", "medium", "short"].map((timeStyle) => of({ timeStyle, ...cycle }))),
    ...zonedClocks(cycles, of),
    // minutes asked for as "numeric" may come with hours of two digits
    numericTimes: cycles.flatMap((cycle) => [{ minute: "numeric" }, { minute: "numeric", second: "numeric" }].map((o) => of({ hour: "numeric", ...o, ...cycle }))),
  };
}
function dates(L, n) {
  const components = [];
  for (const E of [0, 1]) for (const Y of ["", "y", "Gy"]) for (const M of ["", "n", "s", "l"]) for (const d of [0, 1]) {
    if (!E && !Y && !M && !d) { components.push(""); continue; }
    const o = {};
    if (E) o.weekday = M === "l" ? "long" : "short";
    if (Y) o.year = "numeric";
    if (Y === "Gy") o.era = "short";
    if (M) o.month = { n: "numeric", s: "short", l: "long" }[M];
    if (d) o.day = "numeric";
    components.push(pattern(L, n, o));
  }
  const styles = ["full", "long", "medium", "short"], dateStyles = styles.map((dateStyle) => pattern(L, n, { dateStyle })), h12 = new Intl.DateTimeFormat(L, { hour: "numeric" }).resolvedOptions().hour12 ? 1 : 0;
  const { times, timeStyles, zoned, zonedBy, numericTimes } = clocks(L, n);
  const glue = (whole, d, t) => { const g = whole.replace(/HH/g, "H").replace(d, "{1}").replace(t.replace(/HH/g, "H"), "{0}"); return g.includes("{1}") && g.includes("{0}") ? g : "{1} {0}"; }; // or a pattern made for just these fields
  const time = times[h12 ? 1 : 4], hm = { hour: "numeric", minute: "2-digit", hour12: !!h12 };
  if (h12 === 0) { delete hm.hour12; hm.hourCycle = "h23"; }
  const styleGlue = styles.map((dateStyle, i) => glue(pattern(L, n, { dateStyle, timeStyle: "short" }), dateStyles[i], timeStyles[h12 ? 0 : 1][3]));
  const partGlue = [{ weekday: "long", month: "long", day: "numeric", year: "numeric" }, { month: "long", day: "numeric", year: "numeric" }, { month: "short", day: "numeric", year: "numeric" }, { month: "numeric", day: "numeric", year: "numeric" }, { weekday: "long" }]
    .map((o) => { const same = (p) => (o.month ? p : p.replace(/c+|e+/g, (c) => "E".repeat(c.length))); return glue(same(pattern(L, n, { ...o, ...hm })), same(pattern(L, n, o)), time); });
  const between = (f, from, to) => { const whole = f.formatRange(from, to), a = f.format(from), b = f.format(to); return whole.slice(a.length, whole.length - b.length); };
  const range = between(new Intl.DateTimeFormat(L, { ...base, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }), date, late);
  const dayAndTime = { month: "short", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }, rangeGlue = (() => {
    const { month, day, ...rest } = dayAndTime, whole = new Intl.DateTimeFormat(L, { ...base, ...dayAndTime }).formatRange(date, late), t = new Intl.DateTimeFormat(L, { ...base, ...rest }).formatRange(date, late);
    return `{1}${/[\s,،]*$/.exec(whole.slice(0, whole.indexOf(t)))[0]}{0}`;
  })();
  return { components, times, dateStyles, timeStyles, zoned, zonedBy, styleGlue, partGlue, h12, colon: new Intl.DurationFormat(L, { style: "digital", numberingSystem: "latn" }).formatToParts({ hours: 1 }).find((p) => p.type === "literal").value, numericTimes, range, rangeGlue, ranges: ranges(L, n) };
}

/**
 * Patterns of ranges for the first 24 patterns of `components` with E and without era, by what differs: year, month,
 * day. What stands in braces is there twice, for the start and for the end.
 */
function ranges(L, n) {
  const make = (options, from, to) => {
    const f = formatOf(L, options), h24 = f.resolvedOptions().hour12 === false, parts = f.formatRangeToParts(from, to), widths = { long: 4, short: 3, narrow: 5 };
    if (parts.every((p) => p.source === "shared")) return 0;
    const name = (at) => (value, weekday) => { const table = weekday ? n.days : n.months, i = weekday ? at.getUTCDay() : at.getUTCMonth(); for (const w of [options[weekday ? "weekday" : "month"], "long", "short", "narrow"]) { const form = formOf(value, table, i, w, options, namesFor(L)); if (form !== -1) return (weekday ? "Ece" : "MLN")[form].repeat(widths[w]); } return (weekday ? "E" : "M").repeat(widths[options[weekday ? "weekday" : "month"]] ?? 4); };
    let out = "", source = "shared";
    for (const p of parts) {
      if (p.source !== source) { if (source !== "shared") out += "}"; if (p.source !== "shared") out += "{"; source = p.source; }
      out += lettersOf([p], name(p.source === "endRange" ? to : from), h24, options, parts.find((q) => q.type === "hour")?.value.length ?? 1, n);
    }
    return source === "shared" ? out : `${out}}`;
  };
  const start = new Date(Date.UTC(2003, 1, 1)), ends = [Date.UTC(2005, 2, 3), Date.UTC(2003, 2, 3), Date.UTC(2003, 1, 3)].map((t) => new Date(t)), dates = [], times = [];
  for (const E of [0, 1]) for (const Y of [0, 1]) for (const M of ["", "n", "s", "l"]) for (const d of [0, 1]) {
    if (!E && !Y && !M && !d) { dates.push(0); continue; }
    const o = {};
    if (E) o.weekday = M === "l" ? "long" : "short";
    if (Y) o.year = "numeric";
    if (M) o.month = { n: "numeric", s: "short", l: "long" }[M];
    if (d) o.day = "numeric";
    dates.push(ends.map((end) => make(o, start, end)));
  }
  const at = (h, m) => new Date(Date.UTC(2003, 1, 1, h, m));
  for (const cycle of [{ hour12: true }, { hourCycle: "h23" }]) for (const minute of [undefined, "2-digit"]) times.push([at(16, 5), at(5, 5), at(4, 7)].map((end) => make({ hour: "numeric", ...(minute && { minute }), ...cycle }, at(4, 5), end)));
  return { dates, times };
}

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
  const gmt = [zoneName(L, "UTC", "shortOffset", 0), ...["Etc/GMT+5", "Etc/GMT-5"].map((z) => zoneName(L, z, "shortOffset", 0).replace(/\p{Nd}/u, "{0}")), zoneName(L, "Asia/Kolkata", "longOffset", 0).includes(":") ? ":" : "."], table = {};
  // by the number of the name in English: long, short, and those that don't say which time of the year it is
  for (const [n, [zone, t]] of titled) {
    const plain = ["shortOffset", "longOffset"].map((style) => zoneName(L, zone, style, t)), own = (style) => { const v = zoneName(L, zone, style, t); return plain.includes(v) ? 0 : v; };
    table[n] = [own("long"), own("short"), ...["longGeneric", "shortGeneric"].map((style) => zoneName(L, zone, style, t))];
  }
  return { gmt, table };
}

// Sorting. The root order is a list of characters; a line break begins a new letter, a tab one that differs by its accent, and others differ by case or width.
const isolated = /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]$/u, ideograph = /^[\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]$/;
const collator = (L, sensitivity) => new Intl.Collator(L, { sensitivity });
/** Characters that sort as more than one do. */
const expansions = { "ß": "ss", "ẞ": "SS", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ĳ": "ij", "Ĳ": "IJ", "þ": "th", "Þ": "TH" };
function rootOrder() {
  const root = "en", variant = collator(root, "variant"), accent = collator(root, "accent"), base = collator(root, "base"), all = [];
  for (let c = 0x20; c < 0x10000; c++) {
    const s = String.fromCharCode(c);
    if (!isolated.test(s) || ideograph.test(s) || (s.normalize("NFD") !== s && (/\p{sc=Latin}|\p{sc=Greek}|\p{sc=Hira}|\p{sc=Kana}/u.test(s) || base.compare(s, s.normalize("NFD")[0]) === 0)) || s.normalize("NFKD").length > 1 || s in expansions || (c >= 0xd800 && c < 0xf900) || variant.compare(s, "") === 0) continue;
    all.push(s);
  }
  all.sort((a, b) => variant.compare(a, b) || (a < b ? -1 : 1));
  let out = "", last;
  for (const s of all) { out += last === undefined || base.compare(last, s) !== 0 ? `\n${s}` : accent.compare(last, s) !== 0 ? `\t${s}` : s; last = s; }
  return out;
}
const accented = Array.from({ length: 0x250 - 0xc0 }, (_, i) => String.fromCharCode(0xc0 + i)).concat(["ạ", "ơ", "ư"]).filter((c) => /\p{Ll}/u.test(c) && !(c in expansions) && c !== "þ");
const pairs = ["ch", "cs", "dz", "dzs", "gy", "ll", "ly", "ny", "sz", "ty", "zs", "dž", "lj", "nj", "aa", "æ", "œ", "ä", "ö", "ü"], lone = "abcdefghijklmnopqrstuvwxyz";
/** Letters that a language counts as letters of their own: "z<å<ä" says that å follows z. */
function sorting(L) {
  const mine = collator(L, "base"), variant = collator(L, "variant"), root = collator("en", "base"), own = [...new Set([...accented, ...pairs])].filter((s) => {
    const near = [...lone].filter((c) => mine.compare(c, s) <= 0).at(-1), was = [...lone].filter((c) => root.compare(c, s) <= 0).at(-1);
    return near !== was || (mine.compare(near, s) !== 0 && root.compare(was, s) === 0) || (pairs.includes(s) && s.length > 1 && mine.compare(near, s) < 0 && mine.compare(`${s[0]}ω`, s) < 0);
  });
  const list = [...lone, ...own].sort((a, b) => mine.compare(a, b) || (lone.includes(a) ? -1 : lone.includes(b) ? 1 : variant.compare(a, b)));
  let out = "", last;
  for (const [i, s] of list.entries()) {
    if (own.includes(s)) out += (out === "" || lone.includes(list[i - 1]) ? `${out && " "}${list[i - 1]}` : "") + (mine.compare(list[i - 1], s) === 0 ? "=" : "<") + s;
    last = s;
  }
  return out;
}
/** Ideographs in the order of a locale. */
const ideographs = (L) => { const c = collator(L, "variant"); return Array.from({ length: 0x9fa6 - 0x4e00 }, (_, i) => String.fromCharCode(0x4e00 + i)).sort(c.compare).join(""); };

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
  const n = names(L), found = samples(L), numbering = new Intl.NumberFormat(L).resolvedOptions().numberingSystem;
  // the letters of other ways to sort, but for those of ideographs and what is the same everywhere
  const ways = Object.fromEntries(new Intl.Locale(L).getCollations().filter((c) => !["emoji", "eor", "phonebk", "pinyin", "stroke", "zhuyin", "unihan", "searchjl"].includes(c)).map((c) => [c, sorting(`${L}-u-co-${c}`)]));
  return { language: L === "pt-PT" ? L : L.split("-")[0], numberingSystem: numbering, names: n, dates: dates(L, n), numbers: numbers(L, found), display: display(L, found), lists: lists(L), relative: relative(L, found), zones: zones(L),
    plurals: [categories(L, "cardinal"), categories(L, "ordinal"), pluralRule(L, "cardinal"), pluralRule(L, "ordinal")], sorting: sorting(L), ...(Object.keys(ways).length > 0 && { ways }) };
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
    d({ month: "short", day: "numeric" }), d({ month: "numeric", day: "numeric" }), d({ weekday: "short", month: "short", day: "numeric" }), d({ hour: "numeric", minute: "numeric" }), new Intl.NumberFormat(L).resolvedOptions().numberingSystem, new Intl.RelativeTimeFormat(L, { style: "short" }).format(-3, "month")]);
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
  return pack([Object.entries(groups).map(([k, v]) => `${k}:${v.join(" ")}`).join(";"), more]);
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

// ---- calendars other than the Gregorian one: lib/internal/intl/calendars/*.js holds, for each, what differs from it

/** Calendars whose data is looked at; others are like one of them (see lib/internal/intl/calendar.js). */
const CALENDARS = ["buddhist", "roc", "japanese", "hebrew", "indian", "persian", "islamic-umalqura", "coptic", "ethiopic", "ethioaa", "chinese", "dangi"];
/** A year with leap months or days, and one whose number tells the ways to write it apart. */
const YEARS = { buddhist: 2567, roc: 115, japanese: 2024, hebrew: 5784, indian: 1945, persian: 1402, "islamic-umalqura": 1445, coptic: 1740, ethiopic: 2016, ethioaa: 7516, chinese: 1985, dangi: 1985 };
/** Dates in each era, for calendars with several. */
const ERAS = { roc: ["1900-05-05", "2020-05-05"], japanese: ["1880-05-05", "1920-05-05", "1950-05-05", "2000-05-05", "2024-05-05"], ethiopic: ["0001-05-05", "2020-05-05"], coptic: ["0100-05-05", "2020-05-05"] };
const timeOf = (calendar, year, month, day) => Temporal.PlainDate.from({ calendar, year, month, day }).withCalendar("iso8601").toZonedDateTime("UTC").epochMilliseconds;
const isoTime = (text) => Temporal.PlainDate.from(text).toZonedDateTime("UTC").epochMilliseconds;
const value = (f, t, type) => f.formatToParts(t).find((p) => p.type === type)?.value;
function calendarData(L, cal, n) {
  const memo = (make) => { const known = new Map(); return (o) => { const key = JSON.stringify(o); let v = known.get(key); if (v === undefined) known.set(key, v = make(o)); return v; }; };
  const format = memo((o) => new Intl.DateTimeFormat(L, { ...base, calendar: cal, ...o })), widths = { long: 4, short: 3, narrow: 5 };
  const { days } = n, cyclic = cal === "chinese" || cal === "dangi", year = YEARS[cal], next = timeOf(cal, year, 2, 1), start = cal === "hebrew" ? timeOf(cal, year, 3, 1) : next;
  // the months in the order of ICU; Hebrew has Adar I, Adar and, at the end, Adar II
  const count = cal === "hebrew" || ["coptic", "ethiopic", "ethioaa"].includes(cal) ? 13 : 12, times = [];
  if (cal === "hebrew") { for (let m = 1; m <= 6; m++) times.push(timeOf(cal, 5784, m, 3)); for (let m = 6; m <= 12; m++) times.push(timeOf(cal, 5783, m, 3)); times.push(timeOf(cal, 5784, 7, 3)); }
  else for (let m = 1; m <= count; m++) times.push(timeOf(cal, year, m, 3));
  const months = {}, leap = {}, eras = {};
  // Some patterns have the year of the ISO calendar (letter u), which formatToParts() crashes on: their parts are found in the text.
  const extended = memo((o) => !cyclic && (["buddhist", "roc", "japanese"].includes(cal) ? [cal] : ["buddhist", "roc"]).some((calendar) => /(?:^|\D)2024(?:\D|$)/.test(new Intl.DateTimeFormat(L, { ...base, ...o, calendar, year: o.year && "numeric" }).format(isoTime("2024-05-05")))));
  const safe = (list) => { const l = list.filter((o) => !extended(o)); if (l.length === 0) throw new Error(`${L} ${cal} ${JSON.stringify(list)}`); return l; };
  const partsAt = (o, t) => {
    const f = format(o);
    if (!extended(o)) return f.formatToParts(t);
    const d = seen(t), out = [], known = [["extended", `${d.related}`], ["day", `${d.day}`], ["day", String(d.day).padStart(2, "0")], ["month", `${d.month}`], ["month", String(d.month).padStart(2, "0")], ...Object.values(eras).map((l) => ["era", l[d.era]]), ...Object.values(months).flatMap((forms) => forms.map((l) => ["month", l[d.month - 1]])), ...Object.values(days).flatMap((forms) => forms.map((l) => ["weekday", l[d.weekday]]))].filter(([, v]) => v).sort(([, a], [, b]) => b.length - a.length);
    for (let text = f.format(t); text !== "";) {
      const hit = known.find(([type, v]) => text.startsWith(v) && !out.some((p) => p.type === type) && !(/^\d/.test(v) && /^\d/.test(text.slice(v.length))));
      if (hit) { out.push({ type: hit[0], value: hit[1] }); text = text.slice(hit[1].length); }
      else { if (out.at(-1)?.type === "literal") out.at(-1).value += text[0]; else out.push({ type: "literal", value: text[0] }); text = text.slice(1); }
    }
    return out;
  };
  for (const w of ["long", "short", "narrow"]) {
    const list = (o) => { const f = format(o); return times.map((t) => value(f, t, "month") ?? "?"); };
    months[w] = uniq(safe([{ month: w, day: "numeric" }, { month: w }, { month: w, year: "numeric" }]).map((o) => list(o).join("|"))).map((l) => l.split("|"));
    eras[w] = (ERAS[cal] ?? ["2020-05-05"]).map((d) => value(format(safe([{ era: w, year: "numeric" }, { era: w }, { era: w, year: "numeric", month: "long" }, { era: w, year: "numeric", month: "short", day: "numeric" }])[0]), isoTime(d), "era") ?? "");
  }
  const out = { months, eras };
  if (cyclic) {
    // 2023 has the month M02L
    const second = timeOf(cal, 2023, 2, 5), again = timeOf(cal, 2023, 3, 5);
    for (const [w, month] of [["numeric", "numeric"], ["long", "long"], ["short", "short"], ["narrow", "narrow"]]) { const f = format({ month }), a = value(f, second, "month"), b = value(f, again, "month"); leap[w] = b.replace(a, "{0}"); }
    out.leap = leap;
    const f = format({ dateStyle: "long" }), names = Array.from({ length: 60 }, (_, i) => value(f, timeOf(cal, 1984 + i, 3, 5), "yearName") ?? value(format({ year: "numeric" }), timeOf(cal, 1984 + i, 3, 5), "yearName") ?? "");
    out.years = names.join("|");
  }
  // what the parts of a date can look like
  const seen = (t) => { const d = Temporal.Instant.fromEpochMilliseconds(t).toZonedDateTimeISO("UTC").withCalendar(cal); return { year: cyclic ? ((d.year - 4) % 60) + 1 : d.eraYear ?? d.year, related: d.year, month: d.month, day: d.day, era: Math.max(0, eras.long.length - 1), weekday: d.dayOfWeek % 7 }; };
  const namesOf = (o, type) => (extended(o) ? undefined : (type === "month" ? times : Array.from({ length: 7 }, (_, i) => Date.UTC(2003, 1, 2 + i))).map((t) => value(format(o), t, type)));
  const letters = (parts, at, h24, options) => parts.map(({ type, value: v }) => {
    const d = at(type), two = (n) => String(n % 100).padStart(2, "0");
    const name = (table, i, set, want) => { for (const w of [want, "long", "short", "narrow"]) { const form = formOf(v, table, i, w, options, namesOf); if (form !== -1) return set[form].repeat(widths[w]); } return set[0].repeat(widths[want] ?? 4); };
    switch (type) {
      case "literal": return quote(v);
      case "relatedYear": return "r";
      case "yearName": return "U";
      case "extended": return "u";
      case "year": return v === `${d.year}` ? "y" : v === two(d.year) ? "yy" : "Y";
      case "month": {
        const want = options.dateStyle ? (options.dateStyle === "medium" ? "short" : "long") : format(options).resolvedOptions().month;
        if (!months[want]?.some((l) => l[d.month - 1] === v)) { if (v === `${d.month}`) return "M"; if (v === two(d.month)) return "MM"; }
        return name(months, d.month - 1, "MLN", want);
      }
      case "day": return v === `${d.day}` ? "d" : v === two(d.day) ? "dd" : "D";
      case "weekday": return name(days, d.weekday, "Ece", options.weekday ?? "long");
      case "era": { const w = !options.era && !options.dateStyle && format(options).resolvedOptions().era === "narrow" ? "narrow" : ["short", "narrow", "long"].find((k) => k !== options.era && eras[k][d.era] === v) ?? "short"; return "G".repeat(options.era ? 3 : widths[w]); }
      case "hour": return (h24 ? "H" : "h").repeat(v.length);
      case "minute": return "m".repeat(v.length);
      case "dayPeriod": return "a";
      default: throw new Error(`${L} ${cal} ${type}`);
    }
  }).join("");
  // Japan writes the first year of an era with a word in some patterns
  const first = (f) => cal === "japanese" && !f.format(isoTime("2019-06-01")).includes("2019") && value(f, isoTime("2019-06-01"), "year") === "\u5143", numbered = (f, text) => (first(f) ? text.replace(/y/g, "Y") : text);
  const pattern = (o) => { const f = format(o), d = seen(start); return numbered(f, letters(partsAt(o, start), () => d, true, o)); };
  const optionsFor = (E, Y, M, d) => ({ ...(E && { weekday: M === "l" ? "long" : "short" }), ...(Y && { year: "numeric" }), ...(Y === "Gy" && { era: "short" }), ...(M && { month: { n: "numeric", s: "short", l: "long" }[M] }), ...(d && { day: "numeric" }) });
  const components = [], ranges = [];
  for (const E of [0, 1]) for (const Y of ["", "y", "Gy"]) for (const M of ["", "n", "s", "l"]) for (const d of [0, 1]) components.push(E || Y || M || d ? pattern(optionsFor(E, Y, M, d)) : "");
  const from = seen(start), ends = [timeOf(cal, year + 2, from.month + 1, from.day + 2), timeOf(cal, year, from.month + 1, from.day + 2), timeOf(cal, year, from.month, from.day + 2)];
  for (const E of [0, 1]) for (const Y of ["", "y"]) for (const M of ["", "n", "s", "l"]) for (const d of [0, 1]) {
    if (!E && !Y && !M && !d) { ranges.push(0); continue; }
    const o = optionsFor(E, Y, M, d), f = format(o), step = `${L} ${cal} ${E}${Y}${M}${d}`;
    // years that are those of the ISO calendar come from patterns that crash V8 when asked for their parts
    const wrong = (end) => { const known = [start, end].map((t) => `${seen(t).related}`); return (f.formatRange(start, end).match(/\d{4}/g) ?? []).some((n) => !known.includes(n)) || (cal === "japanese" && f.formatRange(start, end).includes("202")); };
    // (which shows in the first calendar only; most calendars have the same patterns)
    const general = `${L} ${E}${Y}${M}${d}`;
    if (crashes.has(step) || (!cyclic && broken.has(general)) || ends.some(wrong)) { if (cal === "buddhist") broken.add(general); ranges.push(null); continue; }
    writeSync(progress ??= openSync(`${tmpdir()}/bode-intl-${process.ppid}`, "w"), step.padEnd(64), 0); // in place: truncating it each time waits for the disk
    ranges.push(ends.map((end) => {
      const parts = f.formatRangeToParts(start, end), to = seen(end);
      if (parts.every((p) => p.source === "shared")) return 0;
      let text = "", source = "shared";
      for (const p of parts) {
        if (p.source !== source) { if (source !== "shared") text += "}"; if (p.source !== "shared") text += "{"; source = p.source; }
        text += letters([p], () => (p.source === "endRange" ? to : from), true, o);
      }
      return numbered(f, source === "shared" ? text : `${text}}`);
    }));
  }
  const dateStyles = ["full", "long", "medium", "short"].map((dateStyle) => pattern({ dateStyle })), clock = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const glue = (o, more) => { const d = format(o).format(start); if (extended(o)) { const whole = format({ ...o, ...more }).format(start), i = whole.search(/\d\d?\D\d\d\D*$/); return i > d.length && whole.startsWith(d) ? `{1}${quote(whole.slice(d.length, i))}{0}` : "{1} {0}"; } const whole = format({ ...o, ...more }).formatToParts(start), at = whole.findIndex((p) => p.type === "hour"), end = whole.findLastIndex((p) => p.type === "minute"); const text = (l) => l.map((p) => p.value).join(""), before = text(whole.slice(0, at)), after = text(whole.slice(end + 1)); return before.startsWith(d) ? `{1}${quote(before.slice(d.length))}{0}${quote(after)}` : "{1} {0}"; };
  const styleGlue = ["full", "long", "medium", "short"].map((dateStyle) => glue({ dateStyle }, { timeStyle: "short", hourCycle: "h23" }));
  const partGlue = [{ weekday: "long", month: "long", day: "numeric", year: "numeric" }, { month: "long", day: "numeric", year: "numeric" }, { month: "short", day: "numeric", year: "numeric" }, { month: "numeric", day: "numeric", year: "numeric" }, { weekday: "short" }].map((o) => glue(o, clock));
  Object.assign(out, { components, ranges, dateStyles, styleGlue, partGlue });
  // the times of day, where they are not as in the Gregorian calendar
  const clock1 = clocks(L, n, cal), clock0 = (n.clocks ??= clocks(L, n));
  for (const k of Object.keys(clock1)) if (String(clock1[k]) !== String(clock0[k])) out[k] = clock1[k];
  if (out.zoned || out.zonedBy) { out.zoned = clock1.zoned; out.zonedBy = clock1.zonedBy; }
  // numbers in the digits of a script of their own
  const eleventh = partsAt({ dateStyle: "long" }, timeOf(cal, year, 2, 11)).find((p) => p.type === "day")?.value;
  const between = format({ dateStyle: "short" }).formatRange(start, ends[0]), [a, b] = [start, ends[0]].map((t) => format({ dateStyle: "short" }).format(t));
  if (cyclic && between.startsWith(a) && between.endsWith(b)) out.range = between.slice(a.length, between.length - b.length);
  if (dateStyles.some((d) => /[DY]/.test(d))) out.numerals = eleventh.startsWith("\u5341") ? "hanidays" : eleventh.startsWith("\u4e00") ? "hanidec" : /[\u05d0-\u05ea]/.test(eleventh) ? "hebr" : cal === "japanese" ? "jpanyear" : eleventh;
  return out;
}
/** The names of the eras of Japan before Meiji, oldest first. */
const olderEras = (L) => { const f = [{ year: "numeric" }, {}].map((o) => new Intl.DateTimeFormat(L, { ...base, calendar: "japanese", era: "long", ...o })).find((f) => !f.format(isoTime("2024-05-05")).includes("2024")); return ERA_STARTS.map((t) => value(f, t + 864e5, "era")); };
const ERA_STARTS = [];
function findEras() {
  const f = new Intl.DateTimeFormat("en", { ...base, calendar: "japanese", era: "long", year: "numeric" }), era = (t) => value(f, t, "era"), end = isoTime("1868-09-01");
  let t = isoTime("0640-01-01"), name = era(t);
  ERA_STARTS.push(t);
  for (; t < end; t += 20 * 864e5) if (era(t + 20 * 864e5) !== name) { let lo = t, hi = t + 20 * 864e5; while (hi - lo > 864e5) { const mid = lo + Math.floor((hi - lo) / 1728e5) * 864e5; if (era(mid) === name) lo = mid; else hi = mid; } name = era(hi); ERA_STARTS.push(hi); }
  while (ERA_STARTS.at(-1) >= end) ERA_STARTS.pop();
}
/** Whether two locales write dates in these calendars alike. */
const calendarPrint = (L) => JSON.stringify(["buddhist", "japanese", "hebrew", "persian", "islamic-umalqura", "chinese"].map((calendar) => [{ dateStyle: "full" }, { dateStyle: "long" }, { dateStyle: "medium" }, { dateStyle: "short" }, {}, { month: "short", day: "numeric" }, { year: "numeric", month: "long" }, { weekday: "short", month: "numeric", day: "numeric" }, { era: "long" }, { dateStyle: "long", timeStyle: "short" }]
  .map((o) => new Intl.DateTimeFormat(L, { ...base, calendar, ...o }).format(date))));
/** Some patterns for ranges crash V8. So each language has a process of its own, which is told what to leave out when it runs again. */
const broken = new Set(), crashes = new Set((process.env.BODE_GEN_CRASHES ?? "").split("|"));
let progress;
function calendarsOfAll(languages) {
  const shared = { exports: {} };
  new Function("module", readFileSync(`${out}../shared.js`, "utf8"))(shared); // the locales of the last whole run
  for (const line of shared.exports.locales.split("|")) {
    const language = line.split(" ")[0], bad = [], file = `${tmpdir()}/bode-intl-${process.pid}`;
    if (languages.length > 0 && !languages.includes(language)) continue;
    for (;;) {
      const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "calendars-of", language], { env: { ...process.env, BODE_GEN_CRASHES: bad.join("|") }, encoding: "utf8" });
      if (run.status === 0) break;
      const at = existsSync(file) ? readFileSync(file, "utf8").trimEnd() : "";
      if (!run.signal || at === "" || bad.includes(at)) { console.error(language, run.stderr); process.exitCode = 1; break; }
      bad.push(at);
    }
    rmSync(file, { force: true });
    console.log(language, bad.join("; "));
  }
}
function writeCalendars(languages) {
  const dir = `${out}../calendars/`;
  mkdirSync(dir, { recursive: true });
  findEras();
  const root = olderEras("en");
  // the locales of the last whole run
  const shared = { exports: {} };
  new Function("module", readFileSync(`${out}../shared.js`, "utf8"))(shared);
  for (const line of shared.exports.locales.split("|")) {
    const [language, ...rest] = line.split(" "), tags = rest.map((t) => `${language}-${t}`);
    if (languages.length > 0 && !languages.includes(language)) continue;
    const of = (L) => { const n = names(L), o = Object.fromEntries(CALENDARS.map((c) => [c, calendarData(L, c, n)])); const older = olderEras(L); if (language !== "en" && older.join() !== root.join()) o.japanese.older = older.join("|"); return o; };
    const first = of(language), variants = {}, looks = new Map([[calendarPrint(language), 0]]);
    if (language === "en") Object.assign(first.japanese, { older: root.join("|"), starts: ERA_STARTS.map((t) => t / 864e5) });
    for (const tag of tags) {
      const look = calendarPrint(tag);
      if (!looks.has(look)) {
        const data = of(tag);
        if (language === "en") Object.assign(data.japanese, { older: first.japanese.older, starts: first.japanese.starts }); const changes = difference(first, data);
        variants[tag] = changes === undefined ? 0 : pack(changes);
        looks.set(look, changes === undefined ? 0 : `=${tag}`);
      } else variants[tag] = looks.get(look);
    }
    const text = JSON.stringify([pack(first), variants]);
    writeFileSync(`${dir}${language}.js`, `'use strict';\n// Written by tools/gen_intl.mjs from CLDR ${process.versions.cldr}. Do not edit.\nmodule.exports = ${text};\n`);
  }
}

if (process.argv[2] === "calendars") { calendarsOfAll(process.argv.slice(3)); process.exit(); }
if (process.argv[2] === "calendars-of") { writeCalendars(process.argv.slice(3)); process.exit(); }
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
  module("order_root", { order: rootOrder(), expansions });
  // Japanese: the characters of JIS X 0208 in its order; the others follow by code point
  for (const [name, L] of [["pinyin", "zh"], ["stroke", "zh-TW"], ["zhuyin", "zh-u-co-zhuyin"], ["unihan", "zh-u-co-unihan"], ["japanese", "ja"]]) { const order = ideographs(L); module(`order_${name}`, name === "japanese" ? order.slice(0, 6400) : order); }
  const digits = Object.fromEntries(Intl.supportedValuesOf("currency").map((currency) => [currency, new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits]).filter(([, d]) => d !== 2));
  module("shared", { locales: Object.entries(all).map(([l, tags]) => [l, ...tags.map((t) => t.slice(l.length + 1))].join(" ")).join("|"), currencies: CURRENCIES.join(" "), units: UNITS, currencyDigits: digits });
}
