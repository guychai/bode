// A program may replace or remove built-in methods for itself: the library goes on with those that it had, as Node's with its primordials.
//
//   ./bode tests/smoke/kept_methods.js
'use strict';
const assert = require('assert');
const { spawn } = require('child_process');

/** What a program with other methods does: only the library uses the usual ones. */
function program(replace) {
  const fail = (name) => function() { throw new Error(`the library called ${name}`); };
  const things = { a: [1, 2], m: new Map([[1, 2]]), s: new Set(['x']), d: new Date(0), e: /x/g };
  replace(fail);
  const fs = require('fs'), http = require('http'), { pipeline, Readable, Writable } = require('stream');
  console.log(things, 'x %d', 5);
  console.log(new URL('../b?c=d#e', 'http://a.example/x/y').href, require('path').join('a', '..', 'b'), require('util').format('%s %j', 'a', { b: 1 }));
  setTimeout(async () => {
    await null;
    const size = (await fs.promises.readFile(__filename, 'utf8')).length;
    if (size !== fs.readFileSync(__filename).length) console.log('size');
    pipeline(Readable.from(['a', 'b']), new Writable({ write(chunk, encoding, done) { console.log(`${chunk}`); done(); } }), (e) => {
      if (e) throw e;
      const s = http.createServer((q, r) => { r.setHeader('a', 'b'); r.end('hi'); }).listen(0, () => http.get({ port: s.address().port, headers: { x: 'y' } }, (r) => {
        r.on('data', (c) => console.log(`${c} ${r.headers.a}`));
        r.on('end', () => { s.close(); process.stdout.write('done\n'); });
      }));
    });
  }, 2);
}

const kProgram = '--of-the-program';
if (process.argv[2] === kProgram) {
  program(new Function('fail', process.argv[3]));
  return;
}

const changes = [''];
for (const [of, names] of [
  ['Array.prototype', 'push pop shift unshift map filter forEach includes indexOf join slice splice concat sort reduce some every find keys flat'],
  ['String.prototype', 'slice split replace replaceAll indexOf startsWith endsWith charCodeAt toLowerCase trim includes padStart match'],
  ['Map.prototype', 'get set has delete forEach'], ['Set.prototype', 'has add delete'], ['WeakMap.prototype', 'get set has'], ['RegExp.prototype', 'exec test'],
  ['Promise.prototype', 'then catch finally'], ['Promise', 'resolve reject withResolvers'], ['Function.prototype', 'call apply bind'],
  ['Object', 'keys assign create defineProperty defineProperties getOwnPropertyDescriptor entries freeze setPrototypeOf getPrototypeOf'],
  ['Reflect', 'apply ownKeys get construct'], ['JSON', 'stringify parse'], ['Math', 'min max floor'], ['Number', 'isInteger isFinite'], ['Date', 'now'],
  ['Object.prototype', 'hasOwnProperty toString propertyIsEnumerable'], ['Object.getPrototypeOf(Uint8Array.prototype)', 'set subarray fill slice'],
]) for (const name of names.split(' ')) changes.push(`${of}.${name} = fail(${JSON.stringify(name)})`);
changes.push('delete Set.prototype.has; delete Map.prototype.get; delete Array.prototype.push', 'Array.prototype.map = null',
  'Array.prototype[Symbol.iterator] = fail("iterator")', 'String.prototype[Symbol.iterator] = fail("iterator")', 'Map.prototype[Symbol.iterator] = fail("iterator")',
  'Object.getPrototypeOf([][Symbol.iterator]()).next = fail("next")', 'Object.defineProperty(Map.prototype, "size", { get: fail("size") })',
  'RegExp.prototype[Symbol.replace] = fail("replace")');

const run = (change) => new Promise((done) => {
  const child = spawn(process.execPath, [...process.execArgv, __filename, kProgram, change], { stdio: ['ignore', 'pipe', 'pipe'] }), out = [];
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (x) => out.push(x));
  child.on('close', () => done(out.join('')));
});
(async () => {
  const plain = await run('');
  assert.match(plain, /done\n$/);
  const wrong = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (changes.length > 0) { const change = changes.pop(), out = await run(change); if (out !== plain) wrong.push(`${change}: ${/^.*Error.*$/m.exec(out)?.[0] ?? out}`); }
  }));
  assert.deepStrictEqual(wrong, []);

  // the program sees its own, also through functions of the library that take what they are given
  const { map } = Array.prototype;
  Array.prototype.map = function(f) { return ['mine', ...Reflect.apply(map, this, [f])]; };
  assert.strictEqual([1].map((x) => x + 1).join(), 'mine,2');
  assert.strictEqual(require('util').inspect([1, 2]), '[ 1, 2 ]');
  Array.prototype.map = map;
  assert.strictEqual([1].map((x) => x + 1).join(), '2');
})();
