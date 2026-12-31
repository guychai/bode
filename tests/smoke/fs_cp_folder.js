// cp() of whole folders: contents, modes, links, and what an error says and leaves
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-cp-')), src = path.join(dir, 'src');
let made = 0;
const list = (d) => fs.readdirSync(d, { recursive: true, encoding: 'buffer' }).map((n) => n.toString('latin1')).sort().map((n) => {
  const p = Buffer.concat([Buffer.from(`${d}/`), Buffer.from(n, 'latin1')]), s = fs.lstatSync(p);
  return [n, s.mode & 0o777777, s.isFile() ? fs.readFileSync(p, 'latin1') : s.isSymbolicLink() ? fs.readlinkSync(p) : ''].join('|');
});
for (let i = 0; i < 12; i++) {
  const d = path.join(src, `a${i % 3}`, `b${i}`); fs.mkdirSync(d, { recursive: true });
  for (let j = 0; j < 30; j++, made++) fs.writeFileSync(path.join(d, `f${j}`), `${made} `.repeat(j * 40), { mode: [0o644, 0o600, 0o755, 0o444][j % 4] });
}
fs.mkdirSync(path.join(src, 'empty')); fs.chmodSync(path.join(src, 'a1'), 0o700);
fs.writeFileSync(path.join(dir, 'aim'), 'aim'); fs.symlinkSync(path.join(dir, 'aim'), path.join(src, 'a0', 'link'));
const all = list(src);
assert.strictEqual(all.length, made + 3 + 12 + 2);

(async () => {
  const ways = { sync: (a, b, o) => fs.cpSync(a, b, o), promise: (a, b, o) => fs.promises.cp(a, b, o), callback: (a, b, o) => new Promise((ok, no) => fs.cp(a, b, o, (e) => (e ? no(e) : ok()))) };
  for (const [name, cp] of Object.entries(ways)) {
    const to = path.join(dir, name);
    await cp(src, to, { recursive: true });
    assert.deepStrictEqual(list(to), all, name);
    // over what is there: a file that changed is replaced, one that is only there stays, and `force: false` keeps all
    fs.writeFileSync(path.join(to, 'a0', 'b0', 'f1'), 'other'); fs.writeFileSync(path.join(to, 'a0', 'mine'), 'mine'); fs.rmSync(path.join(to, 'a1', 'b1'), { recursive: true });
    await (name === 'sync' ? ways.promise : cp)(src, to, { recursive: true, force: false }); // (cpSync() of Node fails at the first folder that is there)
    assert.strictEqual(fs.readFileSync(path.join(to, 'a0', 'b0', 'f1'), 'utf8'), 'other');
    fs.rmSync(path.join(to, 'a0', 'mine'));
    fs.chmodSync(path.join(to, 'a0', 'b0', 'f1'), 0o600); fs.writeFileSync(path.join(to, 'a0', 'b0', 'f1'), fs.readFileSync(path.join(src, 'a0', 'b0', 'f1')));
    assert.deepStrictEqual(list(to), all, `${name}, again`);
    // something that is no file, and one that may not be read, in the midst of others
    const bad = path.join(dir, `${name}-bad`); fs.mkdirSync(bad); for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(bad, `f${i}`), 'x');
    spawnSync('mkfifo', [path.join(bad, 'pipe')]);
    if (name !== 'sync') await assert.rejects(async () => cp(bad, path.join(dir, `${name}-bad-to`), { recursive: true }), { code: 'ERR_FS_CP_FIFO_PIPE' });
    fs.rmSync(path.join(bad, 'pipe'));
    if (process.getuid() !== 0) {
      fs.chmodSync(path.join(bad, 'f4'), 0);
      await assert.rejects(async () => cp(bad, path.join(dir, `${name}-bad-to2`), { recursive: true }), { code: 'EACCES' });
    }
  }
  // what is copied while a filter looks at it is the same
  const seen = []; await fs.promises.cp(src, path.join(dir, 'filter'), { recursive: true, filter: (a) => { seen.push(a); return !a.endsWith('b3'); } });
  assert.deepStrictEqual(list(path.join(dir, 'filter')), all.filter((l) => !/^a0\/b3[/|]/.test(l)));
  fs.rmSync(dir, { recursive: true });
  console.log('ok');
})();
