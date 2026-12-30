'use strict';
// Options, exit codes, signals and colours of the command line, as Node has them.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

// TypeScript in node_modules: what counts is the package that was installed, not those inside it, nor the program around it
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-options-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const write = (name, text) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
for (const app of [false, true]) {
  write('package.json', JSON.stringify({ private: app }));
  for (const [name, own] of [['node_modules/own', true], ['node_modules/public', false], ['node_modules/public/node_modules/own', false]]) {
    write(`${name}/package.json`, JSON.stringify({ private: name.endsWith('own') }));
    const r = run(['--experimental-strip-private-modules', '--no-warnings', write(`${name}/index.ts`, 'const n: number = 1; console.log(n);')]);
    if (own) assert.strictEqual(r.stdout, '1\n', r.stderr);
    else assert.ok(r.stderr.includes('ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING'), `${name}: ${r.stdout}${r.stderr}`);
  }
}

// .env files are read before there is a Buffer; options whose value is missing, empty or not theirs
const envFile = write('some.env', 'B=2\nA=1\n# note\nC="x\\ny"\n');
assert.strictEqual(run([`--env-file=${envFile}`, '-p', 'process.env.A + process.env.B + process.env.C']).stdout, '12x\ny\n');
for (const [args, text] of [[['-pe'], '--eval requires an argument'], [['-pe', '-x'], '--eval requires an argument'], [['--eval='], '--eval= requires an argument'], [['-p=1'], 'bad option: -p=1'], [['-r=./x.js'], 'bad option: -r=./x.js'], [['--env-file=.', '-e', '1'], ' .: invalid format'], [['--env-file=', '-e', '1'], ' : not found']]) {
  const r = run(args);
  assert.strictEqual(r.status, 9, args.join(' '));
  assert.ok(r.stderr.includes(text), `${args.join(' ')}: ${r.stderr}`);
}

// a program that is a script without a #! line runs in the shell, as execvp() has it
const script = write('no-line', 'echo "$0 $1 $#"\n');
fs.chmodSync(script, 0o755);
assert.strictEqual(require('child_process').execFileSync(script, ['a b', 'c'], { encoding: 'utf8' }), `${script} a b 2\n`);
require('child_process').execFile(script, (err, out) => { assert.strictEqual(err, null); assert.strictEqual(out, `${script}  0\n`); });
console.log('ok');
