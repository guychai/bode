// path.win32.relative, which compares characters and not parts, so that some answers are odd: they are the same as Node's.
const { win32 } = require('path'), { createHash } = require('crypto');
for (const [a, b] of [['/a', '/ab'], ['/ab', '/a'], ['/a/', '\\ab\\c'], ['/a/b', '/a/bc'], ['/a/b', '/a/b/c'], ['/a/b/c', '/a'], ['C:\\a', 'C:\\ab'], ['C:\\', 'c:\\A\\b'], ['C:\\a\\b', 'c:\\'], ['C:\\a', 'D:\\a'],
  ['\\\\s\\t\\u', '\\\\s\\t\\v'], ['\\\\s\\t', '\\\\s\\tu\\v'], ['\\\\s\\t', '\\\\S\\T\\U'], ['C:\\İ\\a', 'C:\\İ\\b']]) console.log(a, b, JSON.stringify(win32.relative(a, b)));
let seed = 3;
const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const parts = ['a', 'ab', 'A', 'aB', 'abc', '', '..', '.', 'C:', 'c:', 'b', 'a b', 'İ'], roots = ['\\', '/', '\\\\', 'C:\\', 'c:/', 'D:\\', '\\\\srv\\sh\\', '\\\\srv\\s'];
const make = () => { let s = roots[next(roots.length)]; for (let i = next(5); i > 0; i--) s += parts[next(parts.length)] + (next(6) ? '\\' : ''); return s; };
const sum = createHash('sha1');
for (let i = 0; i < 20000; i++) { const a = make(), b = next(4) ? make() : a + make().slice(1); sum.update(win32.relative(a, b) + '\n'); }
console.log(sum.digest('hex'));
