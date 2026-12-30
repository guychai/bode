'use strict';
// Names of files that are no UTF-8: what walks through a folder comes through them, too, and copies have the same names, byte for byte. (One such name made
// copies of the whole folder and recursive listings fail.)
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), bytes = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p, 'latin1')));
const from = path.join(top, 'from'), at = (name, dir = from) => bytes(`${dir}/`, name), odd = '\ufffd';
const all = (dir) => fs.readdirSync(dir, { recursive: true, encoding: 'latin1' }).sort();
(async () => {
  fs.mkdirSync(at('d\xfe/e'), { recursive: true });
  fs.writeFileSync(at('b\xff'), 'one'); fs.writeFileSync(at('d\xfe/e/f\xfd'), 'two'); fs.writeFileSync(`${from}/\u00e9`, 'three');
  fs.symlinkSync(bytes('b\xff'), at('link')); fs.symlinkSync(bytes('../b\xff'), at('d\xfe/up'));

  const want = [`b${odd}`, `d${odd}`, `d${odd}/e`, `d${odd}/e/f${odd}`, `d${odd}/up`, 'link', '\u00e9'];
  assert.deepStrictEqual(fs.readdirSync(from, { recursive: true }).sort(), [...want].sort());
  assert.deepStrictEqual((await fs.promises.readdir(from, { recursive: true, withFileTypes: true })).map((d) => d.isDirectory()).filter(Boolean).length, 2);
  assert.deepStrictEqual(fs.globSync('**', { cwd: from }).filter((n) => !n.includes('/')).sort(), ['.', `b${odd}`, `d${odd}`, 'link', '\u00e9'].sort());

  // copies, also over what is there
  for (const [name, copy] of [
    ['sync', (to, o) => fs.cpSync(from, to, o)], ['promise', (to, o) => fs.promises.cp(from, to, o)],
    ['filter', (to, o) => fs.promises.cp(from, to, { ...o, filter: () => true })],
  ]) for (const verbatimSymlinks of [false, true]) {
    const to = path.join(top, `${name}${verbatimSymlinks}`);
    for (let i = verbatimSymlinks ? 1 : 0; i < 2; i++) await copy(to, { recursive: true, verbatimSymlinks });
    assert.deepStrictEqual(all(to), all(from), name);
    assert.strictEqual(fs.readFileSync(at('d\xfe/e/f\xfd', to), 'utf8'), 'two');
    assert.strictEqual(fs.readFileSync(at('d\xfe/up', to), 'utf8'), 'one');
    const link = fs.readlinkSync(at('link', to), 'latin1');
    assert.strictEqual(link, verbatimSymlinks ? 'b\xff' : `${from}/b\xff`);
  }

  assert.strictEqual(fs.realpathSync.native(at('d\xfe/up'), 'latin1'), `${fs.realpathSync(from)}/b\xff`);
  assert.strictEqual(fs.mkdtempSync(at('t\xff-'), 'latin1').slice(0, -6), `${from}/t\xff-`);
  // each of them works on that name and no other
  assert.strictEqual(fs.mkdirSync(at('m\xff/n'), { recursive: true }), `${from}/m${odd}`);
  fs.mkdirSync(`${from}/m${odd}`);
  for (const remove of [(p) => fs.rmSync(p, { recursive: true }), (p) => fs.promises.rm(p, { recursive: true, force: true })]) {
    fs.mkdirSync(at('m\xff/n'), { recursive: true });
    await remove(at('m\xff'));
    assert.deepStrictEqual(fs.readdirSync(from, 'latin1').filter((n) => n[0] === 'm'), [Buffer.from(`m${odd}`).toString('latin1')]);
  }
  const watcher = fs.watch(at('d\xfe'), { encoding: 'latin1' }), seen = new Promise((resolve) => watcher.on('change', (type, name) => resolve(name)));
  fs.writeFileSync(at('d\xfe/w\xff'), '');
  assert.strictEqual(await seen, 'w\xff');
  watcher.close();
  fs.rmSync(top, { recursive: true });
  assert.strictEqual(fs.existsSync(top), false);
  console.log('ok');
})();
