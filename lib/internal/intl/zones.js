'use strict';
// Time zones: their names, and their offsets, which the engine reads for Temporal and Intl (src/temporal_zone.blood).
const shared = require('internal/intl/shared');

const root = '/usr/share/zoneinfo/';
const numbers = new Map();
/** The number the engine has for a zone; undefined for unknown names. */
function numberOf(zone) {
  let n = numbers.get(zone);
  if (n === undefined && (n = sys.temporal(1, zone)) !== undefined) numbers.set(zone, n);
  return n;
}
/** The canonical name of a zone or of an offset such as +05:30; undefined for what is neither. */
function canonicalZone(name) {
  if (/^[+-]/.test(name) && !/^[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?$/.test(name)) return undefined;
  const n = numberOf(name);
  return n === undefined ? undefined : sys.temporal(2, n);
}
let groups;
/** The name of the group a zone's names are kept under. */
function groupOf(zone) {
  if (groups === undefined) { groups = new Map(); for (const [g, zones] of Object.entries(shared.zoneGroups)) for (const z of zones.split(' ')) groups.set(z, g); groups.set('UTC', 'UTC').set('+00:00', groups.get('Africa/Abidjan')); }
  return groups.get(zone);
}
/** The canonical names, without those of offsets and of the American rules. */
const allZones = () => sys.temporal(5).split('|')[0].split(';').filter(Boolean).map((z) => z.split(' ')[0]).sort();

/** The names a zone's file may have: systems may have only the newer one of two. */
const american = { __proto__: null, EST5EDT: 'America/New_York', CST6CDT: 'America/Chicago', MST7MDT: 'America/Denver', PST8PDT: 'America/Los_Angeles' };
const namesOf = (zone) => [american[zone] ?? zone, ...(sys.temporal(5).split(/[;|]/).find((names) => names.split(' ')[0] === zone) ?? '').split(' ')];
/** Makes libc, and so Date, know the zone in TZ if it is one that the system has under another name only. */
function applyZone(name) {
  const file = name.replace(/^:/, ''), exists = (n) => n !== '' && sys.pathop(3, `${root}${n}`, 0, 0) === 0;
  if (!/^[A-Za-z][\w+-]*(?:\/[\w+/-]+)?$/.test(file) || /^[A-Z]{3,4}\d/.test(file) || exists(file)) return;
  const zone = canonicalZone(file), other = zone && namesOf(zone).find(exists);
  if (other) sys.path2(14, name, other);
}
/** Seconds a zone is ahead of UTC at a time in milliseconds. */
const offsetAt = (zone, time) => (zone === 'UTC' ? 0 : sys.temporal(3, numberOf(zone), Math.floor(time / 1000)));
/** Whether clocks are ahead of what they show in the other half of the year. */
function isSummer(zone, time) {
  const offset = offsetAt(zone, time), half = 182 * 864e5;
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
module.exports = { allZones, applyZone, canonicalZone, groupOf, offsetAt, isSummer, defaultZone, zonesOfRegion };
