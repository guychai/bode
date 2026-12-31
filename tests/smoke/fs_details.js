'use strict';
// Details of node:fs that no test of Node looks at: what callbacks get with an error, which argument is checked first, signals, and what options mean.
// fs_details.txt is what Node prints.
const fs = require('fs'), fsp = fs.promises, os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'details-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.chdir(dir);
process.umask(0o022);
const show = (v) => (v instanceof Error ? `${v.name} [${v.code}] ${v.message.replaceAll(process.cwd(), '.')}` : Buffer.isBuffer(v) ? `buffer of ${v.length}` : v && v.dev !== undefined ? v.constructor.name : JSON.stringify(v) ?? String(v));
const lines = [];
const now = (name, f) => { let r; try { r = show(f()); } catch (e) { r = `throws ${show(e)}`; } lines.push(`${name}: ${r}`); };
const called = (name, f) => new Promise((resolve) => {
  let sync = true;
  const back = (...args) => { lines.push(`${name}:${sync ? ' at once' : ''} ${args.map(show).join(', ')}`); resolve(); };
  try { f(back); } catch (e) { lines.push(`${name}: throws ${show(e)}`); resolve(); }
  sync = false;
});
const promised = (name, p) => p.then((v) => lines.push(`${name}: ${show(v)}`), (e) => lines.push(`${name}: rejects ${show(e)}`));

(async () => {
  fs.writeFileSync('a', 'hello world');
  fs.mkdirSync('d');
  const ro = fs.openSync('a', 'r'), wo = fs.openSync('w', 'w'), four = Buffer.alloc(4);
  await called('read', (d) => fs.read(wo, four, 0, 4, 0, d));
  await called('write', (d) => fs.write(ro, four, 0, 4, 0, d));
  await called('write text', (d) => fs.write(ro, 'abc', d));
  await called('readv', (d) => fs.readv(wo, [four], d));
  await called('writev', (d) => fs.writev(ro, [four], d));
  await called('readv of nothing', (d) => fs.readv(ro, [], d));
  now('writevSync of nothing', () => fs.writevSync('x', []));

  now('openSync', () => fs.openSync(1, 'zz'));
  now('fchmodSync', () => fs.fchmodSync('x'));
  now('fchownSync', () => fs.fchownSync('x', 'y'));
  now('futimesSync', () => fs.futimesSync('x', 1));
  await called('access', () => fs.access('a', 'mode', undefined));
  await called('ftruncate', () => fs.ftruncate('x', 1));
  now('rm without a callback', () => { process.once('uncaughtException', (e) => lines.push(`later: ${e.name}`)); return fs.rm('nope'); });
  await promised('writeFile', fsp.writeFile({}, 1));
  await promised('readlink', fsp.readlink(1));
  now('readFileSync with an empty flag', () => fs.readFileSync('a', { flag: '' }));
  now('readFileSync into too little', () => fs.readFileSync('a', { buffer: Buffer.alloc(3) }));
  now('readFileSync into nothing', () => fs.readFileSync('a', { buffer: () => 1 }));
  await called('readFile into 1', (d) => fs.readFile('a', { buffer: 1 }, d));
  now('rmdirSync', () => fs.rmdirSync('nope', { retryDelay: -1 }));
  now('globSync', () => fs.globSync(1, { cwd: 1 }));

  const signal = AbortSignal.abort('why');
  await called('stat, called off', (d) => fs.stat('a', { signal }, d));
  await called('fstat, called off', (d) => fs.fstat(ro, { signal }, d));
  await called('readFile, called off', (d) => fs.readFile({}, { signal, flag: 'zz' }, d));
  await called('writeFile, called off', (d) => fs.writeFile({}, 'x', { signal }, d));
  await promised('promises.readFile, called off', fsp.readFile({}, { signal }));
  const c = new AbortController();
  await called('stat, called off later', (d) => { fs.stat('a', { signal: c.signal }, d); c.abort(); });
  now('statSync has no signal', () => fs.statSync('a', { signal: 1 }));

  for (const options of [null, 'x', { bigint: 1 }, { bigint: true }, { throwIfNoEntry: false }]) {
    for (const file of ['a', 'nope', 'a/x']) {
      const name = `(${file}, ${show(options)})`;
      now(`statSync${name}`, () => fs.statSync(file, options));
      now(`lstatSync${name}`, () => fs.lstatSync(file, options));
      await called(`stat${name}`, (d) => fs.stat(file, options, d));
      await called(`lstat${name}`, (d) => fs.lstat(file, options, d));
      await promised(`promises.stat${name}`, fsp.stat(file, options));
      await promised(`promises.lstat${name}`, fsp.lstat(file, options));
    }
  }
  now('statfsSync', () => typeof fs.statfsSync('.', { bigint: 1 }).type);
  now('statfsSync(null)', () => fs.statfsSync('.', null));
  for (const p of [undefined, 1, {}, Buffer.from('a\0')]) now('realpathSync', () => fs.realpathSync(p));

  for (const t of [1.123456789, 1.9999999999, 1700000000.1234567, new Date(1699999999999), -1.5e-3, new Date(NaN)]) {
    now('utimesSync', () => { fs.utimesSync('d', 5, 5); fs.utimesSync('d', t, new Date(1699999999999)); return String(fs.statSync('d', { bigint: true }).mtimeNs); });
  }
  now('utimesSync, an invalid date', () => { fs.utimesSync('d', 7, 7); fs.utimesSync('d', new Date(NaN), new Date(NaN)); return fs.statSync('d').mtimeMs; });
  await called('cp', (d) => fs.cp('a', 'b', d));

  const h = await fsp.open('a'), watcher = fs.watch('d', { recursive: true }), flat = fs.watch('d');
  now('a handle', () => [typeof h.getAsyncId(), h.getAsyncId() > 0, h.constructor.isFileHandle(h), h.constructor.isFileHandle({})]);
  now('watchers', () => [watcher.constructor.name, Object.keys(flat)]);
  watcher.close(); flat.close();
  await promised('stat of a handle', h.stat(null));
  await h.close();
  now('streams', () => [Reflect.ownKeys(fs.ReadStream.prototype), Reflect.ownKeys(fs.WriteStream.prototype)]);
  now('autoClose', () => { fs.WriteStream.prototype.autoClose = 1; });
  { // options that an object has from its class or prototype
    class Options { get encoding() { return 'latin1'; } get flag() { return 'a'; } get mode() { return 0o600; } get recursive() { return true; } }
    for (const [name, o] of [['a class', new Options()], ['a prototype', Object.create({ encoding: 'latin1', flag: 'a', mode: 0o600, recursive: true })]]) {
      for (const f of ['writeFile', 'appendFile']) {
        fs[`${f}Sync`]('inherited', '\u00e9', o); fs[`${f}Sync`]('inherited', '\u00e9', o); await fsp[f]('inherited', '\u00e9', o);
        now(`${f}, options of ${name}`, () => [fs.readFileSync('inherited', 'hex'), fs.statSync('inherited').mode & 0o777]);
        fs.unlinkSync('inherited');
      }
      fs.mkdirSync('tree/below', { recursive: true });
      const found = await fsp.readdir('.', o);
      now(`readdir, options of ${name}`, () => [found.includes('tree'), found.includes('tree/below'), fs.readdirSync('.', o).includes('tree/below')]);
    }
  }
  console.log(lines.join('\n'));
})();
