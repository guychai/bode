// In unicode mode a match does not begin with the second half of a surrogate pair, in machine code either (compiled after 60 searches).
'use strict';
const assert = require('node:assert');
for (const [re, text, found] of [
  [/\ude001{1,8}2/iu, '😀1212', null], [/\ude001{1,8}2/iu, '😀\ude0012', 2], [/[\udc00-\udfff1]/u, '😀😀1', 4], [/a|[\udc00-\udfff1]/v, '😀\ude00', 2],
  [/(?:\ude00|1)+?/u, '\ud83d\ud83d\ude001', 3], [/\ude001{1,8}2/i, '😀1212', 1],
]) for (let i = 0; i < 200; i++) assert.strictEqual(re.exec(text)?.index ?? null, found, `${re} in search ${i}`);
console.log('ok');
