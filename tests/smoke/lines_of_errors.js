'use strict';
// Where errors are said to have come from: what Node has in C++ or V8 is in no trace, and an uncaught error shows the program's line.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { Worker } = require('node:worker_threads');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-lines-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', cwd: dir });
const script = (text, name = 'p.js') => { fs.writeFileSync(path.join(dir, name), text); return run(name).stderr.replaceAll(`${dir}/`, ''); };
const top = (stderr) => stderr.split('\n').slice(0, 3).join('\n');

// [the line of the program, where the caret stands]
const sqlite = "const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(':memory:', { allowExtension: true });\n";
for (const [text, line, column, before = ''] of [
  ["d.exec('select');", 2, 2, sqlite],
  ["d.prepare('x');", 2, 2, sqlite],
  ["d.loadExtension('./x.so');", 2, 2, sqlite],
  ['new WebAssembly.Module(new Uint8Array(3))', 1, 0],
  ['new WebAssembly.Memory({ initial: -1 })', 1, 0],
  ["process.dlopen({ exports: {} }, '/nonexist.node')", 1, 8],
  ["new Intl.NumberFormat('x_y')", 1, 0],
  ["'a'.localeCompare('b', 'x_y')", 1, 4],
  ["(5).toLocaleString('en', { style: 'currency' })", 1, 4],
  ['  port1.postMessage(() => {});', 2, 8, "const { port1 } = new (require('worker_threads').MessageChannel)();\n"],
]) assert.strictEqual(top(script(before + text)), `${dir}/p.js:${line}\n${text}\n${' '.repeat(column)}^`.replace(`${dir}/`, ''), text);
assert.strictEqual(top(script('eval("1;null.x")')), '<anonymous_script>:1\n1;null.x\n       ^');
assert.strictEqual(top(script('[1].map(() => { null.x })')), 'p.js:1\n[1].map(() => { null.x })\n                     ^');

const frames = (f, n = 3) => { try { f(); } catch (e) { return e.stack.split('\n').filter((l) => l.startsWith('    at ')).slice(0, n).map((l) => l.slice(7).replace(/ \(\/.*/, '')); } };
const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:');
db.function('boom', function boom() { throw new Error('x'); });
assert.deepStrictEqual(frames(function user() { db.exec('selec'); }, 1), ['user']);
assert.deepStrictEqual(frames(function user() { db.prepare('select boom()').get(); }, 2), ['boom', 'user']);
assert.deepStrictEqual(frames(function user() { new Intl.NumberFormat('x_y'); }, 2), ['new NumberFormat (<anonymous>)', 'user']);
assert.deepStrictEqual(frames(function user() { Intl.NumberFormat('en', { get style() { throw new Error('x'); } }); }), ['get style', 'Intl.NumberFormat (<anonymous>)', 'user']);
assert.deepStrictEqual(frames(function user() { new Date(0).toLocaleString('x_y'); }, 2), ['Date.toLocaleString (<anonymous>)', 'user']);
assert.deepStrictEqual(frames(function user() { structuredClone({ get a() { throw new Error('x'); } }); }, 1), ['get a']);

// errors of callbacks have no frames, those of promises have who waited
fs.readFile('/nonexist', (e) => assert.strictEqual(e.stack, "Error: ENOENT: no such file or directory, open '/nonexist'"));
fs.stat('/nonexist', (e) => assert.strictEqual(e.stack, "Error: ENOENT: no such file or directory, stat '/nonexist'"));
fs.mkdtemp('/nonexist/a-', (e) => assert.match(e.message, /^ENOENT: no such file or directory, mkdtemp '\/nonexist\/a-\w{6}'$/));
(async function waits() {
  const file = path.join(dir, 'f');
  const h = await fs.promises.open(file, 'w');
  await assert.rejects(h.read(Buffer.alloc(1)), { code: 'EBADF' });
  try { await h.read(Buffer.alloc(1)); } catch (e) { assert.match(e.stack, /\n {4}at async waits \(/); }
  // it is too late to stop what a handle does in one go
  const late = new AbortController(), written = h.writeFile('abc', { signal: late.signal });
  late.abort();
  await written;
  await h.close();
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'abc');
  const soon = new AbortController(), refused = fs.promises.writeFile(file, 'x', { signal: soon.signal });
  soon.abort();
  try { await refused; assert.fail(); } catch (e) { assert.strictEqual(e.name, 'AbortError'); assert.match(e.stack, /\n {4}at async waits \(/); }
})();

// errors in what vm runs, in code of -e and of workers name their line in the stack
const decorated = (code, options) => { try { vm.runInThisContext(code, options); } catch (e) { return e.stack.split('\n').slice(0, 5).join('\n'); } };
assert.strictEqual(decorated('\n\tnull.x', { filename: 'q.js', lineOffset: 5 }), "q.js:7\n\tnull.x\n\t     ^\n\nTypeError: Cannot read properties of null (reading 'x')");
assert.strictEqual(decorated("decodeURIComponent('%')", 'q.js'), "q.js:1\ndecodeURIComponent('%')\n^\n\nURIError: URI malformed");
assert.strictEqual(decorated('const e = new Error("m");\n throw e', 'q.js'), 'q.js:2\n throw e\n ^\n\nError: m');
assert.strictEqual(run('-e', "process.on('uncaughtException', (e) => console.log(e.stack.split('\\n').slice(0, 3).join('|')));\n  null.x").stdout, '[eval]:2|  null.x|       ^\n');
assert.match(run('-e', 'foo(').stderr, /^\[eval\]:1\nfoo\(\n    \n[^\n]+\n\nSyntaxError: Unexpected end of input\n/); // no line of the library before it
assert.match(run('-e', 'throw { a: 1 }').stderr, /^\[eval\]:1\nthrow \{ a: 1 \}\n\^\n\n\{ a: 1 \}\n/);
assert.match(run('-e', 'await 0;\n  null.x').stderr, /^file:\/\/.*\/\[eval1\]:2\n  null\.x\n       \^\n\nTypeError/);
assert.strictEqual(top(script("queueMicrotask(() => { throw new Error('m') })")), "p.js:1\nqueueMicrotask(() => { throw new Error('m') })\n                             ^"); // where it was made
assert.strictEqual(run('-p', "try { process.exitCode = '1.5' } catch (e) { e.message }").stdout, 'The value of "code" is out of range. It must be an integer. Received 1.5\n');
new Worker('null.x', { eval: true }).on('error', (e) => {
  assert.ok(e.stack.startsWith('[worker eval]:1\nnull.x\n     ^\n\nTypeError: '), e.stack);
  assert.deepStrictEqual(Object.getOwnPropertyNames(e).slice(0, 3).sort(), ['message', 'name', 'stack']);
});

// "Emitted 'error' event": what the functions are called when it is written
assert.match(script("const e = new (require('events'))();\nsetImmediate(() => { e.emit('error', new Error('x')); });"), /Emitted 'error' event at:\n {4}at Immediate\.<anonymous> \(p\.js:2:24\)/);

// the global object of a context has what its sandbox has: it cannot be closed
for (const [f, what] of [['freeze', 'freeze'], ['seal', 'seal'], ['preventExtensions', 'prevent extensions']]) {
  const context = vm.createContext({});
  assert.throws(() => vm.runInContext(`Object.${f}(globalThis)`, context), { message: `Cannot ${what}` });
  assert.strictEqual(vm.runInContext('globalThis.a = 1; typeof Intl + a', context), 'object1');
  vm.runInContext(`Object.${f}(globalThis)`, vm.createContext(vm.constants.DONT_CONTEXTIFY));
}

// names of a built-in module are those that it had when it was asked for
{
  const p = require('node:querystring'), { escape } = p;
  delete p.escape;
  p.added = 1;
  import('node:querystring').then((ns) => {
    p.escape = escape;
    assert.strictEqual('escape' in ns, true);
    assert.strictEqual('added' in ns, false);
  });
}

// profiles for programs
{
  const v8 = require('node:v8'), cpu = v8.startCpuProfile();
  const { nodes: [root] } = JSON.parse(cpu.stop());
  assert.deepStrictEqual(root.callFrame, { functionName: '(root)', lineNumber: -1, columnNumber: -1, scriptId: 0, url: '' });
  assert.deepStrictEqual(Object.keys(root).slice(0, 3), ['id', 'hitCount', 'callFrame']);
  assert.deepStrictEqual(JSON.parse(v8.startHeapProfile().stop()).head.callFrame, { scriptId: 0, lineNumber: -1, columnNumber: -1, functionName: '(root)', url: '' });
}

// a traced function has one frame of the library above it
{
  const t = require('node:diagnostics_channel').tracingChannel('t');
  t.subscribe({ start() {} });
  const above = () => new Error('x').stack.split('\n').slice(2, 4).map((l) => l.trim().split(' ')[1]);
  const traced = (how, ...args) => (function program() { return t[how](above, ...args); })();
  assert.deepStrictEqual(traced('traceSync'), ['TracingChannel.traceSync', 'program']);
  assert.deepStrictEqual(traced('traceCallback', 0, {}, null, () => {}), ['TracingChannel.traceCallback', 'program']);
}
process.on('exit', () => console.log('ok'));
