// What stands in the brackets of a zone: which names are taken, and why others are not. V8 also takes `WIDER`, whose last character it does not look at; the standard does not.
const assert = require('assert');
const at = (zone) => `2024-02-29T12:34:56+05:30[${zone}]`;
const NAME = "Temporal error: Invalid IANA time zone character after '/'.", PART = "Temporal error: Expected time zone character after '/'.", LEAD = 'Temporal error: Invalid time zone leading character.';
for (const zone of ['Asia/Calcutta', 'A', '_', '.', '..', './a', 'a/..', 'a1', 'a+', 'a-1', '+05:30', 'abcdefghijklmnopqrstu']) {
  assert.strictEqual(String(Temporal.Instant.from(at(zone))), '2024-02-29T07:04:56Z', zone);
}
const refused = {
  [NAME]: ['Asia/Calcutta x', 'Asia Calcutta', 'A b', 'a b/c', 'a/b c', 'a:b', 'a,b', 'a\u2028'],
  [PART]: ['Asia/ Calcutta', 'A/ ', 'A//B', 'a/é'],
  [LEAD]: ['', ' Asia/Calcutta', '/A', '1a', 'é'],
  'Temporal error: Invalid annotation close character.': ['+05:30 ', '+05:30x'],
};
const WIDER = { [NAME]: ['Asia/Calcutta ', 'A ', 'UTC ', 'a!', 'a\n', 'a\0', 'aé'], [PART]: ['A/', 'a/1', 'a/-'] };
for (const texts of [refused, WIDER]) {
  for (const [message, zones] of Object.entries(texts)) {
    for (const zone of zones) {
      if (zone !== '') assert.throws(() => Temporal.Instant.from(at(zone)), { name: 'RangeError', message }, zone);
      for (const kind of ['Instant', 'PlainDate', 'PlainDateTime', 'PlainTime', 'ZonedDateTime']) assert.throws(() => Temporal[kind].from(at(zone)), RangeError, `${kind} ${zone}`);
      assert.throws(() => Temporal.PlainYearMonth.from(`2024-02[${zone}]`), RangeError);
      assert.throws(() => Temporal.Now.zonedDateTimeISO(at(zone)), RangeError);
    }
  }
}
