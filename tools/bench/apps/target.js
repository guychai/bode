'use strict';
// What stands behind passage.js; it always runs with Node.
const { products, listen } = require('./data'), large = Buffer.alloc(8 << 20, 'large ');
listen(require('node:http').createServer((req, res) => {
  if (req.url === '/large') { res.setHeader('Content-Type', 'application/octet-stream'); res.end(large); return; }
  let size = 0;
  req.on('data', (d) => { size += d.length; }).on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(req.method === 'POST' ? { size } : products.slice(0, 10))); });
}));
