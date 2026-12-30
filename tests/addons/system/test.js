'use strict';
const a = require('./build/binding.node'), fs = require('fs'), net = require('net'), os = require('os');
process.env.BODE_TEST = 'é1';
require('async_hooks').createHook({ init(id, type) { if (/^-?\d+$/.test(type)) fs.writeSync(1, `work ${type}\n`); } }).enable();
const server = net.createServer().listen(0, '127.0.0.1', () => {
  const file = fs.openSync(__filename);
  console.log(a.look(file, server._handle.fd, 9999), a.work());
  console.log(os.networkInterfaces(), os.availableParallelism(), os.cpus().map((c) => [c.model, c.speed > 0, Object.keys(c.times)]));
  server.close();
  a.ring((said) => console.log(said));
});
