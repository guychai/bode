'use strict';
// A session that comes later hears of each script once, with its length in characters: zażółć gęślą jaźń. A file without a type that an ES module imports is one script.
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { Session } = require('node:inspector');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-scripts-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true }));
const text = 'class Typeless { static name2 = "żółć"; }\nmodule.exports = async () => { await null; return Typeless.name2; };\n';
fs.writeFileSync(path.join(dir, 'typeless.js'), text);
fs.writeFileSync(path.join(dir, 'main.mjs'), 'import f from "./typeless.js"; export const got = await f();');

import(path.join(dir, 'main.mjs')).then(({ got }) => {
  assert.strictEqual(got, 'żółć');
  const first = new Session(), second = new Session(), heard = [[], []];
  for (const [i, s] of [first, second].entries()) {
    s.connect();
    s.on('Debugger.scriptParsed', ({ params: { url, length } }) => { if (url.startsWith('file:')) heard[i].push([path.basename(url), length]); });
    s.post('Debugger.enable');
  }
  const want = [[path.basename(__filename), fs.readFileSync(__filename, 'utf8').length], ['main.mjs', 60], ['typeless.js', text.length]];
  for (const h of heard) assert.deepStrictEqual(h.sort(), want.sort());
});
