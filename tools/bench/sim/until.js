// ends the server after UNTIL requests, so that the log of the JIT is written
const http = require('node:http'), { createServer } = http; let n = 0; const end = +process.env.UNTIL, drop = +process.env.DROP;
http.createServer = function(...a) { const s = createServer(...a); s.keepAliveTimeout = 0; s.prependListener('request', () => { if (++n === end) process.exit(); if (n === drop) { const { Session } = require('node:inspector'), d = new Session(); d.connect(); d.post('Debugger.enable'); d.post('Debugger.disable'); d.disconnect(); } }); return s; };
require('node:module').syncBuiltinESMExports();
