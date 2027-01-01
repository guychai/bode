'use strict';
// Handles have the names that tools look for, and types are not removed where there is no WebAssembly (--jitless).
const net = require('net'), { spawnSync } = require('child_process'), path = require('path'), os = require('os'), fs = require('fs');
const server = net.createServer((c) => { console.log('accepted', c._handle.constructor.name); c.end(); }).listen(0, () => {
  console.log('server', server._handle.constructor.name);
  const socket = net.connect(server.address().port, () => console.log('socket', socket._handle.constructor.name, Object.getPrototypeOf(socket._handle).hasOwnProperty('constructor')));
  socket.on('close', () => server.close()).resume();
});
const child = require('child_process').spawn(process.execPath, ['-e', '0']);
console.log('pipe', child.stdout._handle.constructor.name);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), file = path.join(dir, 'a.ts');
fs.writeFileSync(file, 'const x: number = 1; console.log(x);');
for (const flags of [[], ['--jitless']]) { const r = spawnSync(process.execPath, [...flags, file], { encoding: 'utf8' }); console.log(flags.join(), r.status, r.stdout.trim(), /ERR_\w+/.exec(r.stderr)?.[0]); }
fs.rmSync(dir, { recursive: true });
