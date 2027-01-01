#!/usr/bin/env node
// Runs Node's own test files (third_party/node/test, see tools/fetch_node_tests.sh) against bode.
//
//   node tools/nodetest.mjs [names...] [--jobs N] [--timeout MS] [--bin ./bode] [--verbose]
//                           [--save] [--compare] [--failures] [--shard I/N] [--out FILE] [--merge FILE...] [--rerun FILE]
//
// --internals runs only the tests that reach into Node's internals, to see which of them say something about bode after all.
// --rerun runs only the tests that failed in FILE (written by --out) and updates it.
//
// A name is a suite ("es-module"), a file, or the start of a test name after "test-" ("fs-read").
// Default: the parallel, sequential, es-module and test-runner suites.
//
// A test passes when it exits with code 0. Two kinds are not counted as passing:
//   skipped by us      it tests Node's private internals rather than its behaviour (see `notApplicable`)
//   skipped by itself  it printed "1..0 # Skipped", for example because the build has no OpenSSL
// The suites of native addons (js-native-api, node-api, addons) are built first, with the system's compiler
// (tools/build_addons.mjs). Those that use OpenSSL's C API are not counted.
// Tests of modules bode does not have yet count as failures.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADDON_SUITES, FIXTURES, addonDirs, buildAddons } from './build_addons.mjs';
import { expectSource } from './lint_src.mjs';
import { missingInternals } from './node_internals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_DIR = process.env.BODE_NODE_TESTS || path.join(ROOT, 'third_party/node');
const TEST = path.join(NODE_DIR, 'test');
// tests change into it; a checkout of the tests alone does not have it
fs.mkdirSync(path.join(NODE_DIR, 'lib'), { recursive: true });
const OUT_DIR = path.join(ROOT, 'tests/node');
const SUITES = ['parallel', 'sequential', 'es-module', 'test-runner', 'async-hooks', 'trace_events', 'module-hooks', 'client-proxy', 'report', 'wasi', 'wasm-allocation', 'wpt', 'ffi', 'sea',
  'abort', 'message', 'pseudo-tty', 'pummel', 'test426', ...ADDON_SUITES];
/** Suites whose tests pass when they print what the .out file beside them says; `*` stands for anything. */
const OUTPUT_SUITES = ['message', 'pseudo-tty'];
const outputOf = (file) => (OUTPUT_SUITES.includes(file.split('/')[0]) ? path.join(TEST, file.replace(/\.m?js$/, '.out')) : null);
/** Tests of these suites are made to take long. */
const PATIENCE = { wpt: 240000, pummel: 120000, test426: 60000 };

const o = { names: [], jobs: os.cpus().length, timeout: 15000, bin: path.join(ROOT, 'bode'), merge: [] };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--jobs' || a === '-j') o.jobs = +argv[++i];
  else if (a === '--timeout') o.timeout = +argv[++i];
  else if (a === '--bin') o.bin = path.resolve(argv[++i]);
  else if (a === '--shard') o.shard = argv[++i].split('/').map(Number);
  else if (a === '--rerun') o.rerun = path.resolve(argv[++i]);
  else if (a === '--out') o.out = path.resolve(argv[++i]);
  else if (a === '--merge') { while (argv[i + 1] && !argv[i + 1].startsWith('--')) o.merge.push(path.resolve(argv[++i])); }
  else if (['--save', '--compare', '--failures', '--verbose', '--internals'].includes(a)) o[a.slice(2)] = true;
  else if (a.startsWith('-')) { console.error(`unknown option ${a}`); process.exit(2); }
  else o.names.push(a.replace(/^(third_party\/node\/)?test\//, ''));
}

function collect() {
  const all = [];
  for (const dir of ADDON_SUITES.flatMap(addonDirs)) for (const f of fs.readdirSync(path.join(TEST, dir))) if (f.endsWith('.js')) all.push(`${dir}/${f}`);
  for (const s of SUITES) if (!ADDON_SUITES.includes(s)) for (const f of fs.readdirSync(path.join(TEST, s))) if (OUTPUT_SUITES.includes(s) ? /\.m?js$/.test(f) && fs.existsSync(outputOf(`${s}/${f}`)) : /^test-.*\.(js|mjs|cjs)$/.test(f)) all.push(`${s}/${f}`);
  if (o.names.length === 0) return all.sort();
  const picked = new Set();
  for (const n of o.names) {
    if (fs.existsSync(path.join(TEST, n)) && fs.statSync(path.join(TEST, n)).isFile()) { picked.add(n); continue; }
    let hit = false;
    for (const t of all) if (t.startsWith(`${n}/`) || t.split('/')[1].startsWith(`test-${n}`)) { picked.add(t); hit = true; }
    if (!hit) console.error(`no test matches ${n}`);
  }
  if (picked.size === 0) process.exit(2);
  return [...picked].sort();
}

const isAddonTest = (file) => ADDON_SUITES.some((s) => file.startsWith(`${s}/`));
/** Tests elsewhere that load an addon of those suites skip themselves when it is not built, so in a shard or a run of few tests they would not run. */
const allAddons = [];
function addonsNamedIn(file) {
  const src = fs.readFileSync(path.join(TEST, file), 'utf8');
  if (!/\baddons\b|\b(js-native|node)-api\b/.test(src)) return [];
  if (allAddons.length === 0) allAddons.push(...ADDON_SUITES.flatMap(addonDirs));
  return allAddons.filter((dir) => new RegExp(`['"/]${RegExp.escape(path.basename(dir))}['"/]`).test(src));
}
let notBuilt = new Map(); // directories of addons that could not be built
/** Why the addons of a test are out of scope, or null: bode has no OpenSSL that they could call. */
function wrongAddon(file) {
  const dir = path.dirname(file);
  if (notBuilt.has(dir)) return `not built: ${Object.values(notBuilt.get(dir))[0].split('\n').find((l) => /error|not found/.test(l)) ?? ''}`;
  if (!file.startsWith('addons/')) return null;
  const sources = fs.readdirSync(path.join(TEST, dir)).filter((f) => /\.(cc|cpp|c|h)$/.test(f)).map((f) => fs.readFileSync(path.join(TEST, dir, f), 'utf8'));
  return sources.some((s) => /<openssl\//.test(s)) ? 'C API of OpenSSL' : null;
}

/** Functions of V8 that only tell its compilers what to do. */
const HINTS = new Set(['PrepareFunctionForOptimization', 'OptimizeFunctionOnNextCall', 'WaitForBackgroundOptimization']);
/** Why a test says nothing about Node's public behaviour, or null. */
function notApplicable(src, flags) {
  if (missingInternals(src).length > 0) return o.internals ? null : 'uses Node internals';
  if (o.internals) return 'not asked for';
  if (flags.includes('--allow-natives-syntax') && [...src.matchAll(/%([A-Z]\w+)\(/g)].some((m) => !HINTS.has(m[1]))) return 'V8 or build flag';
  if (flags.some((f) => /^--(perf|experimental-quic|max-semi|interpreted-frames|no-opt)/.test(f))) return 'V8 or build flag';
  if (/require\(['"](node:)?quic['"]\)|from ['"](node:)?quic['"]/.test(src)) return 'quic';
  return null;
}

const PRLIMIT = ['/usr/bin/prlimit', '/bin/prlimit'].find((p) => fs.existsSync(p));
// (of addresses, of which each worker thread takes some 800 MB)
const MEM = process.env.BODE_TEST_MEM || 60000000000;
const PTY = ['python3', path.join(NODE_DIR, 'tools/pseudo-tty.py')]; // runs a program on a terminal
/** bode under the name `node`, as the tests expect of `process.execPath`: messages to the user name the program as it was called. */
const BIN_DIR = path.join(TEST, `.tmp.${process.pid}-bin`), NODE = path.join(BIN_DIR, 'node');
function nameIt() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const from = fs.realpathSync(o.bin), tool = path.join(path.dirname(o.bin), 'openssl-cli');
  try { fs.linkSync(from, NODE); } catch { fs.copyFileSync(from, NODE); }
  if (fs.existsSync(tool)) fs.symlinkSync(fs.realpathSync(tool), path.join(BIN_DIR, 'openssl-cli'));
  process.on('exit', () => { try { fs.rmSync(BIN_DIR, { recursive: true, force: true }); } catch {} });
}
const running = new Set();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const c of running) killGroup(c); process.exit(130); });
function killGroup(child) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }

function parse(file) {
  const src = fs.readFileSync(path.join(TEST, file), 'utf8');
  const flags = (/\/\/\s+Flags:(.*)/.exec(src)?.[1] ?? '').trim().split(/\s+/).filter(Boolean);
  const env = Object.fromEntries((/\/\/\s+Env:(.*)/.exec(src)?.[1] ?? '').trim().split(/\s+/).filter(Boolean).map((e) => e.split('=')));
  return { flags, env, na: notApplicable(src, flags) ?? (isAddonTest(file) ? wrongAddon(file) : null) };
}

/** A test that was killed may leave files behind that the next one in its slot cannot remove. */
function cleanUp(slot) {
  const dir = path.join(TEST, `.tmp.${process.pid}-${slot}`);
  if (!fs.existsSync(dir)) return;
  spawnSync('chmod', ['-R', 'u+rwX', dir], { stdio: 'ignore' });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
function run(file, slot) {
  const { flags, env, na } = parse(file);
  if (na) return Promise.resolve({ file, status: 'na', why: na });
  return new Promise((resolve) => {
    const args = [...flags, path.join(TEST, file)], expected = outputOf(file), terminal = file.startsWith('pseudo-tty/');
    const [cmd, argv] = PRLIMIT ? [PRLIMIT, [`--as=${MEM}`, ...(terminal ? PTY : []), NODE, ...args]] : terminal ? [PTY[0], [PTY[1], NODE, ...args]] : [NODE, args];
    const input = path.join(TEST, file.replace(/\.js$/, '.in')), stdin = terminal && fs.existsSync(input) ? fs.openSync(input) : 'ignore';
    const start = Date.now();
    const base = { ...process.env, ...env, TEST_SERIAL_ID: `${process.pid * 100 + slot}`, TEST_THREAD_ID: `${slot}` };
    delete base.NODE_OPTIONS;
    delete base.NODE_PATH;
    const child = spawn(cmd, argv, { cwd: NODE_DIR, env: base, stdio: [stdin, 'pipe', 'pipe'], detached: true });
    if (stdin !== 'ignore') fs.closeSync(stdin);
    running.add(child);
    let out = '', err = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killGroup(child); }, Math.max(o.timeout, PATIENCE[file.split('/')[0]] ?? 0));
    child.stdout.on('data', (d) => { if (out.length < 65536) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 65536) err += d; });
    child.on('exit', () => setTimeout(() => { killGroup(child); child.stdout.destroy(); child.stderr.destroy(); }, 200).unref());
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      killGroup(child);
      const ms = Date.now() - start;
      if (timedOut) return resolve({ file, status: 'fail', why: 'timeout', ms });
      if (signal) return resolve({ file, status: 'fail', why: `killed by ${signal}`, ms });
      if (expected) {
        const why = difference(fs.readFileSync(expected, 'utf8'), out + err, path.basename(file));
        return resolve({ file, status: why ? 'fail' : 'pass', why, ms, output: why && o.verbose ? out + err : undefined });
      }
      if (code === 0) return resolve({ file, status: /^1\.\.0 # Skipped/m.test(out) ? 'selfskip' : 'pass', ms });
      resolve({ file, status: 'fail', why: reason(out, err) || `exit ${code}`, ms, output: o.verbose ? out + err : undefined });
    });
  });
}

/** Where the output of a test is not what its .out file says, or undefined. Blank lines do not count. */
function difference(expected, actual, basename) {
  const got = actual.split('\n').map((l) => l.trimEnd()).filter((l) => l && !/^(==|\*\*)/.test(l));
  const want = expected.split('\n').map((l) => l.trimEnd()).filter(Boolean).map((l) => l.replaceAll('%(basename)s', basename).replaceAll('%%', '%'));
  const i = want.findIndex((l, k) => got[k] === undefined || !new RegExp(`^${l.split('*').map((x) => RegExp.escape(x)).join('.*')}$`).test(got[k]));
  if (i >= 0) return `line ${i + 1}: expected ${JSON.stringify(want[i])}, got ${JSON.stringify(got[i])}`;
  return got.length > want.length ? `unexpected line: ${JSON.stringify(got[want.length])}` : undefined;
}

/** The most telling line of a failing test's output. */
function reason(out, err) {
  const lines = (err + out).split('\n');
  const i = lines.findIndex((l) => /^(Uncaught )?(\w*Error\b.*|\[?\w*(Error|Exception).*\]?:.*|\S*: bad option.*|Mismatched .*)/.test(l));
  let l = i >= 0 ? lines[i] : lines.find((x) => x.trim()) ?? '';
  if (/^AssertionError/.test(l) && /:$/.test(l)) l += ' ' + lines.slice(i + 1, i + 6).filter((x) => x.trim()).join(' | ');
  return l.length > 220 ? `${l.slice(0, 220)}…` : l;
}

let results = [];
if (o.merge.length === 0) expectSource();
if (o.merge.length > 0) {
  for (const f of o.merge) results.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
} else {
  let tests = collect();
  nameIt();
  const earlier = o.rerun ? new Map(JSON.parse(fs.readFileSync(o.rerun, 'utf8')).map((r) => [r.file, r])) : null;
  if (earlier) tests = tests.filter((t) => earlier.get(t)?.status === 'fail');
  if (o.shard) tests = tests.filter((_, i) => i % o.shard[1] === o.shard[0] - 1);
  // a library of V8's API is only built for tests that load it without calling it
  notBuilt = await buildAddons(new Set([...tests.flatMap((t) => (isAddonTest(t) ? [path.dirname(t)] : addonsNamedIn(t))).filter((d) => !wrongAddon(`${d}/x`)),
    ...Object.entries(FIXTURES).filter(([suite]) => tests.some((t) => t.startsWith(`${suite}/`))).map(([, dir]) => dir)]));
  for (const [dir, errors] of notBuilt) if (Object.values(FIXTURES).includes(dir)) { console.error(`${dir}: ${Object.values(errors)[0]}`); process.exit(2); }
  let next = 0;
  // those in sequential/ use fixed ports and the like: one at a time
  const alone = tests.filter((t) => t.startsWith('sequential/'));
  tests = tests.filter((t) => !t.startsWith('sequential/'));
  await Promise.all(Array.from({ length: o.jobs }, async (_, slot) => {
    const work = async (test) => { results.push(await run(test, slot + 1)); cleanUp(slot + 1); };
    if (slot === 0) for (const test of alone) await work(test);
    while (next < tests.length) await work(tests[next++]);
  }));
  if (earlier) {
    const gained = results.filter((r) => r.status === 'pass').length;
    console.log(`${gained} of ${results.length} failures now pass`);
    for (const r of results) earlier.set(r.file, r);
    fs.writeFileSync(o.rerun, JSON.stringify([...earlier.values()]));
  }
}
results.sort((a, b) => (a.file < b.file ? -1 : 1));
if (o.out) fs.writeFileSync(o.out, JSON.stringify(results));

const by = (s) => results.filter((r) => r.status === s);
if (o.failures || o.verbose) for (const r of by('fail')) console.log(`${r.file}: ${r.why}${r.output ? `\n${r.output}` : ''}`);
// tests whose result says nothing about bode, with the reason: they are not counted as passed, whatever they do
const listOf = (name) => new Map(fs.readFileSync(path.join(OUT_DIR, name), 'utf8').split('\n').filter((l) => l && l[0] !== '#').map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]));
const leftOut = listOf('left-out.txt');
const pass = by('pass').filter((r) => !leftOut.has(r.file)), fail = by('fail').filter((r) => !leftOut.has(r.file)), count = pass.length + fail.length;
const without = results.filter((r) => leftOut.has(r.file)).length;
console.log(`${pass.length} / ${count} passed (${by('selfskip').length} skipped themselves, ${by('na').length} not applicable${without > 0 ? `, ${without} left out for the reasons in tests/node/left-out.txt` : ''})`);

const passingFile = path.join(OUT_DIR, 'passing.txt');
if (o.compare && fs.existsSync(passingFile)) {
  const status = new Map(results.map((r) => [r.file, r]));
  const lost = fs.readFileSync(passingFile, 'utf8').split('\n').filter((f) => f && status.has(f) && status.get(f).status === 'fail');
  console.log(lost.length === 0 ? 'no regressions' : `${lost.length} regressions:`);
  for (const f of lost) console.log(`  ${f}: ${status.get(f).why}`);
  if (lost.length > 0) process.exitCode = 1;
  // no regressions, but --save would take them out: often only the place or the machine of the run is the reason
  const skipped = fs.readFileSync(passingFile, 'utf8').split('\n').filter((f) => f && ['selfskip', 'na'].includes(status.get(f)?.status));
  if (skipped.length > 0) console.log(`${skipped.length} that passed did not run:\n  ${skipped.join('\n  ')}`);
}
if (o.save) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(passingFile, pass.map((r) => r.file).join('\n') + '\n');
  const groups = new Map();
  for (const r of results) {
    const g = r.file.startsWith('parallel/') || r.file.startsWith('sequential/') ? r.file.split('/')[1].split(/[-.]/)[1] : r.file.split('/')[0];
    const e = groups.get(g) ?? { pass: 0, fail: 0, selfskip: 0, na: 0 };
    e[r.status]++;
    groups.set(g, e);
  }
  const rows = [...groups].filter(([, e]) => e.pass + e.fail >= 5).sort((a, b) => b[1].pass + b[1].fail - a[1].pass - a[1].fail)
    .map(([g, e]) => `| ${g} | ${e.pass} | ${e.pass + e.fail} | ${e.selfskip} | ${e.na} |`);
  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), `# Node's own tests

Suites: ${SUITES.join(', ')} of Node v26.15.1. Written by \`tools/nodetest.mjs --save\`.

**${pass.length} / ${count} passed.** ${by('selfskip').length} tests skipped themselves (mostly for lack of OpenSSL or Intl) and ${by('na').length} test Node's internals, V8 flags or modules bode does not aim for; neither is counted.

| Area | Passed | Run | Skipped themselves | Not applicable |
| --- | ---: | ---: | ---: | ---: |
${rows.join('\n')}

${leftOut.size} tests are left out of these numbers, whether they pass or fail, as they only look at V8, OpenSSL or the inside of Node (\`left-out.txt\`):

${[...leftOut].map(([file, why]) => `- \`${file}\`: ${why}`).join('\n')}
`);
}
process.exit();
