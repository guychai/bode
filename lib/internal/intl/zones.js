'use strict';
// Time zones: their names, and their offsets, which the engine reads for Temporal and Intl (src/temporal_zone.blood).
const shared = require('internal/intl/shared');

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

/** Seconds a zone is ahead of UTC at a time in milliseconds. */
const offsetAt = (zone, time) => (zone === 'UTC' ? 0 : sys.temporal(3, numberOf(zone), Math.floor(time / 1000)));
/** Whether clocks are ahead of what they show in the other half of the year. */
function isSummer(zone, time) {
  const offset = offsetAt(zone, time), half = 182 * 864e5;
  return offset > offsetAt(zone, time + half) || offset > offsetAt(zone, time - half);
}

/** The zone of the environment. It has no name if TZ is none that ICU knows. */
function defaultZone() {
  const n = sys.temporal(4), name = sys.temporal(2, n);
  numbers.set(name, n);
  return name;
}
/** The zones used in a region. */
const zonesOfRegion = (region) => (sys.temporal(9).split(';').find((zones) => zones.startsWith(region)) ?? region).split(' ').slice(1);
module.exports = { allZones, canonicalZone, groupOf, offsetAt, isSummer, defaultZone, zonesOfRegion };
