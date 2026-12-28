'use strict';
// Buffers keep apart, and what is written to the standard streams arrives, also when a program has taken `length`, `byteLength` and all else from Uint8Array.prototype.
const { spawnSync } = require('node:child_process');
const { openSync, closeSync, readFileSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert');

// two buffers never share a place, whatever `length` says
for (const length of [0, NaN, -8, 'x']) {
  Object.defineProperty(Uint8Array.prototype, 'length', { value: length, configurable: true });
  const made = [Buffer.from('first'), Buffer.from('SECOND'), Buffer.from('\u00e9\u20ac'), Buffer.from('616263', 'hex'), Buffer.from('last')];
  delete Uint8Array.prototype.length;
  assert.deepStrictEqual(made.map(String), ['first', 'SECOND', '\u00e9\u20ac', 'abc', 'last']);
}

const big = 300000; // more than a pipe holds
const program = `
Object.setPrototypeOf(Uint8Array.prototype, { k: 1 });
process.stdout.write('one\\n'); process.stdout.write('two \u00e9\u20ac\\n'); console.log('three');
process.stdout.write('l\u00e9\\n', 'latin1');
process.stdout.write('x'.repeat(${big}) + '\\n');
process.stdout.write('last\\n', () => { console.error('called'); });
`;
const right = Buffer.concat([Buffer.from('one\ntwo \u00e9\u20ac\nthree\n'), Buffer.from('l\u00e9\n', 'latin1'), Buffer.from('x'.repeat(big) + '\nlast\n')]);

const piped = spawnSync(process.execPath, ['-e', program]);
assert.strictEqual(piped.stderr.toString(), 'called\n');
assert.ok(piped.stdout.equals(right), 'to a pipe');

if (process.versions.bode !== undefined) { // Node itself fails when its output is a file
  const path = join(tmpdir(), `bode-output-${process.pid}`), fd = openSync(path, 'w');
  const filed = spawnSync(process.execPath, ['-e', program], { stdio: ['ignore', fd, 'pipe'] });
  closeSync(fd);
  const text = readFileSync(path);
  unlinkSync(path);
  assert.strictEqual(filed.stderr.toString(), 'called\n');
  assert.ok(text.equals(right), 'to a file');
}
