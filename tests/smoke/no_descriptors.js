'use strict';
// A process that may open no more files: each operation says EMFILE, none hangs, and once one is closed everything works again. (Asynchronous operations on
// files waited for ever: the thread pool, made with the first of them, had no descriptor to wake the event loop with, and took number 0 for one.)
const assert = require('node:assert'), fs = require('node:fs'), { spawnSync } = require('node:child_process');
if (process.argv[2] === undefined) {
  const r = spawnSync('/bin/sh', ['-c', 'ulimit -n 40; exec "$0" "$1" child', process.execPath, __filename], { encoding: 'utf8', timeout: 60000, input: 'text' });
  assert.strictEqual(r.stderr, '');
  assert.strictEqual(r.stdout, 'pbkdf2 32\nreadFile EMFILE\nstat true\nstream EMFILE\nwriteFile EMFILE\nspawn EMFILE\nlisten EMFILE\nafter true\ninput text\n');
  assert.strictEqual(r.status, 0);
  // a server closes the connections that it cannot take, hears of no error, and goes on when it can
  for (const [role, answer] of [['server', 'served'], ['inspector', 'HTTP/1.0 200 OK']]) {
    const { stdout } = spawnSync('/bin/sh', ['-c', 'ulimit -n 60; exec "$0" "$1" "$2"', process.execPath, __filename, role], { encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(stdout, `turned away 3\n${answer}\n`);
  }
  console.log('ok');
} else if (process.argv[2] !== 'child') {
  const net = require('node:net'), held = [], open = () => { try { for (;;) held.push(fs.openSync('/dev/null')); } catch { /* now there are none */ } };
  const code = `const ask = (port, then) => { let s = ''; require('net').connect(port, '127.0.0.1', function() { this.write('GET /json/version HTTP/1.1\\r\\n\\r\\n'); })
    .on('data', function(d) { s += d; this.end(); }).on('error', () => {}).on('close', () => then(s)); };
    process.on('message', ([port, n]) => { const all = []; for (let i = 0; i < n; i++) ask(port, (s) => { if (all.push(s) === n) process.send(all); }); });`;
  const client = require('node:child_process').spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const inspector = process.argv[2] === 'inspector' ? require('node:inspector') : undefined;
  const server = net.createServer((c) => { c.on('error', () => {}).on('data', () => c.end('served')); }).listen(0, '127.0.0.1', () => {
    if (inspector !== undefined) { inspector.open(0); port = Number(new URL(inspector.url()).port); server.close(); } else ({ port } = server.address());
    open();
    client.send([port, 3]);
  });
  let port;
  client.on('message', (all) => {
    if (all.length === 1) { console.log(all[0].split('\r\n', 1)[0]); server.close(); inspector?.close(); client.disconnect(); return; }
    console.log('turned away', all.filter((s) => s === '').length);
    for (const fd of held) fs.closeSync(fd);
    client.send([port, 1]);
  });
} else {
  const held = [];
  try { for (;;) held.push(fs.openSync('/dev/null')); } catch (e) { assert.strictEqual(e.code, 'EMFILE'); }
  const said = [], note = async (name, f) => { try { said.push(`${name} ${await f()}`); } catch (e) { said.push(`${name} ${e.code}`); } };
  const event = (emitter, name) => new Promise((resolve, reject) => emitter.on('error', reject).on(name, resolve));
  (async () => {
    await note('pbkdf2', async () => (await require('node:util').promisify(require('node:crypto').pbkdf2)('a', 'b', 1, 32, 'sha256')).length);
    await note('readFile', () => fs.promises.readFile(__filename));
    await note('stat', async () => (await fs.promises.stat(__filename)).isFile());
    await note('stream', () => event(fs.createReadStream(__filename), 'data'));
    await note('writeFile', () => fs.promises.writeFile('/tmp/not-written', ''));
    await note('spawn', () => event(require('node:child_process').spawn('true'), 'exit'));
    await note('listen', () => event(require('node:net').createServer().listen(0), 'listening'));
    for (const fd of held) fs.closeSync(fd);
    await note('after', async () => (await fs.promises.readFile(__filename, 'utf8')).includes('after'));
    await note('input', async () => { let text = ''; for await (const d of process.stdin) text += d; return text; });
    console.log(said.join('\n'));
  })();
}
