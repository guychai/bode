'use strict';
// Options, exit codes, signals and colours of the command line, as Node has them.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');

const env = { ...process.env };
for (const name of ['NO_COLOR', 'FORCE_COLOR', 'NODE_OPTIONS', 'NODE_DISABLE_COLORS']) delete env[name];
const run = (args, more) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...env, ...more } });
const refused = (args, text) => { const r = run(args); assert.strictEqual(r.status, 9, `${args}: ${r.status} ${r.stderr}`); assert.ok(r.stderr.includes(text), `${args}: ${r.stderr}`); };

// options with a value that is none
refused(['--input-type=x', '-e', '1'], '--input-type');
assert.ok(run(['--dns-result-order=x', '-e', '1']).stderr.includes("The argument '--dns-result-order' must be one of: 'verbatim', 'ipv4first', 'ipv6first'. Received 'x'"));
refused(['--experimental-default-type=module', '-e', '1'], 'bad option');
assert.strictEqual(run(['--disable-proto=x', '-e', '1']).status, 12);
assert.strictEqual(run(['--title=named', '-p', 'process.title']).stdout, 'named\n');

// the exit code is a number for listeners, however it was set
assert.strictEqual(run(['-e', 'process.on("exit", (c) => console.log(typeof c, c)); process.exitCode = "7"']).stdout, 'number 7\n');

// colours of `console.log` on a pipe
const colours = ['-e', 'console.log({ a: 1 })'];
assert.strictEqual(run(colours).stdout, '{ a: 1 }\n');
assert.strictEqual(run(colours, { FORCE_COLOR: '1' }).stdout, '{ a: \x1b[33m1\x1b[39m }\n');
assert.strictEqual(run(colours, { FORCE_COLOR: '0' }).stdout, '{ a: 1 }\n');
console.log('ok');
