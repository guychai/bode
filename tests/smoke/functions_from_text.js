// The constructors of all four kinds of functions make one function of their arguments, or refuse them. They never run a part of them, and
// where code from strings is not allowed they make nothing.
'use strict';
const assert = require('assert'), vm = require('vm'), { spawnSync } = require('child_process');
const kinds = [Function, (async () => {}).constructor, (function* () {}).constructor, (async function* () {}).constructor];
globalThis.ran = 0;
for (const F of kinds) {
  assert.strictEqual(typeof F('a', 'b = 1', 'return a'), 'function');
  assert.strictEqual(F('a //', 'return 1').length, 1);
  const refused = (args, message) => assert.throws(() => F(...args), { name: 'SyntaxError', message });
  refused(['}), (function () { ran++; })(), (function () {'], 'Single function literal required');
  refused(['}); ran++; (function () {'], 'Single function literal required');
  refused(['a) { }, function (', ''], 'Arg string terminates parameters early');
  refused(['a) { ran++; } //', ''], 'Arg string terminates parameters early');
  refused(['a b', ''], 'Arg string terminates parameters early');
  refused(['/*', '*/) {'], 'Unexpected end of arg string');
  refused(['a = (', ''], "Unexpected token ')'");
  refused(['...a, b', ''], 'Rest parameter must be last formal parameter');
}
assert.strictEqual(ran, 0);

const closed = vm.createContext({}, { codeGeneration: { strings: false } });
const makers = ['Function', '(async () => {}).constructor', '(function* () {}).constructor', '(async function* () {}).constructor', 'eval', '(0, eval)'];
for (const m of makers) {
  // (an error of the other context)
  assert.strictEqual(vm.runInContext(`try { ${m}('1'); 'made' } catch (e) { e.name + ': ' + e.message }`, closed), 'EvalError: Code generation from strings disallowed for this context');
}
const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-p', `[${makers}].map((f) => { try { f('1'); return 'made'; } catch (e) { return e.name; } }).join()`], { encoding: 'utf8' });
assert.strictEqual(r.stdout.trim(), makers.map(() => 'EvalError').join(), r.stderr);
