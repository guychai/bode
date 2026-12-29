// Lines of a source text end where the language says: at \n, \r\n, \r, U+2028 and U+2029.
const { equal } = require('assert'), vm = require('vm');
const place = (code, name = 'x.js') => { try { vm.runInThisContext(code, name); } catch (e) { return e.stack; } };
const at = (stack) => /x\.js:(\d+:\d+)/.exec(stack.slice(stack.indexOf('\n    at')))[1];
for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
  equal(at(place(`var ok = 1${end}${end}  throw new Error("q")${end}`)), '3:9', JSON.stringify(end));
  equal(place(`var ok = 1${end}const a${end}let b`).split('\n').slice(0, 3).join('|'), 'x.js:2|const a|      ^', JSON.stringify(end));
}
equal(at(place('1;\r\n\r2;\n\r\u2028\r\nnull.x')), '7:6');
equal(at(place('"é\u{1F600}"; null.x')), '1:13');
