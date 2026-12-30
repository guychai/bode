// Long runs of spaces inside a text take no time in the square of their number; and `%` functions of V8 in code that a program makes.
'use strict';
const assert = require('assert'), url = require('url'), { MIMEType } = require('util');
process.removeAllListeners('warning');
const spaces = ' '.repeat(200000), began = performance.now();
assert.strictEqual(new URL(`${spaces}http://a/${spaces}x\u0001 \n`).href, `http://a/${'%20'.repeat(200000)}x`);
assert.strictEqual(url.parse(`\ufeff http://a/b${spaces}\xa0`).href, 'http://a/b');
assert.throws(() => new TextDecoder(`utf${spaces}8`), { code: 'ERR_ENCODING_NOT_SUPPORTED' });
assert.throws(() => new MIMEType(`text/a${spaces}b`), { code: 'ERR_INVALID_MIME_SYNTAX' });
assert(performance.now() - began < 5000);
assert.strictEqual(new TextDecoder(' \f utf-8\n').encoding, 'utf-8');

require('v8').setFlagsFromString('--allow-natives-syntax');
const f = (x) => x + 1;
new Function('f', '%PrepareFunctionForOptimization(f); f(1); %OptimizeFunctionOnNextCall(f); f(2);')(f);
assert.strictEqual(new Function('f', 'return %ActiveTierIsTurbofan(f)')(f), true);
