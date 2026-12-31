// Messages with `serialization: 'advanced'`: of objects that stand for native ones the own properties are sent, and the bytes are those of Node, so that either may be at the other end.
'use strict';
const { fork, spawn } = require('child_process'), { MessageChannel } = require('worker_threads'), vm = require('vm'), util = require('util'), { createSecretKey } = require('crypto');
if (process.argv[2]) {
  process.on('message', (m) => {
    if (m === 'end') { process.disconnect(); return; }
    console.log(util.inspect(m, { depth: 5, breakLength: Infinity }), Array.isArray(m) && m[0] === m[1] && typeof m[0] === 'object');
    process.send(m);
  });
  return;
}
const port = () => { const { port1 } = new MessageChannel(); port1.mine = { deep: [1, port1.constructor.name] }; return port1; }, p = port();
const messages = [{ p: port(), a: 1 }, [p, p], { key: createSecretKey(Buffer.from('a')), script: new vm.Script('1'), after: 'x' }, [Buffer.from('ab'), new Uint8Array(2), new Uint16Array([1, 2]), new Float64Array([1.5])],
  { odd: 'é'.repeat(3), one: Buffer.from('c'), two: new Uint32Array([7]), port: port(), view: new Uint8Array(1) }, new Map([[port(), Buffer.from('z')]]), new Uint8Array(3).subarray(1), 'end'];
const child = fork(__filename, ['child'], { serialization: 'advanced', stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
let back = 0;
child.on('message', (m) => { back++; });
for (const m of messages) child.send(m);
try { child.send({ f() {} }); } catch (e) { console.log(e.name, e.message.split('\n')[0]); }
child.on('close', () => {
  console.log(back, 'came back');
  // the bytes themselves
  const reader = spawn('sh', ['-c', 'head -c 137 <&3 | od -An -v -tx1'], { stdio: ['ignore', 'pipe', 'inherit', 'ipc'], serialization: 'advanced' });
  reader.stdout.setEncoding('latin1').on('data', (t) => process.stdout.write(t));
  for (const m of [Buffer.from('ab'), new Uint16Array(2), { port: port(), n: 1 }, new DataView(new ArrayBuffer(3)), { s: new vm.Script('1') }]) reader.send(m);
});
