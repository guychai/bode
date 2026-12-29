// Some modules read options while they were loaded: an application with a startup snapshot that has them loaded already started with the defaults of TLS
// whatever --tls-min-v1.3 or --tls-cipher-list said, with `__proto__` in spite of --disable-proto, and so on. Compares it with a program that is not from
// a snapshot. Prints "ok".
//   bode tests/smoke/late_options.js
'use strict';
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');

const probe = `
const tls = require('tls'), crypto = require('crypto'), v8 = require('v8'), http = require('http'), vm = require('vm'), ffi = process.getBuiltinModule('node:ffi');
// whatever is kept once it has been asked for, is asked for
const look = () => {
  const attempt = (f) => { try { return f(); } catch (err) { return err.code ?? err.name; } };
  return {
    ciphers: tls.DEFAULT_CIPHERS, list: crypto.constants.defaultCipherList, min: tls.DEFAULT_MIN_VERSION, max: tls.DEFAULT_MAX_VERSION, extra: tls.getCACertificates('extra').length, header: http.maxHeaderSize,
    proto: attempt(() => typeof ({}).__proto__), hasProto: '__proto__' in {}, inContext: attempt(() => vm.runInNewContext('typeof ({}).__proto__')), evals: attempt(() => (0, eval)('1')), made: attempt(() => Function('return 1')()),
    frozen: Object.isFrozen(Array.prototype), sockets: typeof WebSocket, native: attempt(() => typeof process.dlopen({ exports: {} }, '/nonexistent')), memory: attempt(() => ffi?.getInt8(0n)),
  };
};
const say = () => console.log(JSON.stringify(look()));
if (v8.startupSnapshot.isBuildingSnapshot()) { look(); v8.startupSnapshot.setDeserializeMainFunction(say); } else say();
`;
// a certificate of nobody
const authority = `-----BEGIN CERTIFICATE-----
MIIBeDCCAR+gAwIBAgIUeUS7Qu1EWpQAETm1UX68FCgOGiYwCgYIKoZIzj0EAwIwETEPMA0GA1UEAwwGbm9ib2R5MCAXDTI2MTIyOTA0NDM0NFoYDzIxMjYxMjA1MDQ0MzQ0WjARMQ8wDQYDVQQDDA
Zub2JvZHkwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASoNv72dTinCFlNPefXlyHLLPL49+FnpvMHSrw1tMA3f2G1rQGmyqRhUYgst2+7N4gAKXUTt5MB6xjY67X5rTkjo1MwUTAdBgNVHQ4EFgQU
w+IOlDlrC2IMABfq/eiaphtkV00wHwYDVR0jBBgwFoAUw+IOlDlrC2IMABfq/eiaphtkV00wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiANmktGbO9n58i2hg+JxDGBV77KvfGkpW
OJV5IgxJ0z5QIgKpxXsgTFoPVWno/XwFM62inYxwAY8SKln7cljnxDjyY=
-----END CERTIFICATE-----
`;
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'late-options-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
const main = file('main.js', probe), app = path.join(dir, 'app'), extra = file('ca.pem', authority);
const run = (program, args, env) => { const r = spawnSync(program, args, { encoding: 'utf8', env: { ...process.env, ...env } }); return r.stdout.startsWith('{') ? JSON.parse(r.stdout) : { failed: `${r.status} ${r.stderr}` }; };
const cases = [[], ['--tls-min-v1.3'], ['--tls-max-v1.2'], ['--tls-cipher-list=ECDHE-RSA-AES128-GCM-SHA256'], ['--max-http-header-size=99'], ['--disable-proto=delete'], ['--disable-proto=throw'],
  ['--disallow-code-generation-from-strings'], ['--frozen-intrinsics'], ['--no-experimental-websocket'], ['--no-addons'], ['--permission'], { NODE_EXTRA_CA_CERTS: extra }];
const seen = new Set();
let failed = false;
for (const c of cases) {
  const args = Array.isArray(c) ? ['--experimental-ffi', ...c] : ['--experimental-ffi'], env = Array.isArray(c) ? {} : c;
  const config = file('sea.json', JSON.stringify({ main, output: app, useSnapshot: true, disableExperimentalSEAWarning: true, execArgv: args }));
  // (made without the options, which only the application has)
  const built = spawnSync(process.execPath, ['--experimental-ffi', '--build-sea', config], { encoding: 'utf8' });
  if (built.status !== 0) { console.log(built.stderr); failed = true; continue; }
  const wanted = run(process.execPath, [...args, main], env), got = run(app, [], env);
  seen.add(JSON.stringify(wanted));
  for (const key of Object.keys({ ...wanted, ...got })) if (wanted[key] !== got[key]) { failed = true; console.log(`${JSON.stringify(c)}: ${key} is ${got[key]} and not ${wanted[key]}`); }
}
if (seen.size !== cases.length) { failed = true; console.log(`only ${seen.size} of ${cases.length} cases make a difference`); }
if (failed) process.exitCode = 1; else console.log('ok');
