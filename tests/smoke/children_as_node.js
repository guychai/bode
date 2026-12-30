'use strict';
// spawnSync() with limits: what is read before the child is killed, and what is not waited for.
const assert = require('node:assert');
const child = require('node:child_process');
const { spawnSync } = child;

const sh = (code, options) => {
  const { error, status, signal, output } = spawnSync('sh', ['-c', code], options);
  return [error?.code, status, signal, ...output.slice(1).map((b) => b.length)];
};
// one block of 64 KiB is read, or what is left of it
assert.deepStrictEqual(sh('yes', { maxBuffer: 10 }), ['ENOBUFS', null, 'SIGTERM', 65536, 0]);
assert.deepStrictEqual(sh('yes | head -c 100; (sleep 0.2; yes | head -c 100000) & exit 3', { maxBuffer: 1000 }), ['ENOBUFS', 3, null, 65536, 0]);
assert.deepStrictEqual(sh('printf 123456', { maxBuffer: 6 }), [undefined, 0, null, 6, 0]);
assert.deepStrictEqual(sh('cat', { input: 'x'.repeat(300000) }), [undefined, 0, null, 300000, 0]);

// the time is up although the child has ended: somebody else has its output
assert.deepStrictEqual(sh('echo a; sleep 3 & exit 3', { timeout: 300 }), ['ETIMEDOUT', 3, null, 2, 0]);
// a child that does not read its input
assert.deepStrictEqual(sh('exit 0', { input: 'x'.repeat(3e6) }), ['EPIPE', 0, null, 0, 0]);

// arguments are given back as they were, an empty folder is none for spawnSync(), no input is no input, and a short list of streams is filled up
const started = child.spawn('true', [1, null]);
assert.deepStrictEqual(started.spawnargs, ['true', 1, null]);
assert.throws(() => child.spawnSync('true', [Symbol('a')]), { message: 'Cannot convert a Symbol value to a string' });
assert.strictEqual(child.spawnSync('true', { cwd: '' }).error.code, 'ENOENT');
for (const input of [0, NaN, '']) assert.strictEqual(child.spawnSync('cat', { input }).status, 0);
const streams = ['pipe'];
child.spawnSync('true', { stdio: streams });
assert.deepStrictEqual(streams, ['pipe', undefined, undefined]);
// what the system refuses is said of the program, whoever it was to run for
assert.strictEqual(child.spawnSync('true', { uid: -1 }).error.code, 'EINVAL');
if (process.getuid() !== 0) for (const id of ['uid', 'gid']) assert.strictEqual(child.spawnSync('true', { [id]: 0 }).error.code, 'EPERM');
assert.strictEqual(child.spawnSync('id', ['-u'], { uid: process.getuid(), encoding: 'utf8' }).stdout, `${process.getuid()}\n`);
console.log('ok');
