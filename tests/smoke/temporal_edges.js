// The first and the last month of what Temporal can express.
const t = (f) => { try { console.log(String(f())); } catch (e) { console.log(e.name); } };
for (const cal of ['iso8601', 'gregory', 'coptic', 'hebrew', 'persian', 'islamic-civil', 'indian']) {
  t(() => Temporal.PlainDate.from('-271821-04-19').withCalendar(cal).toPlainYearMonth());
  t(() => Temporal.PlainYearMonth.from(`-271821-04-20[u-ca=${cal}]`));
  t(() => Temporal.PlainDate.from('-271821-05-30').withCalendar(cal).toPlainYearMonth().subtract({ months: 1 }));
  t(() => Temporal.PlainDate.from('+275760-09-13').withCalendar(cal).toPlainYearMonth());
}
t(() => Temporal.PlainMonthDay.from({ calendar: 'gregory', year: 275760, month: 13, day: 25 }));
t(() => Temporal.PlainMonthDay.from({ calendar: 'gregory', year: 275761, month: 1, day: 2 }));
t(() => Temporal.PlainMonthDay.from({ calendar: 'gregory', year: -271821, month: 1, day: 2 }));
t(() => Temporal.PlainMonthDay.from({ calendar: 'gregory', year: -271822, month: 12, day: 2 }));
