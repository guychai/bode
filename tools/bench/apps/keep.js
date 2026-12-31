'use strict';
// Loaded before each application: connections stay open while the other binaries have their turn.
const http = require('node:http'), { createServer } = http;
http.createServer = function(...args) { const server = createServer(...args); server.keepAliveTimeout = 0; return server; };
require('node:module').syncBuiltinESMExports();
