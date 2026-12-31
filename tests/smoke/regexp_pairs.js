// In unicode mode a match does not begin with the second half of a surrogate pair, in machine code either (compiled after 60 searches).
'use strict';
const assert = require('node:assert');
for (const [re, text, found] of [
  [/\ude001{1,8}2/iu, '😀1212', null], [/\ude001{1,8}2/iu, '😀\ude0012', 2], [/[\udc00-\udfff1]/u, '😀😀1', 4], [/a|[\udc00-\udfff1]/v, '😀\ude00', 2],
  [/(?:\ude00|1)+?/u, '\ud83d\ud83d\ude001', 3], [/\ude001{1,8}2/i, '😀1212', 1],
]) for (let i = 0; i < 200; i++) assert.strictEqual(re.exec(text)?.index ?? null, found, `${re} in search ${i}`);
// Nor does a backreference end between the halves, whether it took something or nothing; a lookahead that finds nothing may still stand there.
for (const [re, text, found] of [
  [/(\ud83d)\1/gu, 'a\ud83d😀\ud83d\ud83d', [4]], [/(\ud83d)\1/gi, 'a\ud83d😀\ud83d\ud83d', [1, 4]], [/(?<=\1(\ude00))/gv, '😀\ude00\ude00', [4]],
  [/(\ud83d)\1/gv, 'a\ud83d😀\ud83d\ud83d', [4]], [/(\ud83d)\1/giu, 'a\ud83d😀\ud83d\ud83d', [4]], [/(?<half>\ud83d)\k<half>/giv, 'a\ud83d😀\ud83d\ud83d', [4]],
  [/(?<=\1(\ude00))/giu, '😀\ude00\ude00', [4]], [/(?<=(?<n>)\k<n>)(?!😀)/gu, 'a😀b', [0, 3, 4]], [/(?<=\1())(?!😀)/giv, 'a😀b', [0, 3, 4]], [/(?:(x)|)\1(?!😀)/gv, 'a😀b', [0, 3, 4]],
  [/()\1(?!😀)/gu, 'a😀b', [0, 3, 4]], [/(?<n>)\k<n>(?!😀)/giv, 'a😀b', [0, 3, 4]], [/(?!\1())(?!😀)/gu, 'a😀b', [2]], [/(?!😀)/gu, 'a😀b', [0, 2, 3, 4]],
]) for (let i = 0; i < 200; i++) assert.deepStrictEqual([...text.matchAll(re)].map((m) => m.index), found, `${re} in search ${i}`);
assert.deepStrictEqual('σ😀'.split(/(a){0}\1(?!\u{1f600})/u), ['σ😀']);
console.log('ok');
