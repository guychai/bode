'use strict';
// Loaded before each application and target.js: connections stay open while the other binaries have their turn.
const http = require('node:http'), { createServer } = http;
process.on('SIGTERM', () => process.exit()); // (a profile is written then)
http.createServer = function(...args) { const server = createServer(...args); server.keepAliveTimeout = 0; return server; };
require('node:module').syncBuiltinESMExports();
