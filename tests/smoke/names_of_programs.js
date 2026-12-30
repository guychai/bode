'use strict';
// What may stand in a name is what Unicode says: letters of all scripts and what goes on with them, but no signs, emoji or superscripts.
const assert = require('assert');
const works = (code) => { try { new Function(code); return true; } catch (e) { assert.strictEqual(e.name, 'SyntaxError'); assert.match(e.message, /^Invalid or unexpected token$/); return false; } };
for (const name of ['é', 'ª', 'Ω', 'ж', 'あ', 'ア', '名', '한', '𠮷', 'א', 'अ', '℘', '℮', 'ⅷ', 'a·', 'a١', 'aे', 'ȟ', 'Ԯ', 'x\u200d', 'x\u200c', 'ﬁ', '\\u{20BB7}', 'ᢅ']) assert.ok(works(`var ${name} = 1; return ${name}`), name);
for (const name of ['€', 'é€', 'a€', '😀', 'a😀', '·', '×', 'a²', '½', '\u200dx', 'a\u2010b', '™', '。', '\u0378', '⁀a']) assert.ok(!works(`var ${name} = 1`), name);
assert.strictEqual(eval('var 𠮷野 = 2, d = { ﾊ: 3 }; 𠮷野 + d.ﾊ'), 5);
assert.strictEqual(new Function('a\u00a0=\u3000 4;\u2028return a')(), 4); // spaces are none
assert.throws(() => eval('class A { #€ }'), SyntaxError);
assert.match('a\u{1F600}', new RegExp('(?<ñ>a)'));
assert.throws(() => new RegExp('(?<€>a)'), SyntaxError);
console.log('ok');
