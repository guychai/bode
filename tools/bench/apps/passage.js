'use strict';
// http-proxy in front of another server (target.js), whose port is the argument.
const proxy = require('http-proxy').createProxyServer({ target: `http://127.0.0.1:${process.argv[2]}`, agent: new (require('node:http').Agent)({ keepAlive: true }), xfwd: true });
proxy.on('proxyReq', (out) => out.setHeader('X-Passed', 'yes'));
proxy.on('proxyRes', (answer) => { answer.headers['x-by'] = 'passage'; });
const { listen } = require('./data');
listen(require('node:http').createServer((req, res) => proxy.web(req, res, {}, (e) => { if (res.headersSent) res.destroy(e); else { res.statusCode = 502; res.end(String(e.stack)); } })));
