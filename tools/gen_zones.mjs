#!/usr/bin/env node
// Writes src/zone_names.blood and src/zone_data.blood: the names of time zones, and when their offsets change, asked of the Node.js that runs this
// (26 or later). Only the rules that hold for ever come from the system's zoneinfo files, and each is compared with what Node says until 2110.
//
// Names: each entry is the name ICU uses for a zone, followed by its other names. Those after the bar are zones that Intl.supportedValuesOf("timeZone")
// leaves out. Candidates come from the system's tzdata.zi and from Intl.
//
// Data: numbers in digits of six bits, the character of a digit being its value + 48. Four digits for each zone, in the order of the names, say where its
// part begins. Others are written five bits at a time, the lowest first, plus 32 if more follow; what may be negative is doubled, plus 1 if it is. What a
// time is called is the number of its name in English, doubled, plus 1 in summer time. The first name is none: such a time is called by its offset. A part has:
// what the smaller and the larger of the offsets that change for ever are called; the names that a Date gives standard and summer time, whenever it is; the
// number of the rule for after the last change; the offset and what it is called before the first change; how many such pairs there are, these; how many
// changes; and for each the seconds since the one before and the number of its pair. What a time is called may change without the offset, too.
import { readFileSync, writeFileSync } from "node:fs";

const candidates = new Set(Intl.supportedValuesOf("timeZone"));
for (const line of readFileSync("/usr/share/zoneinfo/tzdata.zi", "utf8").split("\n")) {
  const [kind, a, b] = line.split(" ");
  if (kind === "Z" || kind === "L") candidates.add(a);
  if (kind === "L") candidates.add(b);
}
const canonical = (timeZone) => new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
const groups = new Map();
for (const name of [...candidates].sort()) {
  try { if (new Temporal.ZonedDateTime(0n, name).timeZoneId !== name) continue; } catch { continue; }
  const zone = canonical(name);
  if (!groups.has(zone)) groups.set(zone, [zone]);
  if (name !== zone) groups.get(zone).push(name);
}
const listed = new Set(Intl.supportedValuesOf("timeZone")), text = (all) => all.map((names) => names.join(" ")).join(";");
const all = [...groups.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)), common = all.filter(([z]) => listed.has(z)), others = all.filter(([z]) => !listed.has(z));

// ---------------------------------------------------------------- when offsets change

const digit = (n) => { const c = String.fromCharCode(n + 48); return c === "\\" ? "\\\\" : c; };
const number = (n) => { let s = ""; for (; n >= 32; n = Math.floor(n / 32)) s += digit(n % 32 + 32); return s + digit(n); };
const signed = (n) => number(n < 0 ? -n * 2 + 1 : n * 2);
const indexIn = (list, value) => { const at = list.indexOf(value); return at < 0 ? list.push(value) - 1 : at; };
const year = 365.2425 * 86400, from2110 = Date.UTC(2110, 0) / 1000;

/** What Node says of a zone: the offset at first, and [second, offset] for each change until 2110. */
function changesOf(zone) {
  const changes = [], start = Temporal.Instant.from("1800-01-01T00:00Z").toZonedDateTimeISO(zone);
  for (let t = start.getTimeZoneTransition("next"); t !== null && t.epochMilliseconds / 1000 < from2110; t = t.getTimeZoneTransition("next")) changes.push([t.epochMilliseconds / 1000, t.offsetNanoseconds / 1e9]);
  return { first: start.offsetNanoseconds / 1e9, changes };
}
/** The changes that a rule such as CET-1CEST,M3.5.0,M10.5.0/3 makes in the years 1970 to 2109. */
function changesByRule(rule) {
  const m = /^(?:<[^>]+>|[A-Za-z]+)([-+\d:]+)(?:(?:<[^>]+>|[A-Za-z]+)([-+\d:]+)?,([^,]+),([^,]+))?$/.exec(rule);
  const time = (s) => { const [, sign, h, min, sec] = /^([-+]?)(\d+)(?::(\d+))?(?::(\d+))?$/.exec(s); return (sign === "-" ? -1 : 1) * (h * 3600 + (min ?? 0) * 60 + +(sec ?? 0)); };
  const standard = -time(m[1]);
  if (m[3] === undefined) return { standard, changes: [] };
  const summer = m[2] === undefined ? standard + 3600 : -time(m[2]);
  const inYear = (y, change) => {
    const [, month, week, weekday, at] = /^M(\d+)\.(\d)\.(\d)(?:\/(.+))?$/.exec(change), first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay(), last = new Date(Date.UTC(y, +month, 0)).getUTCDate();
    let day = 1 + (weekday - first + 7) % 7 + (week - 1) * 7;
    while (day > last) day -= 7;
    return Date.UTC(y, month - 1, day) / 1000 + (at === undefined ? 7200 : time(at));
  };
  const changes = [];
  for (let y = 1970; y < 2110; y++) changes.push([inYear(y, m[3]) - standard, summer], [inYear(y, m[4]) - summer, standard]);
  return { standard, changes: changes.sort((a, b) => a[0] - b[0]) };
}
const american = { __proto__: null, EST5EDT: "America/New_York", CST6CDT: "America/Chicago", MST7MDT: "America/Denver", PST8PDT: "America/Los_Angeles" };
function ruleOf(names) {
  for (const name of [american[names[0]] ?? names[0], ...names]) {
    try { return readFileSync(`/usr/share/zoneinfo/${name}`, "latin1").split("\n").at(-2); } catch { /* under another name */ }
  }
  throw new Error(`no file of the system for ${names[0]}`);
}
// (src/temporal_zone.blood counts on the first two names; the others are in order, as the locales of lib/internal/intl have them by their numbers: when there
// are new ones, tools/gen_intl.mjs has to run, too)
const rules = [""], titles = ["", "Greenwich Mean Time"];
const named = (name) => indexIn(titles, /^GMT[-+]/.test(name) ? "" : name);
/** What Node says of a zone from the first until the last time: [second, offset, number of the name, doubled, plus 1 in summer time] for each change of one of them, the same for each offset in the years to come, and the two names of Date. */
function eventsOf(zone, { first, changes }) {
  const format = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "long" });
  process.env.TZ = zone;
  const dateName = (t) => /\((.*)\)/.exec(new Date(t * 1000).toString())[1], start = -5e9, now = Date.UTC(2036, 0) / 1000; // (from 2038 on, ICU names some zones' summer time in winter)
  const times = new Set(changes.flatMap(([t]) => [t - 1, t])), offsets = new Map(changes), later = new Map();
  for (let t = start; t < now + year; t += 86400 * 15) times.add(t);
  // a Date knows two names
  const dateNames = new Set([start, ...changes.map(([t]) => t)].map(dateName)), summer = [/(?:Summer|Daylight) Time$|^Irish Standard/, /^GMT[-+]/].map((like) => [...dateNames].find((name) => like.test(name) && (dateNames.size === 2 || !name.startsWith("GMT")))).find(Boolean), standard = [...dateNames].find((name) => name !== summer);
  if (dateNames.size > 2 || (dateNames.size === 2 && summer === undefined)) throw new Error(`${zone}: ${[...dateNames]}`);
  // (before 1970 it calls times by the seasons of later years: there, what is ahead of the standard time of 1970 is summer time)
  const offsetAt = (t) => changes.findLast(([s]) => s <= t)?.[1] ?? first, normal = offsetAt([0, ...changes.map(([t]) => t)].find((t) => t >= 0 && dateName(t) !== summer) ?? 0);
  const stateAt = (t) => named(format.formatToParts(t * 1000).find((p) => p.type === "timeZoneName").value) * 2 + ((t < 0 && t >= changes[0]?.[0] ? offsetAt(t) > normal : dateName(t < 0 ? start : t) === summer) ? 1 : 0);
  const events = [];
  let offset = first, state = stateAt(start), before = start;
  const firstState = state;
  for (const t of [...times].sort((a, b) => a - b)) {
    if (t <= start || t >= from2110) continue;
    const next = offsets.get(t), now2 = t < now + year ? stateAt(t) : later.get(next ?? offset);
    if (next !== undefined) offset = next;
    if (next !== undefined || now2 !== state) {
      // a name may change between two of the times
      let since = t;
      if (next === undefined) { let low = before; while (since - low > 1) { const mid = Math.floor((low + since) / 2); if (stateAt(mid) === state) low = mid; else since = mid; } }
      events.push([since, offset, state = now2]);
    }
    if (t >= now) later.set(offset, state);
    before = t;
  }
  return { first, firstState, events, later, dateTitles: [standard ?? summer, summer ?? standard].map(named) };
}
const parts = [], known = new Map();
for (const ordered of [false, true]) {
  if (ordered) titles.splice(2, Infinity, ...titles.slice(2).sort());
  for (const [zone] of [...common, ...others]) known.set(zone, eventsOf(zone, changesOf(zone)));
}
for (const names of [...common, ...others]) {
  const zone = names[0], rule = zone === "UTC" ? "UTC0" : ruleOf(names), { standard, changes: ruled } = changesByRule(rule), { first, firstState, events, later, dateTitles } = known.get(zone);
  // the changes at the end that the rule makes too need no place
  let count = events.length, i = ruled.length;
  while (count > 0 && i > 0 && events[count - 1][0] === ruled[i - 1][0] && events[count - 1][1] === ruled[i - 1][1] && events[count - 1][2] === later.get(ruled[i - 1][1])) { count--; i--; }
  // up to there, the rule has to give what holds after the last change listed
  const stateAfter = (n) => (n === 0 ? [first, firstState] : events[n - 1].slice(1)), byRule = (n) => { const offset = (n === 0 ? undefined : ruled.findLast(([t]) => t <= events[n - 1][0]))?.[1] ?? standard; return [offset, later.get(offset)]; };
  const differs = (n) => `${byRule(n)}` !== `${stateAfter(n)}`;
  while (count < events.length && (count === 0 || differs(count) || ruled.some(([t]) => t > events[count - 1][0] && t < events[count][0]))) count++;
  const lasting = [...later].sort((a, b) => a[0] - b[0]).map(([, state]) => state), states = [];
  if ((ruled.length > 0 && events.length - count < 40) || differs(count)) throw new Error(`${zone}: ${rule} is not what Node says`);
  let times = "", before = 0;
  for (const [t, offset, state] of events.slice(0, count)) { times += (times === "" ? signed(t) : number(t - before)) + number(indexIn(states, signed(offset) + number(state))); before = t; }
  parts.push([lasting[0], lasting.at(-1), ...dateTitles, indexIn(rules, rule)].map(number).join("") + signed(first) + number(firstState) + number(states.length) + states.join("") + number(count) + times);
}
const size = (s) => s.replaceAll("\\\\", "\\").length;
let at = parts.length * 4, index = "", data = "";
const shared = new Map();
for (const part of parts) {
  if (!shared.has(part)) { shared.set(part, at); at += size(part); data += part; }
  const start = shared.get(part);
  index += digit(start & 63) + digit(start >> 6 & 63) + digit(start >> 12 & 63) + digit(start >> 18 & 63);
}
// ---------------------------------------------------------------- which zones a region has

const regions = [], letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
for (const a of letters) for (const b of letters) {
  const zones = new Intl.Locale(`und-${a}${b}`).getTimeZones();
  if (zones?.length > 0) regions.push(`${a}${b} ${zones.join(" ")}`);
}

const head = `/// Generated by tools/gen_zones.mjs from Node's tzdata ${process.versions.tz}. Do not edit.
namespace bode
`;
const write = (name, text) => writeFileSync(new URL(`../src/${name}.blood`, import.meta.url), `${head}\n${text}`);
write("zone_names", `pub const ZONE_NAMES: str = "${text(common)}|${text(others)}"\n/// The zones of each region.\npub const ZONE_REGIONS: str = "${regions.join(";")}"\n`);
write("zone_data", `pub const ZONE_RULES: str = "${rules.join("|")}"\npub const ZONE_TITLES: str = "${titles.join("|")}"\npub const ZONE_DATA: [u8; ${at}] = b"${index}${data}"\n`);
console.log(`${parts.length} zones, ${shared.size} different, ${at} bytes; ${rules.length} rules, ${titles.length} names, ${regions.length} regions`);
