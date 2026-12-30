// --dns-result-order: a wrong one is said at the start, whether or not names are looked up; a right one holds in workers too.
const assert = require('assert'), { spawnSync } = require('child_process');
const run = (...args) => { const r = spawnSync(process.execPath, args, { encoding: 'utf8', input: '' }); return [r.status, r.stdout, r.stderr]; };
const script = "const tell = () => console.log(require('dns').getDefaultResultOrder()); if (require('worker_threads').isMainThread) { tell(); new (require('worker_threads').Worker)(`(${tell})()`, { eval: true }); }";
assert.deepStrictEqual(run('--dns-result-order=ipv6first', '-e', script).slice(0, 2), [0, 'ipv6first\nipv6first\n']);
assert.deepStrictEqual(run('-e', script).slice(0, 2), [0, 'verbatim\nverbatim\n']);
const [status, out, err] = run('--dns-result-order=x', '-e', 'console.log(1)');
assert.deepStrictEqual([status, out], [1, '']);
assert.match(err, /TypeError \[ERR_INVALID_ARG_VALUE\]: The argument '--dns-result-order' must be one of: 'verbatim', 'ipv4first', 'ipv6first'\. Received 'x'/);
console.log('ok');
