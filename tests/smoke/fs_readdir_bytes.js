// readdir() with `recursive` and names that are no UTF-8: the bytes stay what they are at every depth
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-readdir-')), at = (...p) => Buffer.concat([Buffer.from(`${dir}/`), ...p.map((x) => Buffer.from(x, 'latin1'))]);
fs.mkdirSync(at('s/t'), { recursive: true }); fs.mkdirSync(at('s/\xfeB'));
for (const f of ['\xffA', 's/\xffA', 's/t/\xffA', 's/\xfeB/in']) fs.writeFileSync(at(f), f, 'latin1');
const names = ['s', 's/t', 's/t/\xffA', 's/\xfeB', 's/\xfeB/in', 's/\xffA', '\xffA'].sort();
(async () => {
  for (const encoding of ['buffer', 'latin1']) for (const list of [fs.readdirSync(dir, { recursive: true, encoding }), await fs.promises.readdir(dir, { recursive: true, encoding })]) assert.deepStrictEqual(list.map((n) => n.toString('latin1')).sort(), names);
  for (const n of fs.readdirSync(dir, { recursive: true, encoding: 'buffer' })) assert.ok(fs.existsSync(Buffer.concat([Buffer.from(`${dir}/`), n])));
  const found = fs.readdirSync(dir, { recursive: true, encoding: 'buffer', withFileTypes: true }).find((e) => e.name.toString() === 'in');
  assert.strictEqual(fs.readFileSync(Buffer.concat([found.parentPath, Buffer.from('/in')]), 'latin1'), 's/\xfeB/in');
  fs.rmSync(dir, { recursive: true });
  console.log('ok');
})();
