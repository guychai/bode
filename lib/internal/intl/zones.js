'use strict';
// Time zones: their names, and their offsets as the system's zoneinfo files give them.
const shared = require('internal/intl/shared');

const root = '/usr/share/zoneinfo/';
let names, groups;
/** The known zones: lower case name -> canonical name. */
function known() {
  if (names === undefined) {
    names = new Map(shared.timeZones.split(' ').map((z) => [z.toLowerCase(), z]));
    for (const pair of shared.zoneLinks.split(' ')) { const [name, zone] = pair.split(':'); names.set(name.toLowerCase(), zone || name); }
    for (const z of ['utc', 'gmt', 'etc/utc', 'etc/gmt']) names.set(z, 'UTC');
  }
  return names;
}
/** The canonical name of a zone or of an offset such as +05:30; undefined for what is neither. */
function canonicalZone(name) {
  const m = /^([+-])([01]\d|2[0-3])(?::?([0-5]\d))?$/.exec(name);
  if (m) return `${m[1] === '-' && `${m[2]}${m[3] ?? ''}`.replace(/0/g, '') === '' ? '+' : m[1]}${m[2]}:${m[3] ?? '00'}`;
  return known().get(name.toLowerCase());
}
/** The name of the group a zone's names are kept under. */
function groupOf(zone) {
  if (groups === undefined) { groups = new Map(); for (const [g, zones] of Object.entries(shared.zoneGroups)) for (const z of zones.split(' ')) groups.set(z, g); groups.set('UTC', 'UTC'); }
  return groups.get(zone);
}

// ---- zoneinfo files (RFC 9636)

/** Reads the rule at the end of a file, such as "CET-1CEST,M3.5.0,M10.5.0/3". */
function rule(text) {
  const m = /^(<[^>]+>|[A-Za-z]+)([+-]?[\d:]+)(?:(<[^>]+>|[A-Za-z]+)([+-]?[\d:]+)?(?:,([^,]+),([^,]+))?)?$/.exec(text);
  if (m === null) return undefined;
  const seconds = (t) => { const [h, min = 0, s = 0] = t.replace(/^[+-]/, '').split(':').map(Number); return (t[0] === '-' ? -1 : 1) * (h * 3600 + min * 60 + s); };
  const standard = -seconds(m[2]);
  if (m[3] === undefined) return { standard };
  const change = (t) => { const [day, time = '2'] = t.split('/'); return { day, time: seconds(time) }; };
  return { standard, summer: m[4] === undefined ? standard + 3600 : -seconds(m[4]), start: change(m[5] ?? 'M3.2.0'), end: change(m[6] ?? 'M11.1.0') };
}
const DAY = 86400;
/** Seconds since 1970 of a change of a rule in some year, in local time. */
function changeIn(year, { day, time }) {
  const first = Date.UTC(year, 0, 1) / 1000;
  if (day[0] === 'J') { const n = +day.slice(1), leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1; return first + (n - 1 + (leap && n > 59 ? 1 : 0)) * DAY + time; }
  if (day[0] !== 'M') return first + day * DAY + time;
  const [month, week, weekday] = day.slice(1).split('.').map(Number), start = new Date(Date.UTC(year, month - 1, 1)), count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let d = 1 + ((weekday - start.getUTCDay() + 7) % 7) + (week - 1) * 7;
  while (d > count) d -= 7;
  return Date.UTC(year, month - 1, d) / 1000 + time;
}
function read(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), header = (at) => [20, 24, 28, 32, 36, 40].map((o) => view.getUint32(at + o)), size = ([isUt, isStd, leaps, times, types, chars], wide) => times * wide + times + types * 6 + chars + leaps * (wide + 4) + isStd + isUt;
  let at = 0, wide = 4, counts = header(0);
  if (bytes[4] >= 0x32) { at = 44 + size(counts, 4); wide = 8; counts = header(at); }
  const [, , , times, types] = counts, from = at + 44, changes = [], offsets = [];
  for (let i = 0; i < times; i++) changes.push(wide === 8 ? Number(view.getBigInt64(from + i * 8)) : view.getInt32(from + i * 4));
  const typeAt = from + times * wide, infoAt = typeAt + times, info = (i) => view.getInt32(infoAt + i * 6);
  for (let i = 0; i < times; i++) offsets.push(info(bytes[typeAt + i]));
  let end = '';
  if (wide === 8) for (let i = at + 44 + size(counts, 8) + 1; i < bytes.length && bytes[i] !== 10; i++) end += String.fromCharCode(bytes[i]);
  return { changes, offsets, first: types > 0 ? info(0) : 0, rule: rule(end) };
}
const files = new Map();
/** The names a zone's file may have: systems may have only the newer one of two. */
const american = { __proto__: null, EST5EDT: 'America/New_York', CST6CDT: 'America/Chicago', MST7MDT: 'America/Denver', PST8PDT: 'America/Los_Angeles' };
const namesOf = (zone) => [zone, american[zone] ?? zone, ...shared.zoneLinks.split(' ').filter((p) => p.endsWith(`:${zone}`) || p.startsWith(`${zone}:`)).map((p) => { const [a, b] = p.split(':'); return a === zone ? b : a; })];
/** Makes libc, and so Date, know the zone in TZ if it is one that the system has under another name only. */
function applyZone(name) {
  const file = name.replace(/^:/, ''), exists = (n) => sys.pathop(3, `${root}${n}`, 0, 0) === 0;
  if (!/^[A-Za-z][\w+-]*(?:\/[\w+/-]+)?$/.test(file) || /^[A-Z]{3,4}\d/.test(file) || exists(file)) return;
  const zone = canonicalZone(file), other = zone && namesOf(zone).find(exists);
  if (other) sys.path2(14, name, other);
}
function load(zone) {
  let data = files.get(zone);
  if (data === undefined) {
    const { readFile } = require('internal/intl/system');
    for (const name of namesOf(zone)) { try { data = read(readFile(root + name)); break; } catch { /* the next one */ } }
    files.set(zone, data ??= { changes: [], offsets: [], first: 0 });
  }
  return data;
}
/** Seconds a zone is ahead of UTC at a time in milliseconds. */
function offsetAt(zone, time) {
  if (zone === 'UTC') return 0;
  if (zone[0] === '+' || zone[0] === '-') return (zone[0] === '-' ? -60 : 60) * (zone.slice(1, 3) * 60 + +zone.slice(4));
  const z = load(zone), t = Math.floor(time / 1000), { changes } = z, last = changes.length - 1;
  if (last === -1 || t >= changes[last]) {
    const r = z.rule;
    if (r === undefined) return last === -1 ? z.first : z.offsets[last];
    if (r.summer === undefined) return r.standard;
    const year = new Date((t + r.standard) * 1000).getUTCFullYear(), start = changeIn(year, r.start) - r.standard, end = changeIn(year, r.end) - r.summer;
    return (start < end ? t >= start && t < end : t >= start || t < end) ? r.summer : r.standard;
  }
  if (t < changes[0]) return z.first;
  let low = 0, high = last;
  while (low < high) { const mid = (low + high + 1) >> 1; if (changes[mid] <= t) low = mid; else high = mid - 1; }
  return z.offsets[low];
}
/** Whether clocks are ahead of what they show in the other half of the year. */
function isSummer(zone, time) {
  const offset = offsetAt(zone, time), half = 182 * DAY * 1000;
  return offset > offsetAt(zone, time + half) || offset > offsetAt(zone, time - half);
}

let system;
/** The zone of the environment. */
function defaultZone() {
  const { TZ } = process.env;
  if (TZ !== undefined && TZ !== '') { const zone = canonicalZone(TZ.replace(/^:/, '').replace(root, '')); if (zone !== undefined) return zone; }
  if (system === undefined) {
    let name;
    try { name = require('internal/intl/system').readLink('/etc/localtime').split('zoneinfo/')[1]; } catch { /* no link */ }
    if (name === undefined) { try { name = String.fromCharCode(...require('internal/intl/system').readFile('/etc/timezone')).trim(); } catch { /* no file */ } }
    system = (name && canonicalZone(name)) ?? 'UTC';
  }
  return system;
}
/** The zones used in a region. */
function zonesOfRegion(region) {
  let text = '';
  try { text = Buffer.from(require('internal/intl/system').readFile(`${root}zone.tab`)).latin1Slice(); } catch { return []; }
  const found = new Set();
  for (const line of text.split('\n')) { const [code, , zone] = line.split('\t'); if (code === region && zone) found.add(canonicalZone(zone) ?? zone); }
  return [...found].sort();
}
module.exports = { applyZone, canonicalZone, groupOf, offsetAt, isSummer, defaultZone, zonesOfRegion };
