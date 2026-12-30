'use strict';
// Time zones as Node has them, which brings its own: when clocks change, what the time is called, and which zone the environment says. The numbers in
// time_zones.txt are Node's.
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const digest = (lines) => createHash('sha1').update(lines.join('\n')).digest('hex').slice(0, 12);
const areas = new Map();
for (const timeZone of Intl.supportedValuesOf('timeZone')) {
  const area = timeZone.slice(0, timeZone.indexOf('/') + 2), lines = areas.get(area) ?? areas.set(area, []).get(area);
  // each change of the clocks until 2037 (ICU mixes up names after that), and without names until the last year that Date knows
  let at = Temporal.Instant.from('1850-01-01T00:00Z').toZonedDateTimeISO(timeZone);
  const times = [at.epochMilliseconds], late = new Intl.DateTimeFormat('en', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
  for (const t of [2.2e12, 2.215e12, 4e12, 4.015e12, 8.64e15 - 16e9, 8.64e15]) lines.push(late.format(t));
  while ((at = at.getTimeZoneTransition('next')) !== null && at.year < 2037) times.push(at.epochMilliseconds, at.epochMilliseconds - 1);
  const [en, de] = ['en', 'de'].map((l) => new Intl.DateTimeFormat(l, { timeZone, timeZoneName: 'long', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  for (const t of times) lines.push(`${timeZone} ${t} ${en.format(t)} ${de.format(t)}`);
}
for (const [area, lines] of areas) console.log(area, lines.length, digest(lines));
const regions = [];
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') regions.push(new Intl.Locale(`und-${a}${b}`).getTimeZones()?.join());
console.log(digest(regions));

// the zone of the environment, for Date, Intl and Temporal
const program = `const d = new Date(0); console.log([d.toString().slice(16), new Date(2024, 6, 1).getTimezoneOffset(), Intl.DateTimeFormat().resolvedOptions().timeZone, d.toLocaleTimeString('en', { timeZoneName: 'long' }), Temporal.Now.timeZoneId()].join('; '))`;
const under = (TZ) => { const env = { ...process.env, TZ }; if (TZ === undefined) delete env.TZ; return execFileSync(process.execPath, ['-e', program], { encoding: 'utf8', env }).trim(); };
for (const TZ of ['UTC', 'GMT', 'Europe/Paris', ':Europe/Paris', 'posix/Europe/Paris', 'Asia/Calcutta', 'US/Pacific', 'EST5EDT', 'Etc/GMT+5', '', 'Nonsense', 'europe/paris', 'Foo/Bar', 'XYZ3', 'JST-9']) console.log(`${TZ}: ${under(TZ)}`);
// what cannot be a name counts as nothing
for (const TZ of ['CET-1CEST,M3.5.0,M10.5.0/3', '<+03>-3', 'CET-1CEST']) assert.strictEqual(under(TZ), under(undefined));

// it may change while the program runs, and days on which clocks are set are not the same everywhere
const look = () => [new Date(2024, 2, 31, 2, 30), new Date(2024, 9, 27, 2, 30), new Date(2024, 2, 10, 2, 30), new Date(2024, 10, 3, 1, 30), new Date('2011-12-30T12:00'), new Date(-1e13), new Date(8.64e15), new Date(1e13)].map((d) => `${d.getTime()} ${d}`).join('\n');
for (const TZ of ['Europe/Berlin', 'America/New_York', 'Pacific/Apia', 'Australia/Lord_Howe', 'Africa/Casablanca']) { process.env.TZ = TZ; console.log(look()); }
