'use strict';
// process: what counts as a signal, names of variables that the system does not know, and .env files that are none.
const assert = require('assert');

// a number with a fraction is no signal, least of all the one before it
for (const signal of [1.5, true, 'SIGFOO']) assert.throws(() => process.kill(process.pid, signal), { code: 'ERR_UNKNOWN_SIGNAL', message: `Unknown signal: ${signal}` });
assert.strictEqual(process.kill(String(process.pid), 0), true);

process.env['a=b'] = 'c';
process.env['=x'] = 'y';
process.env['nul\0rest'] = '1\x002';
assert.deepStrictEqual([process.env['a=b'], process.env['=x'], process.env.nul, 'a=b' in process.env], [undefined, undefined, '1', false]);
assert.ok(!Object.keys(process.env).some((k) => k.includes('=')));

assert.throws(() => process.loadEnvFile(5), { code: 'ERR_INVALID_ARG_TYPE', message: 'The "path" argument must be of type string or an instance of Buffer or URL. Received type number (5)' });
assert.throws(() => process.loadEnvFile('.'), { code: 'ERR_INVALID_ARG_TYPE', message: "Contents of '.' should be a valid string." });
assert.throws(() => process.setSourceMapsEnabled(5), { message: /^The "enabled" argument/ });

// what stands for no signal is SIGTERM
let times = 0;
process.on('SIGTERM', () => { if (++times === 2) { console.log('ok'); process.exit(); } else process.kill(process.pid, ''); });
process.kill(process.pid, null);
setTimeout(() => assert.fail('no signal came'), 5000);
