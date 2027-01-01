// The network modules of the library's image sleep until a program asks for one: whatever happened before that, they are whole then.
'use strict';
const how = process.argv[2] ?? (require('worker_threads').isMainThread ? undefined : 'worker');
const kept = [];
function work(n) { for (let i = 0; i < n; i++) { const o = { [`name${i}`]: i, text: `text ${i}`, list: [i, {}] }; if (i % 100 === 0) kept.push(o); } }
/** A request over HTTP with the modules that sleep, and a look at what they had made when the image was. */
function use(done) {
  const http = require('http'), { createHash } = require('crypto'), zlib = require('zlib'), tls = require('tls');
  const server = http.createServer((req, res) => { res.setHeader('X-Path', req.url); res.end(zlib.gzipSync('a page '.repeat(50))); });
  server.listen(0, '127.0.0.1', () => http.get({ port: server.address().port, path: '/x', agent: false }, (res) => {
    const parts = [];
    res.on('data', (d) => parts.push(d)).on('end', () => {
      server.close();
      done([res.statusCode, res.headers['x-path'], createHash('sha256').update(zlib.gunzipSync(Buffer.concat(parts))).digest('hex').slice(0, 8), tls.getCiphers().length > 10, http.METHODS.length > 30,
        typeof http.globalAgent.maxSockets, kept.every((o) => o.text === `text ${o.list[0]}` && o[`name${o.list[0]}`] === o.list[0])].join(' '));
    });
  }));
}
const ways = {
  // collections of all kinds go over what sleeps, and new objects take places beside it
  collected() { for (let i = 0; i < 4; i++) { work(20000); globalThis.gc(); } use(console.log); },
  // no stack is left when the first of them is asked for
  deep() {
    let failed = 0, first;
    const down = () => { try { down(); } catch { try { first ??= require('http'); } catch { failed++; } } };
    down();
    if (first !== undefined && first !== require('http')) console.log('another http');
    use(console.log);
  },
  // the program has changed what the library was made with
  changed() {
    Array.prototype.push = Array.prototype.splice = Object.assign = Object.keys = () => { throw new Error('taken'); };
    const http = require('http');
    console.log(typeof http.createServer, typeof require('https').request, Object.getOwnPropertyNames(require('net')).includes('Socket'));
  },
  listed() {
    const has = (name) => process.moduleLoadList.some((m) => m.endsWith(` ${name}`)), before = has('_http_server');
    require('http');
    console.log(before, has('_http_server'));
  },
  heap() { const { getHeapSnapshot } = require('v8'); let n = 0; getHeapSnapshot().on('data', (d) => { n += d.length; }).on('end', () => { globalThis.gc(); if (n < 1e5) console.log(`a snapshot of ${n} bytes`); use(console.log); }); },
  thread() { const { Worker } = require('worker_threads'); work(5000); new Worker(__filename).on('message', (text) => { console.log(text); use(console.log); }); },
  worker() { work(30000); use((text) => require('worker_threads').parentPort.postMessage(text)); },
};
if (how !== undefined) ways[how]();
else {
  const { spawnSync } = require('child_process');
  for (const way of Object.keys(ways)) {
    if (way === 'worker') continue;
    const { status, signal, stdout, stderr } = spawnSync(process.execPath, ['--expose-gc', __filename, way], { encoding: 'utf8' });
    console.log(`${way}: ${signal ?? status} ${stdout.trim().replace(/\n/g, ', ')}${stderr}`);
  }
}
