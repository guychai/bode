'use strict';
// Loaded before each application: connections stay open while the other binaries have their turn.
const http = require('node:http'), { createServer } = http;
process.on('SIGTERM', () => process.exit()); // (a profile is written then)
http.createServer = function(...args) { const server = createServer(...args); server.keepAliveTimeout = 0; return server; };
require('node:module').syncBuiltinESMExports();
// SIGUSR2: all machine code goes, once (a debugger that comes and leaves does that)
if (process.env.DROP) process.on('SIGUSR2', () => { const { Session } = require('node:inspector'), s = new Session(); s.connect(); if (process.env.DROP !== 'not') { s.post('Debugger.enable'); s.post('Debugger.disable'); } s.disconnect(); });
