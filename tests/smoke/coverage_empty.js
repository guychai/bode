// Empty files are not in reports of coverage, files with only a comment are.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-cov-'));
for (const [name, text] of Object.entries({ 'empty.js': '', 'empty.mjs': '', 'comment.js': '// c\n', 'main.mjs': "import './empty.js'; import './empty.mjs'; import './comment.js';\n" })) fs.writeFileSync(path.join(dir, name), text);
spawnSync(process.execPath, ['main.mjs'], { cwd: dir, env: { ...process.env, NODE_V8_COVERAGE: 'out' } });
for (const file of fs.readdirSync(path.join(dir, 'out'))) {
  const { result } = JSON.parse(fs.readFileSync(path.join(dir, 'out', file), 'utf8'));
  console.log(result.map(({ url }) => url).filter((u) => u.startsWith('file:')).map((u) => path.basename(u)).sort());
}
fs.rmSync(dir, { recursive: true });
