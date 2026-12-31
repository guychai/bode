'use strict';
// client PORT APP KIND WARM : one request after the other over 4 connections; after WARM of them it tells the sampler, and goes on
const net = require('node:net'), [port, app, kind, warm] = process.argv.slice(2);
const json = JSON.stringify, H = 'Host: a\r\n', get = (u) => `GET ${u} HTTP/1.1\r\n${H}\r\n`, post = (u, b, more = '') => `POST ${u} HTTP/1.1\r\n${H}${more}Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(b)}\r\n\r\n${b}`;
const query = (query, variables) => post('/', json({ query, variables }));
const APPS = {
  graph: [query('query L($n: Int) { products(first: $n) { id name price tags author { name products { id name } } } }', { n: 10 }), query('{ product(id: 7) { id name text stock author { id name mail } } }'),
    query('mutation C($to: Change!) { change(to: $to) { id stock } }', { to: { id: 4, stock: 11 } }), query('query T($t: String) { products(tag: $t, first: 5) { ...P } } fragment P on Product { id name price }', { t: 'ember' })],
  nest: [get('/products?from=20&count=20'), get('/products/12'), post('/products/orders', json({ product: 3, count: 2, note: 'soon', tags: ['a', 'b'] }), 'X-Key: open\r\n'), get('/products/77')],
};
APPS.plain = [get('/a'), get('/a'), get('/a'), get('/a')]; APPS.plainjson = APPS.nest;
const mix = APPS[app]; let n = 0, shown = false, from0;
const go = (first) => { const s = net.connect(port, '127.0.0.1'); let i = first, got = ''; s.setNoDelay();
  const send = () => { if (++n === Number(warm)) get2(); s.write(kind === 'all' ? mix[i++ % 4] : mix[kind]); };
  s.on('data', (d) => { got += d.toString('latin1'); const h = got.indexOf('\r\n\r\n'); if (h < 0) return; const m = /content-length: (\d+)/i.exec(got.slice(0, h)); if (got.length < h + 4 + Number(m[1])) return; if (!shown) { shown = true; console.error(got.slice(0, 400)); } got = ''; send(); });
  s.on('error', () => process.exit()); s.on('close', () => process.exit()); send(); };
const get2 = () => { const fs = require('node:fs'); if (process.env.STOP) { process.kill(Number(fs.readFileSync('/tmp/pid', 'utf8')), 'SIGTERM'); return; } fs.writeFileSync('/tmp/go', ''); from0 = [n, performance.now()]; setInterval(() => fs.writeFileSync(process.env.OUT + '.rate', String((n - from0[0]) / (performance.now() - from0[1]) * 1000)), 1000).unref(); };
for (let c = 0; c < Number(process.env.CONNS || 16); c++) go(c);
