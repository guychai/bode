'use strict';
// Small differences in what functions of the library take, give and say.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), url = require('url'), util = require('util'), qs = require('querystring');
const { Blob, File, resolveObjectURL } = require('buffer');
const says = (f, message, code) => assert.throws(f, (e) => { assert.strictEqual(e.message, message); assert.strictEqual(e.code, code); return true; });
const kType = 'ERR_INVALID_ARG_TYPE';

// bytes of file URLs, whatever they mean
const bytes = (u, o) => url.fileURLToPathBuffer(u, o).toString('latin1');
assert.strictEqual(bytes('file:///é%FF'), '/\xc3\xa9\xff');
assert.strictEqual(bytes('file:///a%2Fb%zz%'), '/a/b%zz%');
assert.strictEqual(bytes(new URL('file:///C:/a%20b'), { windows: true }), 'C:\\a b');
says(() => bytes(5), 'The "path" argument must be of type string or an instance of URL. Received type number (5)', kType);
assert.throws(() => bytes('http://a'), { code: 'ERR_INVALID_URL_SCHEME' });

assert.strictEqual(typeof util.debuglog(undefined), 'function');
assert.throws(() => util.formatWithOptions(() => {}, '%s', 1), { code: kType });
assert.throws(() => new util.MIMEType('a'), { message: 'The MIME syntax for a type in "a" is invalid' });
assert.rejects(util.aborted({}, {}), { message: 'signal is not of type AbortSignal.', code: kType });
says(() => new URLPattern(5), 'Input must be an object or a string', kType);
says(() => new URLPattern('/a', 5), 'second argument must be a string or object', kType);
says(() => new URLPattern({}).test(5), 'URLPattern input needs to be a string or an object', kType);
says(() => new URLPattern({}).test({}, 'http://a'), 'Failed to test URLPattern', 'ERR_OPERATION_FAILED');
assert.strictEqual(Object.getPrototypeOf(new URLPattern({}).exec({})), null);

assert.deepStrictEqual({ ...qs.parse('a=1&b=2', Symbol('b')) }, { a: '1&b=2' });
assert.throws(() => qs.unescape(Symbol('a')), { message: 'Cannot convert a Symbol value to a string' });
says(() => require('events').listenerCount({}, 'a'), 'The "emitter" argument must be an instance of EventEmitter or EventTarget. Received an instance of Object', kType);
says(() => new Blob([], 5), 'The "options" argument must be a dictionary. Received type number (5)', kType);
says(() => new File([], 'n', 'x'), 'The "options" argument must be a dictionary. Received type string (\'x\')', kType);
says(() => new Blob(5), 'Value cannot be converted to sequence.', kType);
assert.throws(() => resolveObjectURL(Symbol('a')), { message: 'Cannot convert a Symbol value to a string' });
assert.throws(() => Buffer.alloc(3, 5n), { message: 'Cannot convert a BigInt value to a number' });
assert.throws(() => atob('a€'), { name: 'InvalidCharacterError', message: 'Invalid character' });
assert.throws(() => atob('abcde'), { message: 'The string to be decoded is not correctly encoded.' });

// a missing callback is told of before the other arguments are looked at, by most functions of fs
for (const name of ['link', 'lstat', 'stat', 'mkdir', 'mkdtemp', 'chown', 'utimes', 'readdir', 'truncate']) says(() => fs[name](), 'The "cb" argument must be of type function. Received undefined', kType);
says(() => fs.access('a'), 'The "cb" argument must be of type function. Received undefined', kType);
says(() => fs.chown('a', 1, () => {}), 'The "cb" argument must be of type function. Received undefined', kType);
const entry = new fs.Dirent('n', fs.constants.UV_DIRENT_DIR, '/p');
assert.ok(entry.isDirectory() && entry.parentPath === '/p');
assert.throws(() => fs.openAsBlob('/no/such'), { code: 'ENOENT' });

// what more input cannot repair is told of at once by the REPL
const { stdout } = require('child_process').spawnSync(process.execPath, ['-i'], { input: 'let twice; let twice = 1\n6 * 7\n', encoding: 'utf8' });
assert.match(stdout, /Identifier 'twice' has already been declared\n> 42\n/);

// the old domain of the inspector for messages of the console
const session = new (require('inspector').Session)(), told = [];
session.connect();
session.on('Console.messageAdded', ({ params: { message } }) => told.push(message));
session.post('Console.enable');
console.debug('a', { b: 1 }, 5);
session.disconnect();
assert.strictEqual(told.length, 1);
assert.deepStrictEqual({ ...told[0], line: 0, column: 0 }, { source: 'console-api', level: 'debug', text: 'a [object Object] 5', url: __filename, line: 0, column: 0 });

(async () => {
  await assert.rejects(import('fs', 5), { name: 'TypeError', message: 'The second argument to import() must be an object' });
  await assert.rejects(import('fs', { with: 5 }), { name: 'TypeError', message: "The 'with' option must be an object" });
  await assert.rejects(fs.promises.realpath(''), { message: "ENOENT: no such file or directory, realpath ''" });

  // glob: patterns that mean the folder itself find nothing, and what is waited for has entries with whole paths
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'args-')));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'd'));
  fs.writeFileSync(path.join(dir, 'd', 'f'), '');
  process.chdir(dir);
  for (const p of ['', '.', './', './.', '..', 'd/..', '*/..']) assert.deepStrictEqual(fs.globSync(p), [], p);
  assert.deepStrictEqual(fs.globSync(['', 'd', '{.,d/f}', '../.']).sort(), ['..', 'd', 'd/f']);
  assert.deepStrictEqual(fs.globSync('/'), ['/']);
  const places = (list) => list.map((e) => `${e.parentPath}|${e.name}`);
  assert.deepStrictEqual(places(fs.globSync('**', { withFileTypes: true })), ['.|.', '.|d', 'd|f']);
  const whole = [`${path.dirname(dir)}|${path.basename(dir)}`, `${dir}|d`, `${dir}/d|f`];
  assert.deepStrictEqual(places(await Array.fromAsync(fs.promises.glob('**', { withFileTypes: true }))), whole);
  assert.deepStrictEqual(places(await util.promisify(fs.glob)('**', { withFileTypes: true })), whole);
  // the results come one by one, with room for other work between them
  let turns = 0;
  const count = setInterval(() => turns++, 0);
  for (let i = 0; i < 60; i++) fs.mkdirSync(`e${i}`);
  let atFirst;
  for await (const _ of fs.promises.glob('**/*')) atFirst ??= turns;
  clearInterval(count);
  assert.ok(turns > atFirst, `${atFirst} ${turns}`);

  // zlib: params() calls back without an argument
  const z = require('zlib').createDeflate();
  z.write('x');
  z.params(9, 0, (...args) => { assert.deepStrictEqual(args, []); console.log('ok'); });
})();
