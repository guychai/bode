// The table of objects is moved, not copied, when a program has more objects than it had room for: that took as long as several collections.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
if (process.versions.bode === undefined || process.platform !== 'linux') { console.log('ok'); return; }
const program = 'const all = []; for (let i = 0; i < 9e5; i++) all.push({ i, near: [i] }); let sum = 0; for (const { i, near } of all) sum += near[0] - i; console.log(all.length, sum)';
const env = { ...process.env, BODE_GC: 'log' };
delete env.BODE_JIT;
const r = spawnSync(process.execPath, ['-e', program], { env, encoding: 'utf8' });
assert.strictEqual(r.stdout, '900000 0\n', r.stderr);
assert.match(r.stderr, /the table of objects moved/);
assert.doesNotMatch(r.stderr, /the table of objects was copied/);
console.log('ok');
