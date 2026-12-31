// what the applications do with the library, without their packages: JSON in and out, two headers
const http = require('node:http'); const out = JSON.stringify({ id: 12, name: 'a product', price: 3.5, tags: ['a', 'b'] });
const s = http.createServer((q, r) => { const done = () => { r.setHeader('X-Powered-By', 'x'); r.setHeader('Content-Type', 'application/json; charset=utf-8'); r.setHeader('Content-Length', Buffer.byteLength(out)); r.setHeader('ETag', 'W/"5"'); r.statusCode = 200; r.end(out); };
  if (q.method === 'POST') { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { JSON.parse(Buffer.concat(b).toString()); done(); }); } else done(); });
s.listen(0, '127.0.0.1', () => console.log(s.address().port));
