// `--version` alone is answered before there is an engine: the same as with one, and as process.version.
'use strict';
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const env = { ...process.env };
delete env.NODE_OPTIONS;
const run = (args, more) => { const { status, signal, stdout, stderr } = spawnSync(process.execPath, args, { env: { ...env, ...more }, encoding: 'utf8' }); return { status, signal, stdout, stderr }; };
const wanted = { status: 0, signal: null, stdout: `${process.version}\n`, stderr: '' };
for (const args of [['--version'], ['-v'], ['--version', '--help'], ['--help', '-v'], ['--version', 'no-such-file.js'], ['--expose-gc', '--version']]) assert.deepStrictEqual(run(args), wanted, args.join(' '));
assert.deepStrictEqual(run(['--version'], { NODE_OPTIONS: '--expose-gc' }), wanted);
const wrong = run(['--version'], { NODE_OPTIONS: '--no-such-option' });
assert.strictEqual(wrong.status, 9);
assert.match(wrong.stderr, /--no-such-option is not allowed in NODE_OPTIONS/);
// nobody reads the answer
assert.strictEqual(spawnSync('sh', ['-c', '"$0" --version | true; "$0" --version >&-', process.execPath], { env }).status, 0);
