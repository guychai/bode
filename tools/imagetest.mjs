#!/usr/bin/env node
// Tests the library's image in a binary (src/library_image.blood).
//
//   node tools/imagetest.mjs [BINARY]
//
// - Programs start with it, and with BODE_IMAGE=check its tables are those that were written. Without it they say the same.
// - What is not made for it starts without.
// - It has nothing of the machine that made it: two images made in different surroundings are the same byte for byte, and no value of the environment, no
//   path, and no name of the user or the machine is in it. Binaries are public.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bin = path.resolve(process.argv[2] ?? 'bode');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-imagetest-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const run = (args, env, options) => { const { status, signal, stdout, stderr } = spawnSync(bin, args, { encoding: 'utf8', timeout: 60000, env: { PATH: process.env.PATH, ...env }, ...options }); return { status, signal, stdout, stderr }; };
const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };

// ---- it is used
const report = 'console.log(JSON.stringify([process.argv.slice(2), process.execArgv, process.env.CANARY, process.title, typeof process.pid, process.cwd(), Error.stackTraceLimit, ' +
  'Math.max.toString(), process.uptime() < 5, Math.abs(performance.timeOrigin - Date.now()) < 5000, new Error("x").stack.split("\\n").length]))';
const programs = [['-e', report], [file('a.cjs', report), 'one', 'two'], [file('a.mjs', `import 'node:path'; ${report}`), 'x'], ['--stack-trace-limit=3', '-p', '1 + 1'], ['--expose-gc', '-e', 'gc(); console.log(typeof gc)'],
  [file('b.cjs', 'require("node:http").createServer((q, r) => r.end("hello")).listen(0, function() { fetch(`http://127.0.0.1:${this.address().port}`).then((r) => r.text()).then((t) => { console.log(t); this.close(); }); })')],
  [file('c.cjs', 'null.x')], ['-e', 'process.exitCode = 7; setTimeout(() => console.log("late"), 5)']];
for (const args of programs) {
  const wanted = run(args, { BODE_IMAGE: 'off', CANARY: 'c1' });
  for (const how of ['need', 'check']) assert.deepStrictEqual(run(args, { BODE_IMAGE: how, CANARY: 'c1' }), wanted, `${how}: ${args.join(' ')}`);
}
const piped = { input: 'console.log(__filename)' };
assert.deepStrictEqual(run([], { BODE_IMAGE: 'need' }, piped), run([], { BODE_IMAGE: 'off' }, piped));

// ---- it is refused, and the program runs all the same
for (const args of [['--jitless', '-p', '1'], ['--disable-proto=delete', '-p', '({}).__proto__ === undefined']]) {
  assert.deepStrictEqual(run(args, {}), run(args, { BODE_IMAGE: 'off' }));
  assert.strictEqual(run(args, { BODE_IMAGE: 'need' }).status, 1, `${args.join(' ')} is to start without the image`);
}

// ---- it is of no machine and no moment
const strange = fs.mkdtempSync(path.join(dir, 'strange-'));
const canary = { CANARY_NAME: 'canary-value-of-the-environment', HOME: strange, USER: 'canary-user', LOGNAME: 'canary-user', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8', TZ: 'Asia/Tokyo', NO_COLOR: '1', COLUMNS: '77' };
const make = (name, env, options) => {
  const out = path.join(dir, name), r = run([], { ...env, BODE_IMAGE: `write:${out}` }, options);
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(out);
};
const here = make('here', { ...process.env });
const there = make('there', canary, { cwd: strange });
if (!here.equals(there)) {
  let at = 0;
  while (here[at] === there[at]) at++;
  assert.fail(`the images made in two surroundings differ from byte ${at} of ${here.length} and ${there.length} on: ${here.subarray(at - 32, at + 32).toString('latin1')} | ${there.subarray(at - 32, at + 32).toString('latin1')}`);
}
const secret = new Set([os.hostname(), os.userInfo().username, os.homedir(), process.cwd(), path.dirname(bin), dir, ...Object.keys(canary).filter((n) => n.startsWith('CANARY')), ...Object.values(canary), ...Object.values(process.env)]);
const texts = [here.toString('latin1'), here.toString('utf16le'), here.subarray(1).toString('utf16le')];
// (what is a word of the library, too, tells nothing; that is so for short values such as a number, and for some names)
const lib = path.resolve(import.meta.dirname, '../lib'), words = fs.readdirSync(lib, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(lib, f), 'utf8')).join('\n');
for (const value of secret) if (value.length >= 4 && !words.includes(value)) for (const text of texts) assert.ok(!text.includes(value), `the image has something of this machine: a value of ${value.length} characters`);
console.log(`the image is used, refused where it has to be, and has nothing of this machine: ${programs.length} programs, ${here.length >> 10} KB`);
