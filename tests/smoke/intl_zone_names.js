'use strict';
// What the time of a place is called, in summer, in winter and whatever the season; what it gives is what Node.js gives.
const { spawnSync } = require('child_process');
const times = [Date.UTC(2024, 0, 5), Date.UTC(2024, 6, 5), Date.UTC(1995, 6, 5), Date.UTC(1969, 6, 5)];
const show = (locale, timeZone, style) => { const f = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style }); console.log(locale, timeZone, style, times.map((t) => f.formatToParts(t).find((p) => p.type === 'timeZoneName').value).join(' | ')); };
const zones = ['America/Los_Angeles', 'America/Adak', 'Pacific/Honolulu', 'America/Phoenix', 'America/Coyhaique', 'America/Regina', 'Africa/Addis_Ababa', 'Africa/Algiers', 'Africa/Cairo', 'Africa/Casablanca', 'Africa/Windhoek', 'Africa/Malabo', 'Africa/Khartoum', 'Antarctica/Troll', 'Asia/Amman',
  'Asia/Bishkek', 'Asia/Calcutta', 'Asia/Shanghai', 'Asia/Urumqi', 'Australia/Adelaide', 'Europe/Dublin', 'Europe/Istanbul', 'Europe/Jersey', 'Europe/London', 'Europe/Paris', 'Europe/Moscow', 'Europe/Busingen', 'UTC', 'Etc/GMT', 'Etc/Greenwich', 'Etc/GMT+5', '+05:30', '+00:00'];
for (const locale of ['en', 'de']) for (const style of ['short', 'long', 'shortGeneric', 'longGeneric']) for (const zone of zones) show(locale, zone, style);
for (const locale of ['en-GB', 'en-AU', 'en-CA', 'en-NA', 'es-MX', 'fr', 'ja', 'zh-Hant', 'sr-Cyrl-ME', 'ar', 'fa']) for (const style of ['short', 'longGeneric', 'shortGeneric']) for (const zone of ['America/Los_Angeles', 'Africa/Lagos', 'Africa/Addis_Ababa', 'Asia/Tokyo', 'America/Mexico_City', 'Europe/Kiev']) show(locale, zone, style);
// a Date says it in the language of the system
for (const [language, TZ] of [['de_DE.UTF-8', 'America/New_York'], ['fr_FR.UTF-8', 'Europe/Dublin'], ['ja_JP.UTF-8', 'Asia/Tokyo'], ['de_DE.UTF-8', 'UTC'], ['de_DE.UTF-8', 'Asia/Tehran']]) {
  const { stdout } = spawnSync(process.execPath, ['-e', 'for (const t of [0, 1704412800000, 1720137600000, -1e12]) console.log(`${new Date(t)}`)'], { env: { ...process.env, LC_ALL: language, TZ } });
  process.stdout.write(`${language} ${TZ}\n${stdout}`);
}
// Britain and Ireland had one time all year then, which has no name
for (const zone of ['Europe/London', 'Europe/Dublin']) for (const style of ['long', 'longGeneric']) console.log(zone, new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: style }).format(Date.UTC(1970, 5, 1)));
for (const [locale, zone, t] of [['ps-AF', 'America/Dawson', 126822000000], ['ms-ID', 'Asia/Barnaul', 796356000000], ['en', 'Europe/Warsaw', 213033000000]]) for (const style of ['long', 'longGeneric']) console.log(locale, zone, new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: style }).format(t));
// the hour before the clocks go back comes twice; Montenegro has its names and symbols from Serbian in Latin letters
for (const zone of ['Europe/Tirane', 'Europe/Paris', 'America/Detroit']) for (const m of [-61, -60, -1, 0]) console.log(zone, m, new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longGeneric' }).format((zone[0] === 'E' ? Date.UTC(2043, 9, 25, 1) : Date.UTC(2024, 10, 3, 6)) + m * 6e4));
