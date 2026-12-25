#!/usr/bin/env node
// Writes lib/internal/intl/locales/*.js: names and patterns of the locales bode's Intl knows, read
// from the CLDR data in the Node.js that runs this script (see NOTICE for its license).
// Usage: node tools/gen_intl.mjs [language... | shared]
import { deflateRawSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";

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
    for (const w of [want, "long", "short", "narrow"]) { const form = table[w]?.findIndex((list) => list[i] === value) ?? -1; if (form !== -1) return letters[form].repeat(widths[w]); }
    return letters[0].repeat(widths[want] ?? 4); // a form used nowhere else
  };
  return lettersOf(f.formatToParts(date), name, h24, options, false, n);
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
  const times = [];
  for (const cycle of [{ hour12: true }, { hourCycle: "h23" }, { hour12: true, dayPeriod: "short" }]) for (const o of [{}, { minute: "2-digit" }, { minute: "2-digit", second: "2-digit" }]) times.push(pattern(L, n, { hour: "numeric", ...o, ...cycle }));
  times.push(pattern(L, n, { minute: "numeric", second: "numeric" }));
  const styles = ["full", "long", "medium", "short"], dateStyles = styles.map((dateStyle) => pattern(L, n, { dateStyle })), h12 = new Intl.DateTimeFormat(L, { hour: "numeric" }).resolvedOptions().hour12 ? 1 : 0;
  const timeStyles = [true, false].map((twelve) => styles.map((timeStyle) => pattern(L, n, { timeStyle, ...(twelve ? { hour12: true } : { hourCycle: "h23" }) })));
  const zoned = [];
  for (const cycle of [{ hour12: true }, { hourCycle: "h23" }]) for (const o of [{}, { minute: "2-digit" }, { minute: "2-digit", second: "2-digit" }]) zoned.push(pattern(L, n, { hour: "numeric", ...o, ...cycle, timeZoneName: "short" }));
  const glue = (whole, d, t) => { const g = whole.replace(/HH/g, "H").replace(d, "{1}").replace(t.replace(/HH/g, "H"), "{0}"); return g.includes("{1}") && g.includes("{0}") ? g : "{1} {0}"; }; // or a pattern made for just these fields
  const time = times[h12 ? 1 : 4], hm = { hour: "numeric", minute: "2-digit", hour12: !!h12 };
  if (h12 === 0) { delete hm.hour12; hm.hourCycle = "h23"; }
  const styleGlue = styles.map((dateStyle, i) => glue(pattern(L, n, { dateStyle, timeStyle: "short" }), dateStyles[i], timeStyles[h12 ? 0 : 1][3]));
  const partGlue = [{ weekday: "long", month: "long", day: "numeric", year: "numeric" }, { month: "long", day: "numeric", year: "numeric" }, { month: "short", day: "numeric", year: "numeric" }, { month: "numeric", day: "numeric", year: "numeric" }, { weekday: "long" }]
    .map((o) => { const same = (p) => (o.month ? p : p.replace(/c+|e+/g, (c) => "E".repeat(c.length))); return glue(same(pattern(L, n, { ...o, ...hm })), same(pattern(L, n, o)), time); });
  // minutes asked for as "numeric" may come with hours of two digits
  const numericTimes = [];
  for (const cycle of [{ hour12: true }, { hourCycle: "h23" }]) for (const o of [{ minute: "numeric" }, { minute: "numeric", second: "numeric" }]) numericTimes.push(pattern(L, n, { hour: "numeric", ...o, ...cycle }));
  const between = (f, from, to) => { const whole = f.formatRange(from, to), a = f.format(from), b = f.format(to); return whole.slice(a.length, whole.length - b.length); };
  const range = between(new Intl.DateTimeFormat(L, { ...base, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }), date, late);
  const dayAndTime = { month: "short", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }, rangeGlue = (() => {
    const { month, day, ...rest } = dayAndTime, whole = new Intl.DateTimeFormat(L, { ...base, ...dayAndTime }).formatRange(date, late), t = new Intl.DateTimeFormat(L, { ...base, ...rest }).formatRange(date, late);
    return `{1}${/[\s,،]*$/.exec(whole.slice(0, whole.indexOf(t)))[0]}{0}`;
  })();
  return { components, times, dateStyles, timeStyles, zoned, styleGlue, partGlue, h12, colon: new Intl.DurationFormat(L, { style: "digital", numberingSystem: "latn" }).formatToParts({ hours: 1 }).find((p) => p.type === "literal").value, numericTimes, range, rangeGlue, ranges: ranges(L, n) };
}

/**
 * Patterns of ranges for the first 24 patterns of `components` with E and without era, by what differs: year, month,
 * day. What stands in braces is there twice, for the start and for the end.
 */
function ranges(L, n) {
  const make = (options, from, to) => {
    const f = formatOf(L, options), h24 = f.resolvedOptions().hour12 === false, parts = f.formatRangeToParts(from, to), widths = { long: 4, short: 3, narrow: 5 };
    if (parts.every((p) => p.source === "shared")) return 0;
    const name = (at) => (value, weekday) => { const table = weekday ? n.days : n.months, i = weekday ? at.getUTCDay() : at.getUTCMonth(); for (const w of [options[weekday ? "weekday" : "month"], "long", "short", "narrow"]) { const form = table[w]?.findIndex((l) => l[i] === value) ?? -1; if (form !== -1) return (weekday ? "Ece" : "MLN")[form].repeat(widths[w]); } return (weekday ? "E" : "M").repeat(widths[options[weekday ? "weekday" : "month"]] ?? 4); };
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
  const range = nf({}).formatRange(1, 2).replace(/^1/, "").replace(/2$/, ""), about = around(nf({}).formatRangeToParts(1, 1));
  return { symbols, grouping, percent, money, compact, units, per, range, about };
}

const CURRENCIES = Intl.supportedValuesOf("currency").filter((c) => { const n = new Intl.DisplayNames("en", { type: "currency" }).of(c); return !/\(\d{4}|^X/.test(`${n}`) || c === "XAF" || c === "XOF" || c === "XCD" || c === "XPF"; });
const LANGUAGES = "aa ab af am ar as az be bg bn bo br bs ca ceb co cs cy da de el en eo es et eu fa ff fi fil fo fr fy ga gd gl gu gv ha haw he hi hmn hr ht hu hy ia id ig is it iu ja jv ka kk km kn ko ku kw ky la lb ln lo lt lv mg mi mk ml mn mr ms mt my nb ne nl nn no ny om or pa pl ps pt qu rm ro ru rw sa sd se si sk sl sm sn so sq sr st su sv sw ta te tg th ti tk tn to tr tt tw ug uk ur uz vi vo wo xh yi yo yue za zh zu zxx und en-US en-GB en-AU en-CA es-ES es-MX es-419 fr-CA fr-CH de-AT de-CH pt-BR pt-PT zh-Hans zh-Hant nl-BE".split(" ");
const SCRIPTS = "Arab Armn Beng Bopo Brai Cher Copt Cyrl Deva Ethi Geor Goth Grek Gujr Guru Hang Hani Hans Hant Hebr Hira Jpan Kana Khmr Knda Kore Laoo Latn Mlym Mong Mymr Orya Phnx Runr Sinh Syrc Taml Telu Thaa Thai Tibt Zxxx Zyyy Zzzz".split(" ");
const REGIONS = [];
for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const code = String.fromCharCode(a, b), name = new Intl.DisplayNames("en", { type: "region", fallback: "none" }).of(code); if (name) REGIONS.push(code); }
REGIONS.push("001", "150", "419");

function display(L, found) {
  const list = (type, codes, more = {}) => { const d = new Intl.DisplayNames(L, { type, fallback: "none", ...more }); return codes.map((c) => { const v = d.of(c); return v === undefined ? "" : `${c}:${v}`; }).filter(Boolean).join("|"); };
  const shorter = (type, codes) => { const d = new Intl.DisplayNames(L, { type }), s = new Intl.DisplayNames(L, { type, style: "short" }); return list(type, codes.filter((c) => d.of(c) !== s.of(c)), { style: "short" }); };
  const symbols = {};
  for (const currencyDisplay of ["symbol", "narrowSymbol"]) symbols[currencyDisplay] = CURRENCIES.map((currency) => { const s = new Intl.NumberFormat(L, { style: "currency", currency, currencyDisplay, numberingSystem: "latn" }).formatToParts(1).find((p) => p.type === "currency").value; return s === currency ? "" : `${currency}:${s}`; }).filter(Boolean).join("|");
  const plural = {};
  for (const currency of CURRENCIES) plural[currency] = perCategory(found, (n) => new Intl.NumberFormat(L, { style: "currency", currency, currencyDisplay: "name", numberingSystem: "latn" }).formatToParts(n).find((p) => p.type === "currency").value);
  const wide = around(new Intl.NumberFormat(L, { style: "currency", currency: "EUR", currencyDisplay: "name" }).formatToParts(5).map((p) => (p.type === "currency" ? { type: "literal", value: "¤" } : p)));
  const fields = {}, name = (type, code) => new Intl.DisplayNames(L, { type }).of(code), whole = name("language", "tr-Cyrl-FJ"), pieces = [["language", "tr"], ["script", "Cyrl"], ["region", "FJ"]].map(([t, c]) => name(t, c));
  // what stands between and after the names of language, script and region
  const compose = [whole.slice(pieces[0].length, whole.indexOf(pieces[1])), whole.slice(whole.indexOf(pieces[1]) + pieces[1].length, whole.indexOf(pieces[2])), whole.slice(whole.indexOf(pieces[2]) + pieces[2].length)];
  for (const style of ["long", "short", "narrow"]) fields[style] = Object.fromEntries(["era", "year", "quarter", "month", "weekOfYear", "weekday", "day", "dayPeriod", "hour", "minute", "second", "timeZoneName"].map((c) => [c, new Intl.DisplayNames(L, { type: "dateTimeField", style }).of(c)]));
  return { regions: list("region", REGIONS), shortRegions: shorter("region", REGIONS), shortLanguages: shorter("language", LANGUAGES), languages: list("language", LANGUAGES), standardLanguages: list("language", LANGUAGES.filter((l) => l.includes("-")), { languageDisplay: "standard" }), scripts: list("script", SCRIPTS), currencies: list("currency", CURRENCIES), symbols, plural, wide, fields, compose, calendars: list("calendar", Intl.supportedValuesOf("calendar")) };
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

// Time zones with names of their own, by one zone of each group.
const ZONES = { America_Eastern: "America/New_York", America_Central: "America/Chicago", America_Mountain: "America/Denver", America_Pacific: "America/Los_Angeles", Alaska: "America/Anchorage", Hawaii: "Pacific/Honolulu", Atlantic: "America/Halifax", Newfoundland: "America/St_Johns",
  GMT: "Africa/Abidjan", Britain: "Europe/London", Ireland: "Europe/Dublin", Europe_Western: "Europe/Lisbon", Europe_Central: "Europe/Paris", Europe_Eastern: "Europe/Athens", Moscow: "Europe/Moscow", Turkey: "Europe/Istanbul", Israel: "Asia/Jerusalem", Arabian: "Asia/Riyadh", Gulf: "Asia/Dubai", Iran: "Asia/Tehran",
  Pakistan: "Asia/Karachi", India: "Asia/Kolkata", Nepal: "Asia/Kathmandu", Bangladesh: "Asia/Dhaka", Indochina: "Asia/Bangkok", Indonesia_Western: "Asia/Jakarta", China: "Asia/Shanghai", Hong_Kong: "Asia/Hong_Kong", Taipei: "Asia/Taipei", Singapore: "Asia/Singapore", Philippines: "Asia/Manila", Japan: "Asia/Tokyo", Korea: "Asia/Seoul",
  Australia_Western: "Australia/Perth", Australia_Central: "Australia/Adelaide", Australia_Eastern: "Australia/Sydney", New_Zealand: "Pacific/Auckland", Brasilia: "America/Sao_Paulo", Argentina: "America/Buenos_Aires", Chile: "America/Santiago", Colombia: "America/Bogota", Peru: "America/Lima",
  Africa_Southern: "Africa/Johannesburg", Africa_Eastern: "Africa/Nairobi", Africa_Western: "Africa/Lagos", UTC: "UTC" };
const january = Date.UTC(2026, 0, 15, 12), july = Date.UTC(2026, 6, 15, 12);
const zoneName = (L, timeZone, timeZoneName, t) => new Intl.DateTimeFormat(L, { timeZone, timeZoneName, hour: "numeric" }).formatToParts(t).find((p) => p.type === "timeZoneName").value;
const offsetOf = (zone, t) => { const m = /GMT(?:([+-])(\d+):(\d+))?/.exec(zoneName("en", zone, "longOffset", t)); return m[1] ? (m[1] === "-" ? -1 : 1) * (m[2] * 60 + +m[3]) : 0; };
function zones(L) {
  const gmt = [zoneName(L, "UTC", "shortOffset", 0), ...["Etc/GMT+5", "Etc/GMT-5"].map((z) => zoneName(L, z, "shortOffset", 0).replace("5", "{0}")), zoneName(L, "Asia/Kolkata", "longOffset", 0).includes(":") ? ":" : "."], table = {};
  for (const [group, zone] of Object.entries(ZONES)) {
    const winter = offsetOf(zone, january) < offsetOf(zone, july) ? january : july, times = offsetOf(zone, january) === offsetOf(zone, july) ? [january] : [winter, winter === january ? july : january];
    const own = (style) => times.map((t) => { const v = zoneName(L, zone, style, t); return v === zoneName(L, zone, "shortOffset", t) || v === zoneName(L, zone, "longOffset", t) ? 0 : v; });
    const long = own("long"), short = own("short"), generic = ["longGeneric", "shortGeneric"].map((style) => zoneName(L, zone, style, january));
    table[group] = [long, short.some(Boolean) ? short : 0, ...generic];
  }
  return { gmt, table };
}
/** Names in English in winter and, if clocks change, in summer. */
function namesInEnglish(z) {
  const times = [january, july].sort((a, b) => offsetOf(z, a) - offsetOf(z, b)), [winter, summer] = times.map((t) => zoneName("en", z, "long", t));
  return winter === summer ? [winter] : [winter, summer];
}
/** Which group each zone belongs to: those that have the same names in English as the zone the group is known by. Adds groups for zones without one. */
function zoneGroups() {
  const names = Object.fromEntries(Object.entries(ZONES).map(([g, z]) => [g, namesInEnglish(z)])), groups = {};
  for (const z of Intl.supportedValuesOf("timeZone")) {
    const own = namesInEnglish(z);
    if (own[0].startsWith("GMT")) continue;
    const found = Object.keys(names).filter((g) => names[g][0] === own[0] && (own.length === 1 || names[g][1] === own[1]));
    let group = found.find((g) => names[g].length === own.length) ?? found[0];
    if (group === undefined) { group = z.split("/")[1]; ZONES[group] = z; names[group] = own; }
    (groups[group] ??= []).push(z);
  }
  return Object.fromEntries(Object.entries(groups).map(([g, z]) => [g, z.join(" ")]));
}

/** Other names of time zones: "name:zone name:zone". */
function zoneLinks() {
  const root = "/usr/share/zoneinfo/", all = [];
  const files = readdirSync(root, { recursive: true }).filter((file) => /^[A-Z][\w+-]*(\/[\w+-]+)*$/.test(file) && !statSync(root + file).isDirectory());
  const older = readFileSync(`${root}tzdata.zi`, "utf8").split("\n").filter((l) => l.startsWith("L ")).map((l) => l.split(" ")[2]);
  for (const file of new Set([...files, ...older])) {
    try { const zone = new Intl.DateTimeFormat("en", { timeZone: file }).resolvedOptions().timeZone; if (zone !== file) all.push(`${file}:${zone}`); else if (!Intl.supportedValuesOf("timeZone").includes(file)) all.push(`${file}:`); } catch {}
  }
  return all.sort().join(" ");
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
  const rules = new Intl.PluralRules(L, { type }), want = tried.map((n) => rules.select(n));
  for (const name of Object.keys(plurals[type])) if (tried.every((n, i) => plurals.select([, , name, name], decimal(n), 0, 0, type) === want[i])) return name;
  throw new Error(`${L}: no rule for ${type} plurals`);
}

function dataOf(L) {
  const n = names(L), found = samples(L), numbering = new Intl.NumberFormat(L).resolvedOptions().numberingSystem;
  return { language: L === "pt-PT" ? L : L.split("-")[0], numberingSystem: numbering, names: n, dates: dates(L, n), numbers: numbers(L, found), display: display(L, found), lists: lists(L), relative: relative(L, found), zones: zones(L),
    plurals: [categories(L, "cardinal"), categories(L, "ordinal"), pluralRule(L, "cardinal"), pluralRule(L, "ordinal")], sorting: sorting(L) };
}
/** What of `b` differs from `a`; undefined if nothing does. Lists are taken as a whole, and what is gone is null. */
function difference(a, b) {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined;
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
  const has = (t) => Intl.NumberFormat.supportedLocalesOf([t]).length > 0 && new Intl.NumberFormat(t).resolvedOptions().locale === t, letters = [..."abcdefghijklmnopqrstuvwxyz"], out = {};
  const regions = [...letters.flatMap((a) => letters.map((b) => (a + b).toUpperCase())), "001", "150", "419"], scripts = SCRIPTS.concat(["Tfng", "Vaii", "Adlm", "Olck", "Mtei"]);
  for (const a of letters) for (const b of letters) for (const c of ["", ...letters]) {
    const l = a + b + c;
    if (!has(l)) continue;
    out[l] = regions.map((r) => `${l}-${r}`).filter(has);
    for (const s of scripts) if (has(`${l}-${s}`)) out[l].push(`${l}-${s}`, ...regions.map((r) => `${l}-${s}-${r}`).filter(has));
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
  const scripts = letters.flatMap((a) => letters.flatMap((b) => letters.flatMap((c) => letters.map((d) => a.toUpperCase() + b + c + d)))).filter((s) => s !== "Zzzz" && same(`und-${s}`) && (max(`und-${s}`) !== `en-${s}-US`));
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

const wanted = process.argv.slice(2), all = locales(), groups = zoneGroups();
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
if (wanted.length === 0 || wanted.includes("likely")) module("likely", likely()); // takes some minutes
if (wanted.length === 0 || wanted.includes("shared")) {
  module("order_root", { order: rootOrder(), expansions });
  // Japanese: the characters of JIS X 0208 in its order; the others follow by code point
  for (const [name, L] of [["pinyin", "zh"], ["stroke", "zh-TW"], ["japanese", "ja"]]) { const order = ideographs(L); module(`order_${name}`, name === "japanese" ? order.slice(0, 6400) : order); }
  const digits = Object.fromEntries(Intl.supportedValuesOf("currency").map((currency) => [currency, new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits]).filter(([, d]) => d !== 2));
  module("shared", { locales: Object.entries(all).map(([l, tags]) => [l, ...tags.map((t) => t.slice(l.length + 1))].join(" ")).join("|"), currencies: CURRENCIES.join(" "), units: UNITS, currencyDigits: digits, zoneGroups: groups, timeZones: Intl.supportedValuesOf("timeZone").join(" "), zoneLinks: zoneLinks() });
}
