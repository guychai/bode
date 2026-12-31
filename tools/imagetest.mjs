#!/usr/bin/env node
// Tests the library's image in a binary (src/library_image.blood).
//
//   node tools/imagetest.mjs [BINARY]
//
// - Programs and worker threads start with it, and with BODE_IMAGE=check its tables are those that were written. Without it they say the same.
// - What is not made for it starts without.
// - Where it cannot be used (no room for addresses, its address taken, a file that was cut off or changed), nobody notices. Copies, applications and snapshots work.
// - It has nothing of the machine that made it: two images made in different surroundings are the same byte for byte, and no value of the environment, no
//   path, and no name of the user or the machine is in it. Binaries are public.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bin = path.resolve(process.argv[2] ?? 'bode');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-imagetest-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const run = (args, env, { program = bin, ...options } = {}) => { const { status, signal, stdout, stderr } = spawnSync(program, args, { encoding: 'utf8', timeout: 60000, env: { PATH: process.env.PATH, ...env }, ...options }); return { status, signal, stdout, stderr }; };
const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };

// ---- it is used
const report = 'console.log(JSON.stringify([process.argv.slice(2), process.execArgv, process.env.CANARY, process.title, typeof process.pid, process.cwd(), Error.stackTraceLimit, ' +
  'Math.max.toString(), process.uptime() < 5, Math.abs(performance.timeOrigin - Date.now()) < 5000, new Error("x").stack.split("\\n").length]))';
const programs = [['-e', report], [file('a.cjs', report), 'one', 'two'], [file('a.mjs', `import 'node:path'; ${report}`), 'x'], ['--stack-trace-limit=3', '-p', '1 + 1'], ['--permission', '-p', 'process.permission.has("fs.read")'], ['--expose-gc', '-e', 'gc(); console.log(typeof gc)'],
  [file('b.cjs', 'require("node:http").createServer((q, r) => r.end("hello")).listen(0, function() { fetch(`http://127.0.0.1:${this.address().port}`).then((r) => r.text()).then((t) => { console.log(t); this.close(); }); })')],
  [file('c.cjs', 'null.x')], ['-e', 'process.exitCode = 7; setTimeout(() => console.log("late"), 5)']];
for (const args of programs) {
  const wanted = run(args, { BODE_IMAGE: 'off', CANARY: 'c1' });
  for (const how of ['need', 'check']) assert.deepStrictEqual(run(args, { BODE_IMAGE: how, CANARY: 'c1' }), wanted, `${how}: ${args.join(' ')}`);
}
// what the environment and the options change is that of the program and not of the image
const state = file('state.cjs', 'const m = require("node:module"); console.log(m.globalPaths, String(new Date(0)), Object.getOwnPropertyNames(globalThis).sort().join(), m.builtinModules.length, process.features, process.title, ' +
  'typeof EventSource, typeof navigator, typeof Storage, typeof Worker, typeof ShadowRealm, Object.keys(globalThis).join(), (function() { return this === undefined; })(), module.parent, process.traceDeprecation, process.noDeprecation, Error.stackTraceLimit, Intl.DateTimeFormat().resolvedOptions(), typeof WebSocket, "__proto__" in {}); require("node:util").debuglog("x")("seen"); new Buffer(1); process.emitWarning("w"); ' +
  'console.log(new Error("e").stack.replace(/\\(.*\\//g, "("), process.execArgv, process.env.NODE_OPTIONS, require("node:v8").getHeapStatistics().heap_size_limit); queueMicrotask(() => { throw new TypeError("last"); });');
const states = [[[], {}], [[], { LANG: 'de_DE.UTF-8', TZ: 'Asia/Tokyo', HOME: dir, NODE_PATH: `${dir}:/x`, NODE_DEBUG: 'x,module_timer' }], [[], { NO_COLOR: '1', NODE_PENDING_DEPRECATION: '1' }], [[], { FORCE_COLOR: '3', NODE_OPTIONS: '--trace-warnings --title=t' }],
  [['--no-experimental-websocket', '--no-experimental-global-navigator'], {}], [['--experimental-eventsource', '--no-webstorage', '--experimental-shadow-realm'], {}], [['--disable-proto=delete'], {}], [['--no-experimental-sqlite', '--experimental-vfs'], {}],
  [['--stack-trace-limit=2', '--no-deprecation'], {}], [['--trace-deprecation', '--unhandled-rejections=warn'], {}], [['--throw-deprecation'], {}], [['--max-old-space-size=99', '--enable-source-maps'], {}], [['--use-strict', '--no-warnings'], {}], [['--expose-internals'], {}],
  [['--permission', `--allow-fs-read=${dir}`], {}], [['--preserve-symlinks', '--conditions=x'], {}], [['--frozen-intrinsics'], {}], [['--pending-deprecation'], {}], [['--use-strict'], {}], [[`--localstorage-file=${dir}/storage`], {}], [['--experimental-web-worker'], {}], [['--nonsense'], {}], [['--test'], { NODE_OPTIONS: '--nonsense' }]];
const plainly = (r) => ({ ...r, stderr: r.stderr.replace(/(\[?node:|\[|[xX] |MODULE_TIMER |process |\()\d+(?=\)|:|\]| )/g, '$1N').replace(/[\d.]+ ?ms/g, 'T') });
// and what the modules of the network and their like find out when they are loaded, which is while the image is made
const loaded = file('loaded.cjs', 'const tls = require("tls"), http = require("http"), https = require("https"), { constants } = require("crypto"); const proxy = (a) => a.options.proxyEnv && [a.options.proxyEnv.http_proxy, a.options.proxyEnv.https_proxy]; ' +
  'console.log(tls.DEFAULT_CIPHERS === constants.defaultCipherList, constants.defaultCipherList, tls.DEFAULT_MIN_VERSION, tls.DEFAULT_MAX_VERSION, proxy(http.globalAgent), proxy(https.globalAgent), http.globalAgent === http.globalAgent, Object.keys(http), Object.keys(https), ' +
  'http.maxHeaderSize, require("cluster").schedulingPolicy, tls.getCACertificates("extra").length, require("dns").getDefaultResultOrder(), Object.keys(require("vm")), require("net").getDefaultAutoSelectFamily()); ' +
  'http.createServer((q, r) => r.end("x")).listen(0, "127.0.0.1", async function() { const { port } = this.address(); process.env.NODE_USE_ENV_PROXY || console.log(await (await fetch(`http://127.0.0.1:${port}/`)).text()); this.close(); this.closeAllConnections(); });');
const proxies = { http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:8' };
for (const [args, env] of [[[], {}], [['--tls-min-v1.3'], {}], [['--tls-max-v1.2', '--tls-min-v1.0'], {}], [['--tls-cipher-list=TLS_AES_128_GCM_SHA256'], {}], [['--experimental-vm-modules'], {}], [['--dns-result-order=ipv4first'], {}], [['--max-http-header-size=9999'], {}],
  [['--no-network-family-autoselection'], {}], [['--use-env-proxy'], proxies], [[], { NODE_USE_ENV_PROXY: '1', ...proxies }], [[], { NODE_USE_ENV_PROXY: '1', http_proxy: 'http://a b' }], [[], proxies], [[], { NODE_CLUSTER_SCHED_POLICY: 'none' }],
  [[], { NODE_EXTRA_CA_CERTS: '/nowhere.pem' }], [[], { NODE_DEBUG: 'fetch' }], [[], { NODE_DEBUG: 'http,net' }]]) {
  const have = (how) => { const r = run([...args, loaded], { ...env, BODE_IMAGE: how }); return { ...r, stderr: r.stderr.replace(/^    at .*\n/gm, '').replace(/\d+/g, 'N') }; };
  assert.deepStrictEqual(have('need'), have('off'), JSON.stringify([args, env]));
}
for (const [args, env] of states) assert.deepStrictEqual(plainly(run([...args, state], env)), plainly(run([...args, state], { ...env, BODE_IMAGE: 'off' })), JSON.stringify([args, env]));
// these are common, or cost little to be told of later, so programs with them are to start as fast as others
for (const args of [['--max-old-space-size=99'], ['--stack-size=900'], ['--expose-gc'], ['--enable-source-maps'], ['--permission'], ['--conditions=x'], ['--no-deprecation'], ['--pending-deprecation'], ['--use-strict'], ['--experimental-eventsource'],
  ['--no-experimental-websocket'], ['--no-webstorage'], ['--experimental-web-worker'], ['--no-experimental-global-navigator'], ['--experimental-shadow-realm']]) assert.strictEqual(run([...args, '-e', '0'], { BODE_IMAGE: 'need' }).status, 0, `${args} is to start with the image`);
const piped = { input: 'console.log(__filename)' };
assert.deepStrictEqual(run([], { BODE_IMAGE: 'need' }, piped), run([], { BODE_IMAGE: 'off' }, piped));

// ---- the same for worker threads
const inWorker = file('worker.cjs', 'const { Worker } = require("node:worker_threads"); new Worker(process.argv[2]).on("exit", (code) => { process.exitCode = code; }).on("error", (e) => console.log("ended by", e));');
for (const [args, env] of states) assert.deepStrictEqual(plainly(run([...args, '--allow-worker', inWorker, state], env)), plainly(run([...args, '--allow-worker', inWorker, state], { ...env, BODE_IMAGE: 'off' })), JSON.stringify(['in a worker', args, env]));
const told = 'image: a thread has the tables that were written\n', idle = file('idle.cjs', '');
assert.deepStrictEqual(run([inWorker, idle], { BODE_IMAGE: 'check' }), { status: 0, signal: null, stdout: '', stderr: told });
// one with options of its own, for which it is not made, starts without it
const own = file('own.cjs', 'const { Worker } = require("node:worker_threads"); for (const execArgv of [[], ["--no-experimental-websocket"], ["--frozen-intrinsics"]]) ' +
  'new Worker("console.log(typeof WebSocket, Object.isFrozen(Array.prototype), process.execArgv.join())", { eval: true, execArgv });');
const inOrder = (r) => ({ ...plainly(r), stdout: r.stdout.split('\n').sort().join('\n') });
assert.deepStrictEqual(inOrder(run([own], {})), inOrder(run([own], { BODE_IMAGE: 'off' })));
assert.strictEqual(inOrder(run([own], {})).stdout, '\nfunction false \nfunction true --frozen-intrinsics\nundefined false --no-experimental-websocket');

// ---- options of security are never those that the image was made with: in a program and in a worker each makes a difference, and the one that it makes without the image
const guards = file('guards.cjs', 'const { isMainThread, Worker } = require("node:worker_threads"), attempt = (f) => { try { return String(f()); } catch (err) { return err.code ?? err.name; } }, tls = require("node:tls");' +
  'console.log(isMainThread, tls.DEFAULT_MIN_VERSION, tls.DEFAULT_MAX_VERSION, tls.DEFAULT_CIPHERS.length, attempt(() => typeof ({}).__proto__), "__proto__" in {}, attempt(() => (0, eval)("1")), attempt(() => new Function("return 1")()), Object.isFrozen(Array.prototype), ' +
  'attempt(() => require("node:fs").readdirSync("/").length > 0), attempt(() => require("node:child_process").execFileSync("/bin/true").length), attempt(() => process.dlopen({ exports: {} }, "/nonexistent")), attempt(() => process.permission?.has("fs.read")), ' +
  'require("node:http").maxHeaderSize, attempt(() => require("node:crypto").getFips()), attempt(() => require("node:inspector").url()), typeof WebSocket); if (isMainThread) new Worker(__filename);');
const said = new Map();
for (const option of ['', '--permission', '--tls-min-v1.3', '--tls-max-v1.2', '--tls-cipher-list=ECDHE-RSA-AES128-GCM-SHA256', '--disable-proto=delete', '--disable-proto=throw', '--disallow-code-generation-from-strings', '--frozen-intrinsics',
  '--no-addons', '--max-http-header-size=99', '--no-experimental-websocket']) {
  const args = [...(option ? [option] : []), ...(option === '--permission' ? [`--allow-fs-read=${dir}`, '--allow-worker'] : []), guards], [got, wanted] = ['', 'off'].map((how) => run(args, { BODE_IMAGE: how }));
  assert.deepStrictEqual(plainly(got), plainly(wanted), `with ${option}`);
  const lines = wanted.stdout.trim().split('\n');
  assert.ok(wanted.status === 0 && lines.length === 2, JSON.stringify(wanted));
  for (const line of lines) { assert.ok(!said.has(line), `${option} makes no difference to ${said.get(line)}: ${line}`); said.set(line, option || 'none'); }
}

// ---- it is refused, and the program runs all the same
for (const args of [['--jitless', '-p', '1'], ['--disable-proto=delete', '-p', '({}).__proto__ === undefined']]) {
  assert.deepStrictEqual(run(args, {}), run(args, { BODE_IMAGE: 'off' }));
  assert.strictEqual(run(args, { BODE_IMAGE: 'need' }).status, 1, `${args.join(' ')} is to start without the image`);
}

// ---- it cannot be used, and nobody notices
const plain = ['-p', 'require("node:zlib").gunzipSync(require("node:zlib").gzipSync("x".repeat(9))) + [process.execArgv, new Error("y").stack.split("\\n").length]'];
const same = (name, how, wanted = run(plain, { BODE_IMAGE: 'off' })) => assert.deepStrictEqual(how, wanted, name);
const copy = (name, change) => { const to = path.join(dir, name); fs.copyFileSync(bin, to); change?.(to); return to; };
const runs = (program, env, args = plain) => run(args, env, { program });
const refused = (program, why, env) => {
  same(why, runs(program, env));
  const r = runs(program, { ...env, BODE_IMAGE: 'need' });
  assert.ok(r.status === 1 && r.stderr.includes(why), `${why}: ${JSON.stringify(r)}`);
};
// little memory for addresses
for (const most of [3e6, 8e6, 30e6]) {
  const under = (how) => run(['-c', 'ulimit -v "$0" && exec "$@"', String(most), bin, ...plain], { BODE_IMAGE: how }, { program: '/bin/sh' });
  same(`ulimit -v ${most}`, under(''), under('off'));
}
// little for data, of which a program that has a limit on it needs no more than without the image; and a large heap takes no more memory
const many = file('many.cjs', 'const all = []; for (let i = 0; i < 700000; i++) all.push({ i }); console.log(all.length, process.resourceUsage().maxRSS)');
const under = (how) => run(['-c', 'ulimit -d 600000 && exec "$@"', 'sh', bin, many], { BODE_IMAGE: how }, { program: '/bin/sh' });
for (const how of ['off', 'need']) { const r = under(how); assert.ok(r.status === 0 && r.stdout.startsWith('700000 '), `ulimit -d 600000, ${how}: ${JSON.stringify(r)}`); }
// the tables are mapped there too, and not copied
const resident = file('resident.cjs', 'console.log(process.memoryUsage().rss / 1048576)');
const [free, tight] = ['unlimited', '3000000'].map((most) => Number(run(['-c', `ulimit -d ${most} && exec "$@"`, 'sh', bin, resident], { BODE_IMAGE: 'need' }, { program: '/bin/sh' }).stdout));
assert.ok(free > 0 && tight < free + 6, `${tight} MB resident with a limit on data, ${free} without`);
// (the table of the objects must be able to grow without a copy, whatever its size)
const sizes = file('sizes.cjs', 'const all = []; for (let i = 0; i < Number(process.argv[2]); i++) all.push({}); all.length = 0; for (let i = 0; i < 700000; i++) all.push({ i }); console.log(all.length)');
for (let more = 0; more < 64; more++) {
  const r = run(['-c', 'ulimit -d 600000 && exec "$@"', 'sh', bin, sizes, String(more)], {}, { program: '/bin/sh' });
  assert.ok(r.status === 0 && r.stdout === '700000\n', `ulimit -d 600000 after ${more} objects: ${JSON.stringify(r)}`);
}
const [most, usual] = ['need', 'off'].map((how) => Number(run([many], { BODE_IMAGE: how }).stdout.split(' ')[1]));
assert.ok(most < usual * 1.15, `a large heap takes ${most} KB with the image and ${usual} without`);
// something else at its address
const c = file('there.c', '#include <sys/mman.h>\n__attribute__((constructor)) static void take(void) { mmap((void *)0x7000000000, 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0); }\n'), library = path.join(dir, 'there.so');
assert.strictEqual(spawnSync('cc', ['-shared', '-fPIC', '-o', library, c], { stdio: 'inherit' }).status, 0);
refused(bin, 'its address is taken', { LD_PRELOAD: library });

// ---- other files with it
const exe = fs.readFileSync(bin), number = (at) => Number(exe.readBigUInt64LE(at));
const entry = Array.from({ length: exe.readUInt16LE(60) }, (_, i) => number(40) + i * 64).find((at) => exe.readUInt32LE(at + 4) === 0x80646f62), from = number(entry + 24), size = number(entry + 32);
const write = (to, at, text) => { const fd = fs.openSync(to, 'r+'); fs.writeSync(fd, text, at); fs.closeSync(fd); };
same('a copy with another name', runs(copy('another name'), { BODE_IMAGE: 'check' }));
refused(copy('cut', (to) => fs.truncateSync(to, from + size - 5000)), 'there is none');
refused(copy('too long', (to) => write(to, entry + 39, '\x01')), 'it has been cut off');
refused(copy('damaged', (to) => write(to, from, 'xxxx')), 'it is damaged');
refused(copy('other', (to) => write(to, from + 16, 'xxxx')), 'it is of another binary');
const stripped = copy('stripped', (to) => assert.strictEqual(spawnSync('strip', [to], { stdio: 'inherit' }).status, 0));
same('stripped', runs(stripped, { BODE_IMAGE: 'check' }));
// a single executable application and a startup snapshot
const script = file('app.js', 'console.log(require("node:sea").isSea(), process.argv.length, typeof process.env.PATH)'), app = path.join(dir, 'app');
const made = run(['--build-sea', file('sea.json', JSON.stringify({ main: script, output: app, disableExperimentalSEAWarning: true }))], { BODE_IMAGE: 'need' });
assert.strictEqual(made.status, 0, made.stderr);
for (const how of ['off', '', 'check']) assert.deepStrictEqual(runs(app, { BODE_IMAGE: how }, ['a', 'b']), { status: 0, signal: null, stdout: 'true 4 string\n', stderr: '' }, `an application, ${how}`);
const blob = path.join(dir, 'blob'), builder = file('build.js', 'globalThis.kept = [process.env.CANARY]; require("node:v8").startupSnapshot.setDeserializeMainFunction(() => console.log(kept, process.env.CANARY, process.argv.length))');
for (const [build, start] of [['need', 'off'], ['off', 'need'], ['need', 'need']]) {
  const b = run(['--snapshot-blob', blob, '--build-snapshot', builder], { BODE_IMAGE: build, CANARY: '1' });
  assert.strictEqual(b.status, 0, b.stderr);
  assert.strictEqual(run(['--snapshot-blob', blob, 'x'], { BODE_IMAGE: start, CANARY: '2' }).stdout, "[ '1' ] 2 2\n", `a snapshot, ${build}, ${start}`);
}

// ---- it is of no machine and no moment (nor has it an address of this process, as those are others each time)
const strange = fs.mkdtempSync(path.join(dir, 'strange-'));
const canary = { CANARY_NAME: 'canary-value-of-the-environment', HOME: strange, USER: 'canary-user', LOGNAME: 'canary-user', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8', TZ: 'Asia/Tokyo', NO_COLOR: '1', COLUMNS: '77' };
const elsewhere = path.join(strange, 'canary-binary');
fs.copyFileSync(bin, elsewhere);
const make = (name, env, options) => {
  const out = path.join(dir, name), r = run([], { ...env, BODE_IMAGE: `write:${out}` }, options);
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(out);
};
// (long and random values: a short one, such as the number of a process, can be there by chance. What bode itself is told stays as it is)
const around = Object.fromEntries(Object.entries(process.env).map(([name, value]) => [name, /^(NODE_|BODE_|LD_)/.test(name) ? value : `${name.toLowerCase()}-${randomBytes(16).toString('hex')}`]));
const here = make('here', around);
const there = make('there', canary, { cwd: strange, program: elsewhere });
if (!here.equals(there)) {
  let at = 0;
  while (here[at] === there[at]) at++;
  assert.fail(`the images made in two surroundings differ from byte ${at} of ${here.length} and ${there.length} on: ${here.subarray(at - 32, at + 32).toString('latin1')} | ${there.subarray(at - 32, at + 32).toString('latin1')}`);
}
// nor does it show how long the name of the binary was
for (let n = 0; n < 16; n++) {
  const named = path.join(strange, 'b'.repeat(n + 1));
  fs.linkSync(elsewhere, named);
  assert.ok(here.equals(make('named', canary, { cwd: strange, program: named })), `an image made by a binary whose path has ${named.length} characters differs`);
  fs.unlinkSync(named);
}
const secret = { 'the name of the host': os.hostname(), 'the name of the user': os.userInfo().username, 'the home directory': os.homedir(), 'the directory': process.cwd(), 'the directory of the binary': path.dirname(bin), 'the directory for the image': dir };
for (const name in canary) { if (name.startsWith('CANARY')) secret[`the name of ${name}`] = name; secret[`${name} of the second one`] = canary[name]; }
for (const name in around) secret[`the variable ${name}`] = around[name];
const texts = [here.toString('latin1'), here.toString('utf16le'), here.subarray(1).toString('utf16le')];
// (what is a word of the library, too, tells nothing; that is so for short values such as a number, and for some names)
const lib = path.resolve(import.meta.dirname, '../lib'), words = fs.readdirSync(lib, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(lib, f), 'utf8')).join('\n');
for (const name in secret) if (secret[name].length >= 4 && !words.includes(secret[name])) assert.ok(!texts.some((t) => t.includes(secret[name])), `the image has something of this machine: ${name}`);
console.log(`the image is used, refused where it has to be, and has nothing of this machine: ${programs.length} programs, ${here.length >> 10} KB`);
