'use strict';
// Texts and stacks of errors as programs print them: where a text went wrong, which errors name their code in the stack, what goes with them.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const v8 = require('node:v8');
const vm = require('node:vm');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-errors-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
const file = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return name; };
const head = (f) => { try { f(); } catch (e) { return e.stack.split('\n    at ')[0].split('\n').at(-1); } return undefined; };

// a file that ends too soon says so at its own end, and names no line of the wrapper around it
for (const [i, [text, line]] of [['function f() {\n  return 1;\n', 3], ['foo(1,\n2', 2], ['const a = {', 1], ['if (1) {\n}\nx = [1,', 3]].entries()) {
  const r = run(file(`short${i}.cjs`, text));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, new RegExp(`short${i}\\.cjs:${line}\n`), r.stderr);
  assert.ok(/SyntaxError: (Unexpected end of input|missing \) after argument list)/.test(r.stderr), r.stderr);
}
assert.strictEqual(head(() => vm.compileFunction('if (1) {')), 'SyntaxError: Unexpected end of input');
assert.ok(run('short0.cjs').stderr.startsWith(path.join(fs.realpathSync(dir), 'short0.cjs')), 'nothing before the place');
// one brace too many is shown where it stands
assert.match(run(file('brace.cjs', 'function a() { } }\nmodule.exports = {};\n')).stderr, /brace\.cjs:1\nfunction a\(\) \{ \} \}\n {17}\^\n\nSyntaxError: Unexpected token '\}'\n/);
assert.strictEqual(head(() => vm.compileFunction('} {')), "SyntaxError: Unexpected token '}'");

// code of `eval` and JSON that is wrong is shown, as nothing else would tell where to look
assert.match(run('-e', 'JSON.parse(\'{"a":1,}\')').stderr, /^<anonymous_script>:1\n\{"a":1,\}\n +\^\n/);
// lines that end in \r, and a text that ends in one
for (const [text, message] of [['\r', 'Unexpected end of JSON input'], ['[1,\r\n', 'Unexpected end of JSON input'], ['{\r', "Expected property name or '}' in JSON at position 2 (line 2 column 1)"],
  ['{"a"\r:1,\r', 'Expected double-quoted property name in JSON at position 9 (line 3 column 1)']]) assert.throws(() => JSON.parse(text), { name: 'SyntaxError', message });
assert.match(run(file('ev.cjs', 'eval("let a = ;")')).stderr, /^<anonymous_script>:1\nlet a = ;\n {8}\^\n/);

// errors that Node throws natively do not name their code in the stack, though they have it
assert.strictEqual(head(() => new vm.Script('for (;;);').runInThisContext({ timeout: 5 })), 'Error: Script execution timed out after 5ms');
assert.strictEqual(head(() => process.dlopen({})), 'TypeError: process.dlopen needs at least 2 arguments');
assert.strictEqual(head(() => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from([255]))), 'TypeError: The encoded data was not valid for encoding utf-8');
for (const bytes of [[], [1, 2], [255], [255, 16, 48], [255, 143]]) {
  assert.strictEqual(head(() => v8.deserialize(Buffer.from(bytes))), 'Error: Unable to deserialize cloned data due to invalid or unsupported version.');
}
assert.throws(() => process.on('SIGKILL', () => {}), { code: 'EINVAL', syscall: 'uv_signal_start', message: 'uv_signal_start EINVAL' });

// methods of a class with another `this`
const on = (o, f, ...a) => head(() => Reflect.apply(f, o, a));
const getter = (o, k) => Object.getOwnPropertyDescriptor(o, k).get;
const cases = [
  [on({}, RegExp.prototype.exec), 'Method RegExp.prototype.exec called on incompatible receiver #<Object>'],
  [on(1, RegExp.prototype[Symbol.match]), 'Method RegExp.prototype.@@match called on incompatible receiver 1'],
  [on({}, getter(RegExp.prototype, 'global')), 'RegExp.prototype.global getter called on non-RegExp object'],
  [on({}, getter(DataView.prototype, 'buffer')), 'Method get DataView.prototype.buffer called on incompatible receiver #<Object>'],
  [on([], DataView.prototype.getInt8), 'Method DataView.prototype.getInt8 called on incompatible receiver [object Array]'],
  [on({}, Date.prototype.toISOString), 'Method Date.prototype.toISOString called on incompatible receiver #<Object>'],
  [on(1, Date.prototype.toLocaleDateString), 'Method Date.prototype.toLocaleDateString called on incompatible receiver 1'],
  [on([], Date.prototype.toTemporalInstant), 'Method Date.prototype.toTemporalInstant called on incompatible receiver [object Array]'],
  [on(1, Date.prototype[Symbol.toPrimitive]), 'Method Date.prototype [ @@toPrimitive ] called on incompatible receiver 1'],
  [on(null, Array.prototype.every), 'Array.prototype.every called on null or undefined'],
  [on(undefined, Array.prototype.concat), 'Array.prototype.concat called on null or undefined'],
  [on([1], Array.prototype.flatMap), 'undefined is not a function'],
  [on(null, String.prototype.fontsize), 'String.prototype.fontsize called on null or undefined'],
  [on(null, String.prototype.trimEnd), 'String.prototype.trimRight called on null or undefined'],
  [on(null, Object.prototype.toLocaleString), 'Object.prototype.toLocaleString called on null or undefined'],
  [on({}, Object.prototype.__defineGetter__), 'Object.prototype.__defineGetter__: Expecting function'],
  [on([], Map.prototype.keys), 'Method Map.prototype.keys called on incompatible receiver [object Array]'],
  [on(1, Set.prototype.entries), 'Method Set.prototype.entries called on incompatible receiver 1'],
  [on(new Map(), Map.prototype.getOrInsertComputed), 'Map.prototype.getOrInsertComputed is not a function'],
  [on([].values(), Iterator.prototype.map), 'undefined is not a function'],
  [on([].values(), Iterator.prototype.flatMap), 'Iterator.prototype.flatMap is not a function'],
  [on(1, Object.getOwnPropertyDescriptor(Iterator.prototype, Symbol.toStringTag).set), 'set Iterator.prototype[Symbol.toStringTag] called on non-object'],
  [on(1, DisposableStack.prototype.use), 'Method DisposableStack.prototype.use called on incompatible receiver 1'],
  [on(new DisposableStack(), AsyncDisposableStack.prototype.move), 'Method AsyncDisposableStack.prototype.move called on incompatible receiver #<DisposableStack>'],
  [on(null, Object.getOwnPropertyDescriptor(DisposableStack.prototype, 'disposed').get), 'Method get DisposableStack.prototype.disposed called on incompatible receiver null'],
  [on([], Intl.PluralRules.prototype.select), 'Method Intl.PluralRules.prototype.select called on incompatible receiver [object Array]'],
  [on([], Intl.DateTimeFormat.prototype.resolvedOptions), 'Method UnwrapDateTimeFormat called on incompatible receiver [object Array]'],
  [on([], Object.getOwnPropertyDescriptor(Intl.Collator.prototype, 'compare').get), 'Method get Intl.Collator.prototype.compare called on incompatible receiver [object Array]'],
  [on({}, Date.prototype.setHours), 'Method Date.prototype.setHours called on incompatible receiver #<Object>'],
  [on({}, Date.prototype.getTime), 'this is not a Date object.'],
  [on({}, Symbol.prototype.toString), "Symbol.prototype.toString requires that 'this' be a Symbol"],
  [on({}, Boolean.prototype.valueOf), "Boolean.prototype.valueOf requires that 'this' be a Boolean"],
  [on({}, [].values().next), 'Method Array Iterator.prototype.next called on incompatible receiver #<Object>'],
  [on({}, new Map().keys().next), 'Method Map Iterator.prototype.next called on incompatible receiver #<Object>'],
  [on({}, (function* () {})().return), 'Method [Generator].prototype.return called on incompatible receiver #<Object>'],
];
for (const [said, message] of cases) assert.strictEqual(said, `TypeError: ${message}`);

// an error of bytes that are no zstd comes with the first ones
assert.throws(() => require('node:zlib').zstdDecompressSync(Buffer.from('ab')), { code: 'ZSTD_error_prefix_unknown', message: 'Unknown frame descriptor' });

// several addresses that all refuse: the stack names the code
const { stderr } = run('-e', `
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => {
    net.connect({ port, host: 'x', autoSelectFamily: true, lookup: (h, o, done) => done(null, [{ address: '127.0.0.1', family: 4 }, { address: '127.0.0.2', family: 4 }]) })
      .on('error', (e) => console.error(e.stack.split('\\n')[0]));
  }); });`);
assert.strictEqual(stderr, 'AggregateError [ECONNREFUSED]: \n');

// what a class does for itself has names in stacks; a value that is none has nothing to iterate
const frameOf = (f) => { try { f(); } catch (e) { return e.stack.split('\n').find((l) => l.startsWith('    at ')).replace(/ \(.*/s, '').slice(7); } };
assert.strictEqual(frameOf(() => { class A { static { null.x; } } }), '<static_initializer>');
assert.strictEqual(frameOf(() => { class A { static a = null.x; } }), '<static_initializer>');
assert.strictEqual(frameOf(() => { class A { a = null.x; } new A(); }), '<instance_members_initializer>');
assert.throws(() => { null[Symbol.iterator]; }, { message: 'object null is not iterable (cannot read property Symbol(Symbol.iterator))' });
assert.throws(() => { let a; a[Symbol.iterator](); }, { message: 'undefined is not iterable (cannot read property Symbol(Symbol.iterator))' });

assert.throws(() => new RegExp('a', 'gg'), { name: 'SyntaxError', message: "Invalid flags supplied to RegExp constructor 'gg'" });
assert.throws(() => [1].with({ valueOf: () => 9 }, 1), { name: 'RangeError', message: 'Invalid index : #<Object>' });
assert.throws(() => [].values().take(NaN), { name: 'RangeError', message: 'NaN must be positive' });
assert.throws(() => new Date(NaN).toTemporalInstant(), { name: 'RangeError', message: 'The number NaN cannot be converted to a BigInt because it is not an integer' });
assert.throws(() => DisposableStack(), { name: 'TypeError', message: "Constructor DisposableStack requires 'new'" });
try { new DisposableStack().use(1); } catch (e) { assert.match(e.stack, /\n {4}at DisposableStack\.use \(<anonymous>\)\n {4}at .*errors_as_node/); }

// words that are no names, by the place where they stand
const refusal = (code) => { try { (0, eval)(code); } catch (e) { return e.message; } };
for (const code of ['async function f(await) {}', 'async () => { var { await } = {}; }', 'class A { static { await; } }', 'var { enum } = {}']) assert.strictEqual(refusal(code), 'Unexpected reserved word', code);
assert.strictEqual(refusal('var { if } = {}'), "Unexpected token 'if'");
assert.strictEqual(refusal("'use strict'; var { let } = {}"), 'Unexpected strict mode reserved word');
assert.strictEqual(refusal('for (;;) break class'), "Unexpected token 'class'");
assert.strictEqual(refusal('try {} catch (let) {}'), undefined);
for (const code of ["import { await } from 'fs'", "import { a as await } from 'fs'", 'export { await }', 'export { if }']) assert.match(run('--input-type=module', '-e', code).stderr, /SyntaxError: Unexpected reserved word/, code);

// functions made of texts: the constructor is in the stack, and the parameters are a text of their own
const second = (f) => { try { f(); } catch (e) { return e.stack.split('\n').slice(0, 2).join('\n'); } };
const AsyncFunction = (async () => {}).constructor, GeneratorFunction = (function* () {}).constructor;
assert.strictEqual(second(() => new Function('a', '}{')), "SyntaxError: Unexpected token '{'\n    at new Function (<anonymous>)");
assert.strictEqual(second(() => Function('(')), "SyntaxError: Unexpected token '}'\n    at Function (<anonymous>)");
assert.strictEqual(second(() => new AsyncFunction('}{')), "SyntaxError: Unexpected token '{'\n    at new AsyncFunction (<anonymous>)");
assert.strictEqual(second(() => (0, eval)('}{')), "SyntaxError: Unexpected token '}'\n    at eval (<anonymous>)");
assert.strictEqual(second(() => Function.prototype.toString.call(1)), "TypeError: Function.prototype.toString requires that 'this' be a Function\n    at Number.toString (<anonymous>)");
for (const F of [Function, AsyncFunction, GeneratorFunction]) {
  for (const params of ['a b', ') {', 'a) { return 1 } function b(']) assert.throws(() => new F(params, '1'), { name: 'SyntaxError', message: 'Arg string terminates parameters early' });
  assert.throws(() => new F('/*', '*/){'), { name: 'SyntaxError', message: 'Unexpected end of arg string' });
  assert.strictEqual(new F('a = ")", b //', 'c = /\\)/', 'return a').length, 0);
}
const refused = "for (const f of [async () => {}, function* () {}, async function* () {}, () => {}]) try { f.constructor('1'); console.log('made'); } catch (e) { console.log(e.name); }";
assert.strictEqual(run('--disallow-code-generation-from-strings', '-e', refused).stdout, 'EvalError\n'.repeat(4));

// a worker's error keeps what it was
const { Worker } = require('node:worker_threads');
new Worker(path.join(dir, file('w.cjs', 'throw new RangeError("q")'))).on('error', (e) => {
  assert.ok(e instanceof RangeError);
  assert.strictEqual(e.message, 'q');
  assert.match(require('node:util').inspect(e), /^(.*\n.*\n.*\n\n)?RangeError \[Error\]: q\n/);
  console.log('ok');
});
