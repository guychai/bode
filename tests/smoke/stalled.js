// A module that waits for something that never comes: at the end a warning tells where, also after collections, when nothing else holds what it waits for.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'stalled-'));
try {
  const file = path.join(dir, 'main.mjs');
  fs.writeFileSync(file, 'for (let i = 0; i < 3; i++) await null;\nsetImmediate(() => { gc(); gc(); });\n  await new Promise(() => {});\n');
  const r = spawnSync(process.execPath, ['--expose-gc', file], { encoding: 'utf8' });
  assert.deepStrictEqual([r.status, r.stdout], [13, '']);
  assert.match(r.stderr, /^Warning: Detected unsettled top-level await at .*main\.mjs:3\n  await new Promise\(\(\) => \{\}\);\n  \^\n/);
} finally { fs.rmSync(dir, { recursive: true }); }
console.log('stalled ok');
