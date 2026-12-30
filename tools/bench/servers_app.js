'use strict';
// The servers that tools/bench/servers.mjs measures: all kinds in one process, by the first part of the path.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const [,, packages, folder] = process.argv;
const rows = Array.from({ length: 20 }, (_, i) => ({ id: i, name: `row ${i}`, price: i / 4, tags: ['a', 'b'] }));
const big = path.join(folder, 'big.txt');
if (!fs.existsSync(big)) fs.writeFileSync(big, 'x'.repeat(65536));
const page = Buffer.alloc(65536, 'y');

const kinds = {
  hello: (req, res) => res.end('hello world'),
  // what frameworks do with an answer: a head of its own, some headers, a body as bytes
  head: (req, res) => {
    res.setHeader('X-Request-Id', '1234');
    res.setHeader('Cache-Control', 'no-store');
    const body = Buffer.from(req.headers.accept ?? '');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length });
    res.end(body);
  },
  json: (req, res) => {
    let text = '';
    req.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => {
      const { from } = JSON.parse(text);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ from, rows }));
    });
  },
  // without a length: chunks
  parts: (req, res) => { for (let i = 0; i < 4; i++) res.write('a part of the answer\n'); res.end(); },
  page: (req, res) => res.end(page),
  file: (req, res) => fs.createReadStream(big).pipe(res),
};
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
let port;
kinds.proxy = (req, res) => {
  const { host, ...headers } = req.headers;
  const out = http.request({ host: '127.0.0.1', port, path: '/hello', method: req.method, headers, agent }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
  out.on('error', () => res.destroy());
  req.pipe(out);
};
kinds.fetch = async (req, res) => { const answer = await fetch(`http://127.0.0.1:${port}/hello`); res.end(await answer.text()); };
const load = (name) => { try { return require(require.resolve(name, { paths: [packages] })); } catch { return undefined; } };
const express = load('express');
if (express) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.at = 1; next(); });
  app.get('/express/users/:id', (req, res) => res.json({ id: req.params.id, q: req.query.q, rows: rows.slice(0, 5) }));
  app.post('/express/users/:id', (req, res) => res.json({ id: req.params.id, body: req.body }));
  kinds.express = app;
}
const fastify = load('fastify')?.();
if (fastify) {
  fastify.get('/fastify/users/:id', async (req) => ({ id: req.params.id, q: req.query.q, rows: rows.slice(0, 5) }));
  fastify.ready(() => { kinds.fastify = (req, res) => fastify.routing(req, res); listen(); });
}

const server = http.createServer((req, res) => {
  const at = req.url.indexOf('/', 1), kind = kinds[at < 0 ? req.url.slice(1) : req.url.slice(1, at)];
  if (kind !== undefined) return kind(req, res);
  if (req.url === '/_kinds') return res.end(JSON.stringify(Object.keys(kinds)));
  const { user, system } = process.cpuUsage(), { rss } = process.memoryUsage();
  return res.end(JSON.stringify({ cpu: user + system, user, rss }));
});
server.keepAliveTimeout = 0;
const listen = () => server.listen(0, '127.0.0.1', () => { ({ port } = server.address()); console.log(port); });
if (!fastify) listen();
