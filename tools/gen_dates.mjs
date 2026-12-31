#!/usr/bin/env node
// Writes lib/internal/intl/dates/*.js: how the languages write dates and times, from the data of ICU in the Node.js that runs this script (see NOTICE for
// its license). A file has what ICU's bundles of one language say themselves, by their names; which bundle continues which is in root.js.
// Usage: node tools/gen_dates.mjs
import { deflateRawSync } from "node:zlib";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { icuData, bundle } from "./icu_data.mjs";

const intl = new URL("../lib/internal/intl/", import.meta.url).pathname, out = `${intl}dates/`;
const { exe, table } = icuData(), pool = table.get("pool.res"), read = (name) => bundle(exe, table.get(`${name}.res`), pool);
const bundles = [...table.keys()].filter((n) => /^(?:root|[a-z]{2,3}(?:_\w+)?)\.res$/.test(n)).map((n) => n.slice(0, -4));

// ---- what is kept of a bundle

const TABLES = ["AmPmMarkers", "AmPmMarkersAbbr", "AmPmMarkersNarrow", "DateTimePatterns", "DateTimePatterns%atTime", "appendItems", "availableFormats", "cyclicNameSets", "dayNames", "dayPeriod", "eras", "intervalFormats", "monthNames", "monthPatterns"];
const isEmpty = (v) => v === undefined || (typeof v === "object" && Object.keys(v).length === 0);
/** Aliases are kept as "@calendar/table/…". */
function plain(v) {
  if (typeof v === "string") return v;
  if (typeof v.alias === "string") { if (!v.alias.startsWith("/LOCALE/calendar/")) throw new Error(v.alias); return `@${v.alias.slice(17)}`; }
  return Array.isArray(v) ? v.map(plain) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
}
/** The parts of a table that formats can ask for. */
function part(name, value) {
  if (typeof value.alias === "string") return value;
  const only = (o, test) => Object.fromEntries(Object.entries(o).filter(([k, v]) => test(k, v)));
  switch (name) {
    case "availableFormats": return only(value, (k, v) => typeof v === "string" && !/[QwWDF]/.test(k)); // no option of Intl asks for quarters, weeks or days of the year
    case "cyclicNameSets": return only(value, (k) => k === "years");
    case "appendItems": return only(value, (k) => !/^(?:Quarter|Week)$/.test(k));
    case "dayPeriod": return only(value, (k) => k === "format");
    case "eras": return only(value, (k) => !k.includes("%"));
    case "dayNames": return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v.alias === "string" ? v : only(v, (w) => w !== "short")]));
    default: return value;
  }
}
/** What a bundle says: { default, fields, and the calendars }. */
function dates(name) {
  const b = read(name), all = {};
  if (b["%%ALIAS"]) return all;
  for (const [calendar, tables] of Object.entries(b.calendar ?? {})) {
    if (calendar === "default") { all.default = tables; continue; }
    const kept = {};
    for (const t of TABLES) { const v = tables[t] && part(t, tables[t]); if (!isEmpty(v)) kept[t] = plain(v); }
    if (!isEmpty(kept)) all[calendar] = kept;
  }
  const fields = {};
  for (const f of ["era", "year", "month", "weekday", "day", "dayperiod", "hour", "minute", "second", "zone"]) { const dn = b.fields?.[f]?.dn; if (dn !== undefined) fields[f] = dn; }
  if (!isEmpty(fields)) all.fields = fields;
  return all;
}

// ---- which bundle continues which

const parents = {}; // bundle: its parent, or "=" and the one it stands for, where that is not the name without its last part
for (const name of bundles) { const b = read(name); if (b["%%ALIAS"]) parents[name] = `=${b["%%ALIAS"]}`; else if (b["%%Parent"]) parents[name] = b["%%Parent"]; }
const shared = { exports: {} };
new Function("module", readFileSync(`${intl}shared.js`, "utf8"))(shared);
// A language and region without a bundle have that of the script that is usual there, and if there is none that of no language.
for (const line of shared.exports.locales.split("|")) {
  const [language, ...rest] = line.split(" ");
  for (const tag of rest) {
    const name = `${language}-${tag}`.replaceAll("-", "_");
    if (bundles.includes(name) || !/^[a-z]+_(?:[A-Z]{2}|\d{3})$/.test(name)) continue;
    const { script } = new Intl.Locale(`${language}-${tag}`).maximize();
    if (script !== new Intl.Locale(language).maximize().script) parents[name] = bundles.includes(`${language}_${script}`) ? `${language}_${script}` : "root";
  }
}
// Those whose bundle is of another place.
const all = shared.exports.locales.split("|").flatMap((line) => { const [language, ...rest] = line.split(" "); return [language, ...rest.map((t) => `${language}-${t}`)]; });
const regenerated = all.filter((tag) => { const name = tag.replaceAll("-", "_"), other = parents[name]; return !bundles.includes(name) || (other?.[0] === "=" && other.slice(1).split("_")[0] !== name.split("_")[0]); });
// Signs before a fraction and before numbers below zero that go with other digits than the Latin ones.
const decimals = {}, minus = {};
for (const name of bundles) for (const [digits, { symbols }] of Object.entries(read(name).NumberElements ?? {})) {
  if (digits === "latn") continue;
  if (symbols?.decimal !== undefined) decimals[`${name}/${digits}`] = symbols.decimal;
  if (symbols?.minusSign !== undefined) minus[`${name}/${digits}`] = symbols.minusSign;
}
// The regions where the first week of a year has at least four days.
const fourDays = Object.entries(read("supplementalData").weekData).filter(([, days]) => days[1] === 4).map(([region]) => region).join(" ");
// The days on which the eras of Japan before Meiji begin. Until 1582 they are in the Julian calendar.
const dayOf = ([y, m, d]) => { const a = Math.floor((14 - m) / 12), Y = y + 4800 - a; return y > 1582 ? Date.UTC(y, m - 1, d) / 864e5 : d + Math.floor((153 * (m + 12 * a - 3) + 2) / 5) + 365 * Y + Math.floor(Y / 4) - 32083 - 2440588; };
const eraStarts = Object.values(read("supplementalData").calendarData.japanese.eras).slice(0, 232).map((e) => dayOf(e.start));

const byParent = {};
for (const [name, parent] of Object.entries(parents)) (byParent[parent] ??= []).push(name);

// ---- the parts of the day, by the hour

function dayPeriods() {
  const { locales, rules } = read("dayPeriods"), sets = {}, letters = ["morning1", "morning2", "afternoon1", "afternoon2", "evening1", "evening2", "night1", "night2"];
  for (const [set, periods] of Object.entries(rules)) {
    const hours = Array(24).fill("-");
    let full = "";
    for (const [period, limits] of Object.entries(periods)) {
      const hour = (v) => Number(v.split(":")[0]);
      if (period === "midnight" || period === "noon") { full += period[0]; continue; }
      const one = [limits].flat().map((l) => ({ from: hour(l.from ?? l.after), before: hour(l.before) }));
      for (const { from, before } of one) for (let h = from; h !== before % 24; h = (h + 1) % 24) hours[h] = letters.includes(period) ? letters.indexOf(period) : "-";
    }
    sets[set.slice(3)] = hours.join("") + full;
  }
  for (const set of Object.keys(sets)) if (!Object.values(locales).includes(`set${set}`)) delete sets[set]; // those for choosing
  return { sets, locales: Object.fromEntries(Object.entries(locales).map(([l, s]) => [l, Number(s.slice(3))])) };
}

const pack = (value) => { const bytes = Buffer.from(JSON.stringify(value)); return `${bytes.length}:${deflateRawSync(bytes, { level: 9 }).toString("base64")}`; };
const escaped = (value) => JSON.stringify(value).replace(/[\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const groups = new Map(shared.exports.locales.split("|").map((line) => [line.split(" ")[0], [{}, {}]]));
for (const name of bundles) {
  const all = dates(name);
  if (name === "uz_Arab_AF") all.default = "gregorian"; // (what ICU finds when it looks for the patterns of the usual calendar, not for the calendar)
  if (isEmpty(all)) continue;
  const language = name.split("_")[0], more = {};
  if (!groups.has(language)) groups.set(language, [{}, {}]); // the root, and what stands behind others ("no")
  const [usual, others] = groups.get(language);
  for (const k of Object.keys(all)) if (!["gregorian", "fields", "default"].includes(k)) { more[k] = all[k]; delete all[k]; }
  if (!isEmpty(all)) usual[name] = all;
  if (!isEmpty(more)) others[name] = more;
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const [language, [usual, others]] of groups) {
  const packed = (all) => (isEmpty(all) ? {} : pack(all)), value = { usual: language === "root" || language === "en" ? usual : packed(usual), others: packed(others) };
  if (language === "root") Object.assign(value, { parents: Object.fromEntries(Object.entries(byParent).map(([p, names]) => [p, names.join(" ")])), periods: dayPeriods(), regenerated: regenerated.join(" "), fourDays, decimals, minus, eraStarts });
  writeFileSync(`${out}${language}.js`, `'use strict';\n// Written by tools/gen_dates.mjs from ICU ${process.versions.icu}. Do not edit.\nmodule.exports = ${escaped(value)};\n`);
}
