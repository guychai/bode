'use strict';
// How much a dump of the memory would take, after what needs texts for C: files, the environment, children. A program that is killed by a signal is
// written down whole on many systems, and the unused parts of large regions with it.
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dump-'));
const at = (name) => path.join(dir, name);
fs.mkdirSync(at('a'));
fs.writeFileSync(at('f'), 'x');
fs.renameSync(at('f'), at('g'));
fs.symlinkSync('g', at('é'));
fs.linkSync(at('g'), at('h'));
fs.utimesSync(at('é'), 1, 2);
fs.chmodSync(at('h'), 0o600);
assert.strictEqual(fs.statSync(at('g')).mtimeMs, 2000);
assert.strictEqual(fs.statSync(at('g')).nlink, 2);
assert.ok(fs.statfsSync(dir).blocks > 0);
fs.watch(dir).close();
for (const f of [() => fs.mkdirSync(at('a\0b')), () => fs.renameSync(at('g'), at('\0'))]) assert.throws(f, { code: 'ERR_INVALID_ARG_VALUE' });
process.env.DUMP_TEST = 'é1';
delete process.env.DUMP_GONE;
process.chdir(dir);
const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`E${i}`, 'v'.repeat(i)]));
const said = spawnSync('/bin/sh', ['-c', 'echo "$1|$2|$E499|$DUMP_TEST"; pwd -P', 'x', '', 'ü z'], { cwd: at('a'), env: { ...process.env, ...many } });
assert.strictEqual(said.stdout.toString(), `|ü z|${'v'.repeat(499)}|é1\n${fs.realpathSync(dir)}/a\n`);
// a script without a first line that names its program
fs.writeFileSync(at('script'), 'echo "$0 $1"; exit 3', { mode: 0o755 });
const script = spawnSync(at('script'), ['ö']);
assert.deepStrictEqual([script.status, script.stdout.toString()], [3, `${at('script')} ö\n`]);
assert.strictEqual(spawnSync('/nowhere').error.code, 'ENOENT');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(at('db'));
db.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1)');
assert.strictEqual(db.location(), fs.realpathSync(at('db')));
db.close();
process.chdir('/');
fs.rmSync(dir, { recursive: true });

// what the system says is not to be written down has the flag dd
let size = 0, sum = 0;
for (const line of fs.readFileSync('/proc/self/smaps', 'latin1').split('\n')) {
  if (line.startsWith('Size:')) size = parseInt(line.slice(5));
  else if (line.startsWith('VmFlags:') && !/ dd( |$)/.test(line)) sum += size;
}
assert.ok(sum < 4 * 2 ** 20, `${sum} kB`);
console.log('ok');
