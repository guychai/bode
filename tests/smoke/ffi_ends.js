'use strict';
// A program that has loaded node:ffi leaves standard input to others when it ends, and does not wait for it. ArrayBuffers without any bytes keep the address that they were made with.
const { spawnSync } = require('child_process');
if (process.argv[2] === 'child') {
  const ffi = require('node:ffi');
  const at = ffi.getRawPointer(Buffer.from('hello'));
  const said = [];
  for (const n of [0, 2]) {
    for (const copy of [false, true]) {
      const a = ffi.toArrayBuffer(at, n, copy);
      said.push(a.byteLength, ...[a, Buffer.from(a, 0, 0), new Uint8Array(a)].map((b) => ffi.getRawPointer(b) === at));
    }
  }
  console.log(said.join());
} else {
  const r = spawnSync('sh', ['-c', '"$0" --experimental-ffi --no-warnings "$1" child; cat', process.execPath, __filename], { input: 'all of the input\n', encoding: 'utf8' });
  process.stdout.write(r.stdout + r.stderr);
}
