// the time zone changes while hot code asks for parts of dates: before and after 1970
const names = ['getDay', 'getDate', 'getMonth', 'getFullYear', 'getHours', 'getMinutes', 'getTimezoneOffset'];
const zones = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland', 'Europe/Berlin'];
const fs = names.map((n) => new Function('d', `let r; for (let i = 0; i < 3; i++) r = d.${n}(); return r;`));
for (const t of [Date.UTC(1902, 1, 1, 3), Date.UTC(1969, 11, 31, 22), -1, 0, Date.UTC(2020, 5, 30, 23, 30)]) {
  const d = new Date(t); let s = '';
  process.env.TZ = 'UTC';
  for (let i = 0; i < 3000; i++) for (const f of fs) f(d);
  for (const z of zones.concat(zones)) { process.env.TZ = z; s += fs.map((f) => f(d)).join() + ' '; }
  console.log(t, s);
}
