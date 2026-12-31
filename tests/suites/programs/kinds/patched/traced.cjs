// A program that dd-trace watches: what it makes of a request, sent to a server of our own in the place of its agent.
const http = require('http'), zlib = require('zlib');
const got = [];
const agent = http.createServer((q, s) => { const all = []; q.on('data', (d) => all.push(d)).on('end', () => { if (/traces/.test(q.url)) got.push([q.method, Number(q.headers['x-datadog-trace-count'] ?? 0) > 0, Buffer.concat(all)]); s.setHeader('content-type', 'application/json'); s.end('{"rate_by_service":{}}'); }); });
agent.listen(0, '127.0.0.1', async () => {
  const tracer = require('dd-trace').init({ url: `http://127.0.0.1:${agent.address().port}`, flushInterval: 50, startupLogs: false, telemetry: { enabled: false }, remoteConfig: { enabled: false }, runtimeMetrics: false, service: 'ours' });
  const express = require('express'), app = express();
  app.get('/a/:id', async (q, s) => { await tracer.trace('inner', async (span) => { span.setTag('id', q.params.id); await new Promise((r) => setTimeout(r, 5)); }); s.json({ span: tracer.scope().active() !== null }); });
  app.get('/bad', () => { throw new TypeError('bad'); });
  app.use((e, q, s, next) => { s.status(500).end(e.message); });
  const server = app.listen(0, '127.0.0.1', async () => {
    const at = `http://127.0.0.1:${server.address().port}`;
    console.log(await (await fetch(`${at}/a/7`)).text(), (await fetch(`${at}/bad`)).status);
    for (let i = 0; i < 100 && !(Buffer.concat(got.map((g) => g[2])).includes('inner') && Buffer.concat(got.map((g) => g[2])).includes('TypeError')); i++) await new Promise((r) => setTimeout(r, 50));
    const text = Buffer.concat(got.map((g) => g[2])).toString('latin1');
    console.log(['express.request', 'express.middleware', 'inner', '/a/:id', 'TypeError', 'web.request', 'http.request', 'router.middleware', 'ours', 'http.status_code', 'nothing of ours'].map((s) => `${s}: ${text.includes(s)}`).join('\n'));
    process.exit(0);
  });
});
