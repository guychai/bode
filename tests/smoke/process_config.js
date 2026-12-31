'use strict';
// process.config names the folder of the program, where node-gyp looks for the headers (tools/pack.sh), also in a copy of it, in a worker and in a startup snapshot that another copy runs.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { Worker } = require('worker_threads');

const { variables } = process.config, prefix = path.dirname(path.dirname(process.execPath));
assert.strictEqual(variables.node_prefix, prefix);
assert.strictEqual(variables.use_prefix_to_find_headers, true);
assert.deepStrictEqual(Object.getOwnPropertyDescriptor(variables, 'node_prefix'), { value: prefix, writable: false, enumerable: true, configurable: false });
assert.throws(() => { variables.node_prefix = 'elsewhere'; }, TypeError);
assert.ok(Object.isFrozen(process.config) && Object.isFrozen(variables));
assert.strictEqual(JSON.parse(JSON.stringify(process.config)).variables.node_prefix, prefix);

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bode-config-')));
process.on('exit', () => fs.rmSync(dir, { recursive: true }));
const one = path.join(dir, 'one/bin/node'), two = path.join(dir, 'two/bin/node'), link = path.join(dir, 'link');
for (const copy of [one, two]) { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(process.execPath, copy); fs.chmodSync(copy, 0o755); }
fs.symlinkSync(one, link);
const run = (program, ...args) => execFileSync(program, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
for (const program of [one, link]) assert.strictEqual(run(program, '-p', 'process.config.variables.node_prefix'), path.join(dir, 'one'));

fs.writeFileSync(path.join(dir, 'main.js'), `const v8 = require('v8');
process.config.variables;
v8.startupSnapshot.setDeserializeMainFunction(() => console.log(process.config.variables.node_prefix));`);
run(one, '--snapshot-blob', 'blob', '--build-snapshot', 'main.js');
assert.strictEqual(run(two, '--snapshot-blob', 'blob', 'main.js'), path.join(dir, 'two'));

new Worker('require("worker_threads").parentPort.postMessage(process.config.variables.node_prefix)', { eval: true }).on('message', (m) => {
  assert.strictEqual(m, prefix);
  console.log('ok');
});
