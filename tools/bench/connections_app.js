'use strict';
// One end of what tools/bench/connections.mjs measures: `server FILE PACKAGES` opens a server of each kind, `client FILE PACKAGES` does what it is told. Both answer lines of JSON
// with lines of JSON; FILE has the certificates.
const fs = require('node:fs'), tls = require('node:tls'), https = require('node:https'), http2 = require('node:http2');
const [,, role, file, packages] = process.argv;
const pki = JSON.parse(fs.readFileSync(file, 'utf8'));
let ws;
try { ws = require(require.resolve('ws', { paths: [packages] })); } catch { /* not installed: those kinds are left out */ }
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const usage = () => { const { user, system } = process.cpuUsage(), { rss } = process.memoryUsage(); return { user, all: user + system, rss }; };
const small = Buffer.alloc(100, 'a'), bodies = { '100': small, '1k': Buffer.alloc(1024, 'b'), '100k': Buffer.alloc(102400, 'c') };

async function serve() {
  const ports = {}, open = (name, server) => new Promise((done) => { server.listen(0, '127.0.0.1', () => { ports[name] = server.address().port; done(); }); });
  for (const name of ['ec', 'rsa']) {
    const { key, cert } = pki[name];
    await open(`tls-${name}`, tls.createServer({ key, cert }, (s) => { s.on('error', () => {}).on('end', () => s.end()).resume(); }));
  }
  const answer = (req, res) => { const body = bodies[req.url.slice(1)]; res.setHeader('content-type', 'text/plain'); res.setHeader('content-length', body.length); res.end(body); };
  const { key, cert } = pki.ec, https1 = https.createServer({ key, cert }, answer);
  https1.keepAliveTimeout = 0;
  await open('https', https1);
  await open('h2', http2.createSecureServer({ key, cert, maxSessionMemory: 1000 }, answer));
  await open('h2c', http2.createServer({ maxSessionMemory: 1000 }, answer));
  if (ws) for (const [name, perMessageDeflate] of [['ws', false], ['wsz', { threshold: 0 }]]) {
    const s = new ws.WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate });
    s.on('connection', (c) => c.on('message', (d, binary) => c.send(d, { binary })));
    await new Promise((done) => s.on('listening', done));
    ports[name] = s.address().port;
  }
  return ports;
}

/** `n` times `one()`, `width` at a time. */
async function times(n, width, one) { await Promise.all(Array.from({ length: Math.min(width, n) }, async (_, i) => { while (n-- > 0) await one(i); })); }
const kept = new Map(); // connections and sessions that stay, by server and what is done there
const keep = async (name, make) => { let v = kept.get(name); if (v === undefined) kept.set(name, v = await make()); return v; };
const connect = (o, session) => new Promise((done, fail) => {
  let got;
  const s = tls.connect({ port: o.port, host: '127.0.0.1', servername: 'localhost', ca: pki[o.cert].ca, ecdhCurve: o.group, session: session === undefined ? undefined : session });
  s.on('error', fail).on('session', (x) => { got = x; if (session === undefined && o.wants) s.end(); }).on('close', () => done(got)).resume();
  s.on('secureConnect', () => { if (s.isSessionReused() !== (session !== undefined)) fail(new Error('the session is not as asked for')); if (!o.wants) s.end(); });
});
const does = {
  async handshake(o) { await times(o.n, 4, () => connect(o)); },
  async resume(o) { const session = await keep(`session ${o.port}`, () => connect({ ...o, wants: true })); await times(o.n, 4, () => connect(o, session)); },
  async https(o) {
    const agent = await keep(`agent ${o.port}`, () => new https.Agent({ keepAlive: true, maxSockets: 16, ca: pki.ec.ca, servername: 'localhost' }));
    await times(o.n, 16, () => new Promise((done, fail) => {
      https.get({ port: o.port, host: '127.0.0.1', path: `/${o.body}`, agent }, (res) => { let n = 0; res.on('data', (d) => { n += d.length; }).on('end', () => (n === bodies[o.body].length ? done() : fail(new Error(`${n} bytes`)))); }).on('error', fail);
    }));
  },
  async h2(o) {
    const c = await keep(`h2 ${o.port}`, () => http2.connect(`${o.secure ? 'https' : 'http'}://localhost:${o.port}`, { ca: pki.ec.ca, maxSessionMemory: 1000, lookup: (h, x, cb) => (x.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) }));
    await times(o.n, o.streams, () => new Promise((done, fail) => {
      let n = 0;
      c.request({ ':path': `/${o.body}` }).on('data', (d) => { n += d.length; }).on('end', () => (n === bodies[o.body].length ? done() : fail(new Error(`${n} bytes`)))).on('error', fail);
    }));
  },
  async ws(o) {
    const all = await keep(`ws ${o.port}`, () => Promise.all(Array.from({ length: 16 }, () => new Promise((done, fail) => { const c = new ws.WebSocket(`ws://127.0.0.1:${o.port}`, { perMessageDeflate: o.zip ? { threshold: 0 } : false }); c.on('open', () => done(c)).on('error', fail); }))));
    const text = JSON.stringify(Array.from({ length: o.rows }, (_, id) => ({ id, name: `name ${id * 7919 % 1000}` })));
    await times(o.n, 16, (i) => new Promise((done) => { all[i].once('message', done); all[i].send(text); }));
  },
};

(async () => {
  say(role === 'server' ? { ports: await serve() } : { ready: true });
  let rest = '';
  process.stdin.setEncoding('utf8').on('data', async (t) => {
    rest += t;
    for (let at; (at = rest.indexOf('\n')) >= 0;) {
      const o = JSON.parse(rest.slice(0, at));
      rest = rest.slice(at + 1);
      const before = usage(), begun = performance.now();
      try { if (o.does) await does[o.does](o); const after = usage(); say({ ...after, took: { user: after.user - before.user, all: after.all - before.all }, ms: performance.now() - begun }); } catch (e) { say({ error: String(e?.stack ?? e) }); }
    }
  }).on('end', () => process.exit());
})();
