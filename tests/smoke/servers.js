// The short ways of servers and async code against the long ones: heads read in one pass, writes without Buffers, many descriptors,
// async functions that run on the caller's stack until they wait, Promise.all without functions of its own. Node prints the same.
'use strict';
const assert = require('assert');
const http = require('http');
const net = require('net');
const hooks = require('async_hooks');
const vm = require('vm');

const out = [];
const say = (...a) => out.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

/** Sends text to a server in parts, a turn apart, and gives what comes back until the end. */
function talk(port, parts) {
  return new Promise((resolve, reject) => {
    let got = '';
    const s = net.connect(port, '127.0.0.1');
    s.setEncoding('latin1');
    s.on('data', (d) => { got += d; });
    s.on('error', reject);
    s.on('close', () => resolve(got.replace(/Date: [^\r]+/g, 'Date: X')));
    s.on('connect', async () => { for (const p of parts) { s.write(p, 'latin1'); await new Promise((r) => setTimeout(r, 5)); } });
  });
}

async function heads() {
  const server = http.createServer((q, r) => {
    let body = '';
    q.setEncoding('utf8');
    q.on('data', (d) => { body += d; });
    q.on('end', () => {
      say(q.method, q.url, q.httpVersion, q.headers, q.rawHeaders.length, q.rawTrailers, body);
      const [, how] = q.url.split('/');
      if (how === 'text') { r.setHeader('X-A', 'é'); r.end('grüße €'); }
      else if (how === 'bytes') { r.setHeader('Content-Type', 'x/y'); r.setHeader('X-N', 12); r.setHeader('X-L', ['a', 'b']); r.end(Buffer.from('bytes')); }
      else if (how === 'number') { r.setHeader('Content-Length', 3); r.setHeader('X-F', 1.5); r.end('abc'); }
      else if (how === 'parts') { r.write('one', 'latin1'); r.write(Buffer.from('two')); r.write('dr€i'); r.write('00ff', 'hex'); r.end('end'); }
      else if (how === 'close') { r.setHeader('Connection', 'close'); r.end('bye'); }
      else if (how === 'head') { r.writeHead(201, 'Made', { 'A-B': '1', 'Date': 'never' }); r.end(); }
      else if (how === 'name') { r.setHeader('Content-Disposition', 'attachment; filename="é"'); r.end('x'); }
      else r.end();
    });
  });
  server.maxHeadersCount = 40;
  server.on('clientError', (e, s) => { say('clientError', e.code); s.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), end = 'Connection: close\r\n\r\n', host = 'Host: h\r\n';
  const many = Array.from({ length: 60 }, (_, i) => `X-${i}: ${i}\r\n`).join('');
  for (const parts of [
    [`GET /text HTTP/1.1\r\n${host}${end}`],
    [`GET /text HTTP/1.1\r\n${host}\r\nGET /bytes HTTP/1.1\r\n${host}\r\nGET /number HTTP/1.1\r\n${host}${end}`], // one after the other in a packet
    [`GET /parts HTTP/1.1\r\n${host}${end}`], [`HEAD /text HTTP/1.1\r\n${host}${end}`], [`GET /close HTTP/1.1\r\n${host}\r\n`],
    [`GET /head HTTP/1.1\r\n${host}${end}`], [`GET /name HTTP/1.1\r\n${host}${end}`],
    [`GET /old HTTP/1.0\r\n\r\n`], ['GET /old HTTP/1.0\r\nConnection: keep-alive\r\n\r\n', `GET /text HTTP/1.0\r\n\r\n`],
    [`GET /sp`, `lit HTTP/1.`, `1\r\nHo`, `st: h\r`, `\nA:`, ` b\r\n${end}`],
    [`POST /length HTTP/1.1\r\n${host}Content-Length: 5\r\n${end}`, 'he', 'llo'],
    [`POST /chunks HTTP/1.1\r\n${host}Transfer-Encoding: chunked\r\n${end}5\r\nhel`, `lo\r\n3;x=y\r\n!!!\r\n0\r\nT: 1\r\n\r\n`],
    [`GET /many HTTP/1.1\r\n${host}${many}${end}`], [`GET /odd HTTP/1.1\r\nhOsT:h\r\nA:\t b \t\r\nA: c\r\nCookie: a=1\r\nCookie: b=2\r\nSet-Cookie: x\r\nX-\xe9: 1\r\n${end}`],
    [`GET /odd HTTP/1.1\r\nHost: h\r\nA: \xe9\xff\r\nB:\r\nSet-Cookie: x\r\nSet-Cookie: y\r\n__proto__: z\r\n${end}`],
    [`GET /bad HTTP/1.1\r\n${host}A : b\r\n${end}`], [`GET /bad HTTP/1.1\r\n${end}`], ['GET\r\n\r\n'], [`GET /bad HTTP/1.1\r\n${host}Content-Length: 1\r\nContent-Length: 2\r\n${end}`],
    [`BREW /pot HTTP/1.1\r\n${host}${end}`], [`GET /ctl HTTP/1.1\r\n${host}A: b\x01c\r\n${end}`],
  ]) say(await talk(port, parts));
  server.close();
}

async function bigWrites() {
  // more than a socket takes at once, in every encoding, while the other side is slow
  const sizes = [];
  const server = net.createServer((s) => {
    s.cork();
    let sent = 0;
    for (let i = 0; i < 40; i++) {
      const text = String.fromCharCode(65 + i % 26, 0xe9, 0x20ac).repeat(20000 + i);
      const enc = ['utf8', 'latin1', 'utf16le', undefined][i % 4];
      s.write(text, enc, () => { sent++; });
      if (i % 5 === 0) s.write(Buffer.alloc(1000 + i, i));
      if (i % 7 === 0) { s.uncork(); s.cork(); }
    }
    s.uncork();
    s.end('fin', () => { sizes.push(sent, s.bytesWritten); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const hash = require('crypto').createHash('sha256');
  let n = 0;
  const c = net.connect(server.address().port, '127.0.0.1');
  for await (const d of c) { n += d.length; hash.update(d); if (n % 3 === 0) await new Promise((r) => setTimeout(r, 1)); }
  await new Promise((r) => server.close(r));
  say('big', n, hash.digest('hex'), sizes);
}

async function manySockets() {
  const N = 60;
  let open = 0;
  const server = net.createServer((s) => { open++; s.on('data', (d) => { s.pause(); s.write(d); setImmediate(() => s.resume()); }); s.on('close', () => open--); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const all = await Promise.all(Array.from({ length: N }, (_, i) => new Promise((ok) => { const s = net.connect(server.address().port, '127.0.0.1', () => ok(s)); s.id = i; })));
  let sum = 0;
  for (let round = 0; round < 5; round++) {
    // some leave, and their numbers go to those that come
    for (let i = round; i < N; i += 7) {
      await new Promise((ok) => { all[i].on('close', ok); all[i].destroy(); });
      all[i] = await new Promise((ok) => { const s = net.connect(server.address().port, '127.0.0.1', () => ok(s)); });
    }
    await Promise.all(all.map((s, i) => new Promise((ok) => { s.once('data', (d) => { sum += Number(d); ok(); }); s.write(String(i)); })));
  }
  const file = await require('fs').promises.readFile(__filename, 'utf8');
  const child = require('child_process').spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdin.end(file.slice(0, 1000));
  let echoed = '';
  for await (const d of child.stdout) echoed += d;
  for (const s of all) s.destroy();
  await new Promise((r) => server.close(r));
  say('many', sum, open, echoed === file.slice(0, 1000));
}

async function frames() {
  const order = [];
  const at = (x) => { order.push(x); return x; };
  const early = async (x) => { at('early'); if (x) throw new Error('early'); return 1; };
  const cleans = async () => { try { at('try'); await null; at('tried'); throw new TypeError('t'); } catch (e) { at(e.name); await 0; return 'caught'; } finally { at('finally'); await 0; at('last'); } };
  const bare = async function() { return this; };
  const args = async function(a, b = a + 1, ...c) { arguments[0] = 9; await 0; return [a, b, c, arguments.length]; };
  const nested = async (n) => (n === 0 ? 0 : 1 + await nested(n - 1));
  const thenable = { then(ok) { at('then'); ok('thenable'); } };
  const inTry = async () => { try { return await early(true); } catch (e) { return `in ${e.message}`; } };
  const noAwait = async () => { try { return early(true); } catch { return 'never'; } };
  const first = early(false).then(() => at('first'));
  at('sync');
  await Promise.all([first, cleans().then(at)]);
  say(order);
  say(await inTry(), await noAwait().catch((e) => `out ${e.message}`), await bare.call('s') === 's', await args(1), await args(1, 5, 6, 7), await nested(300), await thenable);
  for (let i = 0; i < 3000; i++) { if (await nested(2) !== 2 || await inTry() !== 'in early') throw new Error('wrong'); }
  class A { async m() { return `m${this.x}`; } } class B extends A { constructor() { super(); this.x = 1; } async m() { const f = async () => `${await super.m()}!`; return f(); } }
  say(await new B().m());
  const trace = async () => { await 0; throw new Error('trace'); }, outer = async () => { await trace(); };
  say((await outer().catch((e) => e.stack)).split('\n').slice(0, 3).map((l) => l.replace(/\(.*/, '')));
  say((await Promise.all([1, outer()]).catch((e) => e.stack)).split('\n').slice(0, 4).map((l) => l.replace(/\(.*[\\/].*/, '')));
}

async function together() {
  const never = { then() {} }, bad = { get then() { throw new Error('getter'); } };
  say(await Promise.all([]), await Promise.all([1, Promise.resolve(2), { then(ok) { ok(3); } }, new Promise((r) => setTimeout(r, 2, 4))]));
  say(await Promise.allSettled([1, Promise.reject(2), bad, { then(a, b) { b(4); a(5); } }]).then((l) => l.map((x) => ({ ...x, reason: String(x.reason) }))));
  say(await Promise.any([Promise.reject(1), never, Promise.resolve(3)]), await Promise.any([Promise.reject(1), Promise.reject(2)]).catch((e) => [e.name, e.errors, e.message]), await Promise.race([never, 7, 8]));
  say(await Promise.all([1, Promise.reject(5), Promise.reject(6)]).catch((e) => e));
  let calls = 0;
  const then = Promise.prototype.then, resolve = Promise.resolve;
  Promise.prototype.then = function(...a) { calls++; return then.apply(this, a); };
  const patched = Promise.all([1, 2, 3]);
  Promise.prototype.then = then;
  const seen = [];
  Promise.resolve = function(x) { seen.push(x); return resolve.call(this, x); };
  const other = Promise.all([4, 5]);
  Promise.resolve = resolve;
  say(await patched, calls, await other, seen);
  class P extends Promise { static made = 0; constructor(f) { super(f); P.made++; } }
  const p = P.all([1, P.resolve(2)]);
  say(p instanceof P, await p, P.made > 2);
  say(await Promise.all(vm.runInNewContext('[1, Promise.resolve(2)]')), await vm.runInNewContext('(async () => [await Promise.all([1, Promise.resolve(2)])].flat())()'));
}

async function hooked() {
  const events = [];
  const ids = new Map(); // numbers differ, their order does not
  const id = (n) => { if (!ids.has(n)) ids.set(n, ids.size); return ids.get(n); };
  const h = hooks.createHook({ init(a, type, t) { if (type === 'PROMISE') events.push(`init ${id(a)}`); }, before(a) { if (ids.has(a)) events.push(`before ${id(a)}`); }, after(a) { if (ids.has(a)) events.push(`after ${id(a)}`); } });
  const f = async (n) => { await 0; if (n === 1) h.enable(); await 0; if (n === 1) { await f(0); h.disable(); } return n; };
  await f(1);
  say(events);
  const store = new hooks.AsyncLocalStorage();
  const g = async (n) => { const a = store.getStore(); await 0; const b = store.getStore(); await new Promise((r) => setImmediate(r)); return [n, a, b, store.getStore()]; };
  say(await Promise.all([store.run('x', g, 1), store.run('y', g, 2), g(3)]));
}

(async () => {
  for (const f of [heads, bigWrites, manySockets, frames, together, hooked]) { say(`-- ${f.name}`); await f(); }
  if (process.argv.includes('--print')) console.log(out.join('\n'));
  const hash = require('crypto').createHash('sha256').update(out.join('\n')).digest('hex').slice(0, 16);
  console.log('servers', out.length, hash);
  assert.ok(true);
})();
