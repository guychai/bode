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

// hosts end where one in a URL would, and are only shown in other letters if these are allowed
const hosts = { 'a/b': 'a', 'a?b': 'a', 'a\tb': 'ab', 'ß#x': 'xn--zca', '/a': '', 'a:80': '' };
for (const [text, host] of Object.entries(hosts)) assert.strictEqual(url.domainToASCII(text), host, text);
for (const h of ['xn--a', 'xn--', 'xn--a-', 'xn--example', 'xn--a-ecp.ru', 'xn--1ug', 'xn--0ca24w']) assert.strictEqual(url.domainToUnicode(h), h);
assert.strictEqual(url.domainToUnicode('xn--4ca.xn--a'), 'ä.xn--a');
assert.strictEqual(url.format(new URL('http://xn--a-/'), { unicode: true }), 'http://xn--a-/');
assert.deepStrictEqual(['blob:/a', 'blob:https://a/b', 'blob:///x'].map((u) => new URL(u).origin), ['null', 'https://a', 'null']);
assert.strictEqual(url.parse('/a{b}?c|d').href, '/a{b}?c|d');
assert.strictEqual(url.format({ auth: 'a:b:c', host: 'h' }), 'a:b:c@h');
assert.throws(() => url.format({ auth: '\ud800', host: 'h' }), { code: 'ERR_INVALID_URI' });

assert.strictEqual(path.win32.relative('\\a\\b', '/'), '..\\..');
assert.strictEqual(path.win32.relative('/', 'C:\\'), 'C:');
assert.strictEqual(path.win32.relative('/', '\\a\\b'), 'a\\b');
assert.strictEqual(path.posix.basename('//', '.b'), '//');
assert.ok(path.win32.resolve('').includes('\\'));

// variables of .env files are sorted by name
const env = (text) => JSON.stringify(util.parseEnv(text));
assert.strictEqual(env('b=1\né=2\nA=3\r\n2=x\n1=y'), '{"1":"y","2":"x","A":"3","b":"1","é":"2"}');
assert.strictEqual(env('=\n=x\n = y\nA= \u00a0z '), '{"":"","A":"\u00a0z"}');

// what is kept from the bytes before comes out as soon as it is whole
const utf16 = new (require('string_decoder').StringDecoder)('utf16le');
assert.deepStrictEqual(['3d', 'd8', '4dde3dd8', '4d', 'de'].map((b) => utf16.write(Buffer.from(b, 'hex'))), ['', '\ud83d', '\ude4d', '', '\ud83d\ude4d']);
assert.throws(() => Buffer.alloc(2).writeUIntBE(256, undefined, 1), { code: kType });
assert.strictEqual(util.inspect(new ArrayBuffer(1), { colors: true }).includes('byteLength'), true);

// glob patterns: a backslash separates, a slash at the end asks for a folder, and sets take any character
const globs = {
  'a\\b': ['a/b'], 'a/': ['a/'], '[&!\\-]': [], '[a&!]': ['a', '&', '!'], '[!a]': ['b', '&'], '[z-a]': [], '[[:digit:]x]': ['7', 'x'], '[]a]': [']', 'a'], '?': ['a', '&'],
  '!(a|b)': ['ab', '&'], '+(a|b)': ['a', 'ab'], '*(a)': ['', 'aa'], '**/b': ['b', 'a/b', 'a/c/b'], 'a/**': ['a/', 'a/b'], 'x/../a': ['a'], '{01..5..2}': ['01', '03', '05'], '${a,b}': ['${a,b}'], '\\': ['/'],
};
const names = ['a', 'b', '&', '!', '-', ']', 'x', '7', '😀', '.a', '', 'aa', 'ab', 'a/', 'a/b', 'a/c/b', 'a/.c/b', '01', '03', '05', '2', '${a,b}', '/', '\\'];
for (const [pattern, some] of Object.entries(globs)) {
  for (const name of some) assert.ok(path.matchesGlob(name, pattern), `${name} ${pattern}`);
  const all = names.filter((n) => path.matchesGlob(n, pattern));
  if (some.length < 1) assert.deepStrictEqual(all, [], pattern);
  assert.ok(!all.includes('.a') && !all.includes('a/.c/b'), `${pattern} ${all}`);
}
assert.ok(!path.matchesGlob('a', 'a/') && !path.matchesGlob('a', 'a/**') && !path.matchesGlob('x', '{,a}'));
assert.ok(path.win32.matchesGlob('C:\\a\\b.js', 'c:/*/*.js'));
assert.ok(!path.matchesGlob('😀', '?') && path.matchesGlob('😀', '??')); // units, not characters
// (many stars take no more time than few)
assert.strictEqual(path.matchesGlob('a/'.repeat(60), '**/a/'.repeat(25) + 'b'), false);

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
  // what an excluded folder holds is not found, though the folder may be; links to folders are not followed
  fs.symlinkSync('d', 'l');
  assert.deepStrictEqual(fs.globSync('**', { exclude: ['d/**'] }).sort(), ['.', 'l']);
  assert.deepStrictEqual(fs.globSync('*', { exclude: ['d/**'] }).sort(), ['d', 'l']);
  assert.deepStrictEqual(fs.globSync(['*/f', 'd/f/**', '*/', '**/.']).sort(), ['d', 'd/f']);
  assert.deepStrictEqual(fs.globSync('l/*'), ['l/f']);
  fs.unlinkSync('l');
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

  // a mock that has answered all its calls can be told anew what to do; what is wrong with a time
  const { mock } = require('node:test');
  const f = mock.fn(() => 1, () => 2, { times: 1 });
  const answers = [f(), f()];
  f.mock.mockImplementation(() => 3);
  assert.deepStrictEqual([...answers, f(), f()], [2, 1, 3, 3]);
  assert.throws(() => mock.timers.enable({ now: -1 }), { code: 'ERR_INVALID_ARG_VALUE', message: "The argument 'time' -1. Received 'positive integer'" });

  // each decoder names what it is given in its own way
  const isWrong = (encoding, options, message) => assert.throws(() => new TextDecoder(encoding).decode(5, options), { code: 'ERR_INVALID_ARG_TYPE', message });
  isWrong('utf-8', undefined, 'The "list" argument must be an instance of SharedArrayBuffer, ArrayBuffer or ArrayBufferView.');
  isWrong('utf-8', { stream: true }, 'The "input" argument must be an instance of ArrayBuffer or ArrayBufferView. Received type number (5)');
  isWrong('latin1', undefined, 'The "input" argument must be an instance of ArrayBuffer or ArrayBufferView. Received type number (5)');
  isWrong('utf-16le', undefined, 'The "input" argument must be an instance of SharedArrayBuffer, ArrayBuffer or ArrayBufferView.');
  assert.throws(() => new MessageChannel().port1.postMessage(), { code: 'ERR_MISSING_ARGS', message: 'Not enough arguments to MessagePort.postMessage' });

  // zlib: params() calls back without an argument
  const z = require('zlib').createDeflate();
  z.write('x');
  z.params(9, 0, (...args) => { assert.deepStrictEqual(args, []); console.log('ok'); });
})();
