'use strict';
// Loaded before the application; says which process it is, for the client that starts the sampler
require('node:fs').writeFileSync('/tmp/pid', String(process.pid));
const http = require('node:http'), { createServer } = http;
http.createServer = function(...args) { const server = createServer(...args); server.keepAliveTimeout = 0; return server; };
require('node:module').syncBuiltinESMExports();
process.on('SIGTERM', () => process.exit());
