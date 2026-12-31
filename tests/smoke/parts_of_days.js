'use strict';
// The getters of dates, cold and in machine code, which remembers one day: other days, days on which clocks are set, no dates, and another zone from one call to the next.
const assert = require('node:assert');
const names = ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds'];
const read = (d) => [d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds(), d.getTimezoneOffset()];
const readUTC = (d) => [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCDay(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()];
// what they must be: days counted one by one from 1970, and the offset of each zone as the test knows it
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function expected(t) {
  let day = Math.floor(t / 864e5), y = 1970;
  const ms = t - day * 864e5, wday = (((day + 4) % 7) + 7) % 7;
  while (day < 0) day += leap(--y) ? 366 : 365;
  while (day >= (leap(y) ? 366 : 365)) day -= leap(y++) ? 366 : 365;
  let m = 0;
  for (const n of [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]) { if (day < n) break; day -= n; m++; }
  return [y, m, day + 1, wday, Math.floor(ms / 36e5), Math.floor(ms / 6e4) % 60, Math.floor(ms / 1e3) % 60, ms % 1000];
}
const spring = Date.UTC(2024, 2, 31, 1), autumn = Date.UTC(2024, 9, 27, 1);
const zones = {
  'UTC': () => 0,
  'Europe/Berlin': (t) => (t >= spring && t < autumn ? 120 : 60), // (in 2024)
  'Asia/Kolkata': () => 330,
  'America/Phoenix': () => -420,
};
const times = [];
for (const t of [spring, autumn, Date.UTC(2024, 1, 29), Date.UTC(2024, 11, 31, 23, 59, 59, 999), Date.UTC(2024, 0, 1)]) {
  for (const by of [-864e5, -72e5, -36e5, -1, 0, 1, 999, 36e5 - 1, 36e5, 72e5, 80e6, 864e5]) if (new Date(t + by).getUTCFullYear() === 2024) times.push(t + by);
}
for (const [zone, offset] of Object.entries(zones)) {
  process.env.TZ = zone;
  for (let round = 0; round < 40; round++) {
    for (const t of times) {
      const d = new Date(t), minutes = offset(t);
      assert.deepStrictEqual(read(d), [...expected(t + minutes * 6e4), -minutes + 0], `${zone} ${t}`);
      assert.deepStrictEqual(readUTC(d), expected(t));
    }
  }
}
// far away, and none at all
for (let i = 0; i < 300; i++) {
  for (const t of [-1, -864e5, -62135596800000, -8.64e15, 8.64e15, 253402300800000, -1e12 - 0.5]) assert.deepStrictEqual(readUTC(new Date(t)), expected(Math.trunc(t)));
  assert.deepStrictEqual(read(new Date(NaN)), Array(9).fill(NaN));
  assert.deepStrictEqual(readUTC(new Date(NaN)), Array(8).fill(NaN));
}
// the same object with another time, and the zone changed while the code is warm
const d = new Date(Date.UTC(2024, 5, 1, 12));
const hour = (x) => x.getHours();
for (let i = 0; i < 3000; i++) {
  process.env.TZ = i % 3 ? 'Asia/Kolkata' : 'UTC';
  d.setTime(Date.UTC(2024, 5, 1 + (i % 2), 12));
  assert.strictEqual(hour(d), i % 3 ? 17 : 12);
  assert.strictEqual(d.getDate(), 1 + (i % 2));
}
// a class of its own, a method that was replaced, and what is no date
class Mine extends Date { getMinutes() { return 'mine'; } }
const minutes = (x) => x.getMinutes(), seconds = (x) => x.getSeconds();
for (let i = 0; i < 300; i++) { assert.strictEqual(minutes(new Date(i * 6e4)), (30 + i) % 60); assert.strictEqual(seconds(new Mine(i * 1e3)), i % 60); }
assert.strictEqual(minutes(new Mine(5)), 'mine');
assert.throws(() => seconds({ __proto__: Date.prototype }), { name: 'TypeError', message: 'this is not a Date object.' });
assert.throws(() => seconds(Object.create(new Date())), TypeError);
const old = Date.prototype.getSeconds;
Date.prototype.getSeconds = () => 'changed';
assert.strictEqual(seconds(new Date(5e3)), 'changed');
Date.prototype.getSeconds = old;
assert.strictEqual(seconds(new Date(5e3)), 5);
assert.strictEqual(names.every((n) => Date.prototype['get' + n].length === 0), true);
console.log('ok');
