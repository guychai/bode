'use strict';
// Time zones: their names, and their offsets, which the engine reads for Temporal and Intl (src/temporal_zone.blood).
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
/** The canonical names, without those of offsets and of the American rules. */
const allZones = () => sys.temporal(5).split('|')[0].split(';').filter(Boolean).map((z) => z.split(' ')[0]).sort();

/** Seconds a zone is ahead of UTC at a time in milliseconds. */
const offsetAt = (zone, time) => (zone === 'UTC' ? 0 : sys.temporal(3, numberOf(zone), Math.floor(time / 1000)));
/** The number of the name that a zone's time has in English (ZONE_TITLES in src/zone_data.blood), 0 for none; the zone by the name that was given, undefined for that of the environment. */
const titleAt = (zone, time) => sys.temporal(10, zone === undefined ? undefined : numberOf(zone), Math.floor(time / 1000)) >> 1;
/** 1 if a zone has summer time, plus 2 if it had it until less than 184 days ago or will have it in less than that, plus 4 if it has a time without a name. */
const summerAt = (zone, time) => sys.temporal(11, numberOf(zone), Math.floor(time / 1000));
let hereNumber, hereZone;
/** The zone of the environment. It has no name if TZ is none that ICU knows. */
function defaultZone() {
  const n = sys.temporal(4);
  if (n === hereNumber) return hereZone;
  const name = sys.temporal(2, n);
  numbers.set(name, n);
  hereNumber = n;
  return hereZone = sys.temporal(2, n, true) === 'GMT' ? '+00:00' : name; // (so ICU reads the name)
}
/** The zones used in a region. */
const zonesOfRegion = (region) => (sys.temporal(9).split(';').find((zones) => zones.startsWith(region)) ?? region).split(' ').slice(1);
// ---- what the languages call the times of places, as ICU's TimeZoneNames and TimeZoneGenericNames find it

let places;
const languages = new Map();
/** What a language's bundle says itself: { region, fallback, cities, names }. */
function namesIn(bundle) {
  const { languageOf, unpack } = require('internal/intl/chains'), language = languageOf(bundle);
  let all = languages.get(language);
  if (all === undefined) { const data = require(`internal/intl/zones/${language}`); languages.set(language, all = typeof data === 'string' ? unpack(data) : data); }
  return all[bundle];
}
/** The first that a chain of bundles has, or an empty text. */
function find(chain, get) {
  for (const bundle of chain) { const all = namesIn(bundle), v = all && get(all); if (v !== undefined) return v; }
  return '';
}
const nameOf = (chain, id, kind) => find(chain, (all) => all.names?.[id]?.[kind]);
const cityOf = (chain, id) => find(chain, (all) => all.cities?.[id]) || (id.startsWith('Etc/') ? '' : id.slice(id.lastIndexOf('/') + 1).replaceAll('_', ' '));
/**
 * Which names a zone has at a time: { id: its own ones, group: those that it has in common with others }. Zones of Greenwich are other names of UTC, and yet
 * their time has another name, as that of an offset of 0 has.
 */
function namedAt(zone, name, time) {
  places ??= require('internal/intl/chains').unpack(require('internal/intl/places'));
  if (name === 'UTC' || /^[-+]/.test(name)) {
    const title = titleAt(zone, time);
    return { id: name === 'UTC' && title > 1 ? 'Etc/UTC' : '', group: title === 1 && time >= 0 ? 'GMT' : undefined };
  }
  const groups = places.zones[name]?.slice(2) ?? [], minute = time / 6e4;
  return { id: name, group: minute < 0 ? undefined : typeof groups[0] === 'string' ? groups[0] : groups.find(([, from = 0, to = Infinity]) => minute >= from && minute < to)?.[0] };
}
/** The name for standard or summer time; an empty text if a zone has none. */
function specificName(chain, { id, group }, long, summer) {
  const kind = `${long ? 'l' : 's'}${summer ? 'd' : 's'}`;
  return nameOf(chain, id, kind) || (group === undefined ? '' : nameOf(chain, group, kind));
}
/** The name for the time of a zone: `zone` as it was asked for (undefined for that of the environment), `name` what it is called in full. */
function zoneNameAt(chain, zone, name, time, long) {
  const named = namedAt(zone, name, time), season = summerAt(name, time);
  // (time without a name in English is summer time if standard time would have one)
  return specificName(chain, named, long, (season & 4) === 0 ? (season & 1) === 1 : named.group !== undefined && nameOf(chain, named.group, 'ls') !== '');
}
/** The same for the environment's zone as it is these days, which is what a Date says of any time. */
const hereName = (chain, name, summer) => specificName(chain, namedAt(undefined, name, Date.now()), true, summer);
const fill = (pattern, first, second) => pattern.replace(/\{([01])\}/g, (_, n) => (n === '0' ? first : second));
/**
 * Whether the clocks where a name belongs to go as those of a zone. ICU asks what holds there when the clocks show what they show in the zone. A time that they show
 * twice, or never, is one of standard time.
 */
function isLike(main, name, time, summer) {
  const offset = offsetAt(name, time), before = offsetAt(main, time - 108e5), after = offsetAt(main, time + 108e5);
  let at = time;
  if (before !== after) {
    const holds = (o) => offsetAt(main, time + (offset - o) * 1e3) === o, old = holds(before);
    at += (old === holds(after) ? before < after : old) ? -108e5 : 108e5;
  }
  return offsetAt(main, at) === offset && (summerAt(main, at) & 1) === summer;
}
/** The name whatever the time of the year. `region` is that of the program's locale, and `countryName` gives the names of countries. */
function genericName(chain, zone, name, time, long, region, countryName) {
  const named = namedAt(zone, name, time), { id, group } = named, kind = long ? 'lg' : 'sg', own = nameOf(chain, id, kind);
  if (own !== '' || id === '') return own || zoneNameAt(chain, zone, name, time, long); // (an offset has no city that its time could be called by)
  const [country, isOnly] = places.zones[id] ?? ['', 0];
  if (group !== undefined) {
    const common = nameOf(chain, group, kind), summer = summerAt(name, time);
    if (summer === 0) { const standard = specificName(chain, named, long, false); if (standard !== '' && standard.toLowerCase() !== common.toLowerCase()) return standard; }
    if (common !== '') {
      const golden = places.golden[group], main = golden?.[region] ?? golden?.['001'];
      // another time than where the name belongs to
      if (main === undefined || main === id || isLike(main, name, time, summer & 1)) return common;
      return fill(find(chain, (all) => all.fallback) || '{1} ({0})', country !== '' && (golden[country] ?? golden['001']) === id ? countryName(country) : cityOf(chain, id) || id, common);
    }
  }
  return country === '' ? '' : fill(find(chain, (all) => all.region) || '{0}', isOnly ? countryName(country) : cityOf(chain, id));
}
module.exports = { allZones, canonicalZone, zoneNameAt, hereName, genericName, offsetAt, defaultZone, zonesOfRegion };
