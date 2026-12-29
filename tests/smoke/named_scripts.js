// Scripts that a comment names: what stacks, call sites and vm.Script say of them.
const assert = require('assert'), vm = require('vm');
const sites = () => { const was = Error.prepareStackTrace; Error.prepareStackTrace = (e, s) => s; const s = new Error().stack; Error.prepareStackTrace = was; return s.slice(1); };
globalThis.look = () => { const [s] = sites().slice(1); return [s.getFileName(), s.getScriptNameOrSourceURL(), s.getEvalOrigin(), s.isEval(), `${s}`]; };
const text = '(function f() { return look(); })()\n//# sourceURL=named.js';
assert.deepStrictEqual(new vm.Script(text, { filename: 'z.js', lineOffset: 4 }).runInThisContext(), ['z.js', 'named.js', undefined, false, 'f (named.js:1:24)']);
assert.deepStrictEqual(eval(text), [undefined, 'named.js', 'named.js', true, 'f (named.js:1:24)']);
assert.deepStrictEqual((0, eval)(text), [undefined, 'named.js', 'named.js', true, 'f (named.js:1:24)']);
const [file, name, origin, isEval] = eval('look()');
assert.deepStrictEqual([file, name, isEval], [undefined, undefined, true]);
assert.match(origin, /^eval at <anonymous> \(.*named_scripts\.js:\d+:\d+\)$/);
assert.match((function q() { return eval('eval("look()")'); })()[2], /^eval at <anonymous> \(eval at q \(.*named_scripts\.js:\d+:\d+\)\)$/);
const failing = (code, options) => { try { new vm.Script(code, options).runInThisContext(); } catch (e) { return e.stack.split('\n'); } };
assert.strictEqual(failing('null.x\n//# sourceURL=named.js', { filename: 'z.js', lineOffset: 5 })[0], 'named.js:6');
assert.strictEqual(failing('let let\n//# sourceURL=named.js', { filename: 'z.js' })[0], 'named.js:1');

const map = (code) => new vm.Script(code).sourceMapURL;
assert.strictEqual(map('//# sourceMappingURL=a.map'), 'a.map');
assert.strictEqual(map('x = 1\n//@ sourceMappingURL=b.map\n//# sourceMappingURL=c.map \t\n'), 'c.map');
assert.strictEqual(map('//#\tsourceMappingURL=  d'), 'd');
for (const code of ['"//# sourceMappingURL=a"', '`\n//# sourceMappingURL=a\n`', '/*# sourceMappingURL=a */', '//# sourceMappingURL=a b', '//#  sourceMappingURL=a', '//# sourceMappingURL=a\n//# sourceMappingURL=', '1']) assert.strictEqual(map(code), undefined, code);
// whatever the program made of the methods of strings and regular expressions
RegExp.prototype.exec = String.prototype.matchAll = RegExp.prototype[Symbol.matchAll] = () => { throw new Error('no'); };
Object.defineProperty(RegExp.prototype, 'constructor', { value: 5 });
assert.strictEqual(map('//# sourceMappingURL=a.map'), 'a.map');
