'use strict';
// `throwIfNoEntry: false`: which forms of stat and lstat give nothing for a missing file, and for a file taken for a
// folder, and which fail all the same. Also what UUIDs made many at a time look like.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), crypto = require('crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-missing-'));
const file = path.join(dir, 'a'), none = path.join(dir, 'none'), below = path.join(file, 'x');
const quiet = { throwIfNoEntry: false };
const now = (f) => { try { const r = f(); return r === undefined ? 'nothing' : r.isFile() ? 'file' : 'other'; } catch (err) { return err.code; } };
const called = (name, p, o) => new Promise((done) => { fs[name](p, o, (err, st) => done(now(() => { if (err) throw err; return st; }))); });
const promised = (name, p, o) => fs.promises[name](p, o).then((st) => now(() => st), (err) => err.code);

(async () => {
  fs.writeFileSync(file, 'x');
  try {
    const table = [
      // name, path, at once, called back, promised
      ['stat', none, 'nothing', 'nothing', 'nothing'],
      ['stat', below, 'nothing', 'nothing', 'nothing'],
      ['stat', file, 'file', 'file', 'file'],
      ['lstat', none, 'nothing', 'ENOENT', 'ENOENT'],
      ['lstat', below, 'ENOTDIR', 'ENOTDIR', 'ENOTDIR'],
      ['lstat', file, 'file', 'file', 'file'],
    ];
    for (const [name, p, ...expected] of table) {
      assert.deepStrictEqual([now(() => fs[`${name}Sync`](p, quiet)), await called(name, p, quiet), await promised(name, p, quiet)], expected, `${name} ${path.relative(dir, p)}`);
      // only `false` itself counts
      const loud = p === none ? 'ENOENT' : p === below ? 'ENOTDIR' : 'file';
      for (const o of [undefined, {}, { throwIfNoEntry: 0 }, { throwIfNoEntry: null }]) assert.strictEqual(now(() => fs[`${name}Sync`](p, o)), loud);
    }
    // both options are read once, for a missing file too
    for (const p of [file, none]) {
      const read = [];
      fs.statSync(p, { get bigint() { read.push('bigint'); return true; }, get throwIfNoEntry() { read.push('throwIfNoEntry'); return false; } });
      assert.deepStrictEqual(read.sort(), ['bigint', 'throwIfNoEntry']);
    }
    assert.strictEqual(typeof fs.statSync(file, { bigint: true, throwIfNoEntry: false }).size, 'bigint');
    assert.strictEqual(fs.statSync.length, 1);
    assert.strictEqual(fs.lstatSync.length, 1);
    assert.strictEqual(fs.lstatSync.name, 'lstatSync');
    assert.throws(() => fs.lstatSync(none), { code: 'ENOENT', syscall: 'lstat', path: none });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const id = i % 3 === 0 ? crypto.randomUUID({ disableEntropyCache: true }) : crypto.randomUUID();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    seen.add(id);
  }
  assert.strictEqual(seen.size, 1000);
  console.log('ok');
})();
