// With --permission the runtime still reads what it needs for itself, as Node does: the system's certificates, those that the environment names, and the snapshot
// of the command line. The program gets no file that way: what it puts into the environment itself is refused like any other file. Prints "ok".
//   bode tests/smoke/own_files.js
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');

// a certificate of nobody
const authority = `-----BEGIN CERTIFICATE-----
MIIBeDCCAR+gAwIBAgIUeUS7Qu1EWpQAETm1UX68FCgOGiYwCgYIKoZIzj0EAwIwETEPMA0GA1UEAwwGbm9ib2R5MCAXDTI2MTIyOTA0NDM0NFoYDzIxMjYxMjA1MDQ0MzQ0WjARMQ8wDQYDVQQDDA
Zub2JvZHkwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASoNv72dTinCFlNPefXlyHLLPL49+FnpvMHSrw1tMA3f2G1rQGmyqRhUYgst2+7N4gAKXUTt5MB6xjY67X5rTkjo1MwUTAdBgNVHQ4EFgQU
w+IOlDlrC2IMABfq/eiaphtkV00wHwYDVR0jBBgwFoAUw+IOlDlrC2IMABfq/eiaphtkV00wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiANmktGbO9n58i2hg+JxDGBV77KvfGkpW
OJV5IgxJ0z5QIgKpxXsgTFoPVWno/XwFM62inYxwAY8SKln7cljnxDjyY=
-----END CERTIFICATE-----
`;
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'own-files-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
const folder = path.join(dir, 'certs');
fs.mkdirSync(folder);
const ca = file('ca.pem', authority), blob = path.join(dir, 'blob');
file('certs/one.pem', authority);

/** Runs a program. Both places of certificates are empty unless `env` says something else: what is not in it is where the system has them. */
function run(args, env = {}) {
  const { NODE_EXTRA_CA_CERTS, SSL_CERT_FILE, SSL_CERT_DIR, ...rest } = process.env;
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...rest, SSL_CERT_FILE: '', SSL_CERT_DIR: '', ...env } });
  assert.strictEqual(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}
const count = file('count.js', `
const { isMainThread, Worker, parentPort } = require('worker_threads'), tls = require('tls');
const [name, value, where] = process.argv.slice(2);
const look = () => ['system', 'extra'].map((kind) => tls.getCACertificates(kind).length);
if (!isMainThread) parentPort.postMessage(look());
else if (where === 'worker') new Worker(__filename, { env: { ...process.env, [name]: value } }).on('message', (m) => console.log(JSON.stringify(m)));
else { if (name) process.env[name] = value; console.log(JSON.stringify(look())); }
`);
const limited = ['--permission', '--allow-worker', `--allow-fs-read=${count}`];

// ---- certificates
const places = { SSL_CERT_FILE: undefined, SSL_CERT_DIR: undefined }, [ofSystem] = run([count], places);
assert.deepStrictEqual(run([...limited, count], places), [ofSystem, 0]);
assert.deepStrictEqual(run([...limited, count]), [0, 0]);
assert.deepStrictEqual(run([...limited, count], { ...places, NODE_EXTRA_CA_CERTS: ca }), [ofSystem, 1]);
assert.deepStrictEqual(run([...limited, count], { SSL_CERT_FILE: ca }), [1, 0]);
assert.deepStrictEqual(run([...limited, count], { SSL_CERT_DIR: folder }), [1, 0]);
// the same names, but given by the program: they count, and only with a permission
const allowed = ['--permission', '--allow-worker', `--allow-fs-read=${count}`, `--allow-fs-read=${dir}`];
for (const [name, value] of [['SSL_CERT_FILE', ca], ['SSL_CERT_DIR', folder]]) for (const where of ['main', 'worker']) {
  assert.deepStrictEqual(run([...limited, count, name, value, where]), [0, 0], `${name} of the program, ${where}`);
  assert.deepStrictEqual(run([...limited, count, name, value, where], { [name]: '/nonexistent' }), [0, 0], `another ${name}, ${where}`);
  assert.deepStrictEqual(run([...allowed, count, name, value, where]), [1, 0], `${name}, allowed, ${where}`);
  assert.deepStrictEqual(run([count, name, value, where]), [1, 0], `${name}, ${where}`);
}

// ---- snapshots: they are written and read, and in them no file is
const builder = file('build.js', `const fs = require('fs'); require('v8').startupSnapshot.setDeserializeMainFunction(() => {
  const attempt = (f) => { try { f(); return 'allowed'; } catch (err) { return err.code; } };
  console.log(JSON.stringify([attempt(() => fs.readFileSync(${JSON.stringify(ca)})), attempt(() => fs.readFileSync(${JSON.stringify(blob)})), attempt(() => fs.writeFileSync(${JSON.stringify(blob)}, ''))]));
});`);
const built = spawnSync(process.execPath, ['--permission', '--snapshot-blob', blob, '--build-snapshot', builder], { encoding: 'utf8' });
assert.strictEqual(built.status, 0, built.stderr);
const size = fs.statSync(blob).size;
assert.deepStrictEqual(run(['--permission', '--snapshot-blob', blob]), ['ERR_ACCESS_DENIED', 'ERR_ACCESS_DENIED', 'ERR_ACCESS_DENIED']);
assert.strictEqual(fs.statSync(blob).size, size);
// the restrictions are those of the start, and not those with which the snapshot was made
assert.deepStrictEqual(run(['--permission', `--allow-fs-read=${ca}`, '--snapshot-blob', blob]), ['allowed', 'ERR_ACCESS_DENIED', 'ERR_ACCESS_DENIED']);
assert.deepStrictEqual(run(['--snapshot-blob', blob]), ['allowed', 'allowed', 'allowed']);
const none = spawnSync(process.execPath, ['--permission', '--snapshot-blob', path.join(dir, 'none')], { encoding: 'utf8' });
assert.ok(none.status !== 0 && none.stderr.includes(`Cannot open ${path.join(dir, 'none')}`), none.stderr);
console.log('ok');
