// What a TLS connection keeps: a small piece of a Buffer's pool must not keep the pool of 64 KB for as long as the connection or its session lives.
const assert = require('assert'), fs = require('fs'), path = require('path'), tls = require('tls'), { once } = require('events');
const certs = path.join(__dirname, 'certs'), key = fs.readFileSync(path.join(certs, 'rsa.key')), cert = fs.readFileSync(path.join(certs, 'rsa.pem'));
require('v8').setFlagsFromString('--expose-gc');
const gc = require('vm').runInNewContext('gc');

async function kept(maxVersion) {
  const theirs = [], ours = [], sessions = [];
  const server = tls.createServer({ key, cert, maxVersion }, (s) => { theirs.push(s); s.on('data', (d) => s.write(d)); s.on('error', () => {}); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const open = async () => {
    const c = tls.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false });
    c.on('session', (s) => sessions.push(s));
    await once(c, 'secureConnect');
    c.write('hello');
    await once(c, 'data');
    ours.push(c);
  };
  for (let i = 0; i < 5; i++) await open();
  gc();
  const before = process.memoryUsage().arrayBuffers, n = 40;
  for (let i = 0; i < n; i++) await open();
  await new Promise((r) => setTimeout(r, 20));
  gc();
  const each = (process.memoryUsage().arrayBuffers - before) / n;
  for (const s of [...ours, ...theirs]) s.destroy();
  server.close();
  assert.ok(sessions.length > 0);
  return each;
}
(async () => {
  for (const v of ['TLSv1.2', 'TLSv1.3']) { const each = await kept(v); assert.ok(each < 24 * 1024, `${v}: ${each} bytes for both ends of a connection`); }
  console.log('ok');
})();
