#!/usr/bin/env node
// Runs the test suites of npm packages with Node and with bode, and names the tests that end differently.
//
//   node tools/suitetest.mjs [NAME...] [--bin PATH] [--jobs N] [--shard I/N] [--reuse] [--prepare] [--again] [--show] [--printed] [--dir PATH]
//   node tools/suitetest.mjs --turns N [NAME...]     how much processor time the suites take: N times in alternation, medians
//   node tools/suitetest.mjs --in NAME [--bin PATH] COMMAND...      a command in the sandbox of a suite, with Node and then with bode as `node`
//
// The packages, with their versions and commits, are in tests/suites/suites.mjs, and what differs and stays in tests/suites/stays.txt.
// --reuse takes the results that Node had the last time; --prepare only fetches, installs and builds; --again runs what differs once
// more, or up to three times if Node's own runs differ, and counts only what differs each time; --show prints what the tests said that differ, and what a suite printed of which nothing ran;
// --printed shows all that the programs of our own printed with Node.
//
// All of this is the code of others, so it runs in bubblewrap, which shows it neither the home folder nor the environment of whoever
// runs this. The network is there only while packages are installed, and then no code of theirs runs (`--ignore-scripts`). Their builds
// and tests have a network of their own with nothing but themselves on it. Each run begins with the tree as it was installed.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { BEFORE, SUITES } from '../tests/suites/suites.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), HERE = path.join(ROOT, 'tests/suites');
const o = { bin: path.join(ROOT, 'bode'), jobs: 2, dir: path.join(ROOT, 'third_party/suites') }, names = [];
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (o.in && names.length > 0) { names.push(a[i]); continue; }
  if (a[i] === '--in') { o.in = a[++i]; continue; }
  if (['--reuse', '--prepare', '--again', '--show', '--printed'].includes(a[i])) o[a[i].slice(2)] = true;
  else if (a[i] === '--bin' || a[i] === '--dir') o[a[i].slice(2)] = path.resolve(a[++i]);
  else if (a[i] === '--jobs') o.jobs = Number(a[++i]);
  else if (a[i] === '--turns') o.turns = Number(a[++i]);
  else if (a[i] === '--shard') o.shard = a[++i].split('/').map(Number);
  else if (a[i].startsWith('--')) { console.error(`unknown option ${a[i]}`); process.exit(2); }
  else names.push(a[i]);
}
for (const n of o.in ? [o.in] : names) if (!Object.hasOwn(SUITES, n)) { console.error(`no such suite: ${n}`); process.exit(2); }

/** The Node that runs this is the one to compare with. Its folder also has npm, node-gyp and the headers for addons. */
const NODE = fs.realpathSync(process.execPath), PREFIX = path.resolve(NODE, '../..');
const GYP = '/opt/node/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js';
const LIMIT = 300;

// what /etc has to have for programs to work at all
const ETC = path.join(o.dir, 'etc');
fs.mkdirSync(ETC, { recursive: true });
fs.mkdirSync(path.join(o.dir, 'npm'), { recursive: true });
const write = (name, text) => fs.writeFileSync(path.join(ETC, name), text);
write('passwd', 'root:x:0:0:root:/root:/bin/sh\ntest:x:1000:1000:test:/home/test:/bin/sh\n');
write('group', 'root:x:0:\ntest:x:1000:\n');
write('hosts', '127.0.0.1 localhost test\n::1 localhost ip6-localhost\n');
write('nsswitch.conf', 'passwd: files\ngroup: files\nhosts: files dns\n');
write('resolv.conf', fs.readFileSync('/etc/resolv.conf', 'utf8'));

/** What a suite writes goes to memory: a slow disk would count against its own time limits. Older versions of bubblewrap have no overlays: a run then
 * gets a copy of the tree, in memory too if it has no more than so many MB. */
const COPY_MB = 400;
const OVERLAYS = String(spawnSync('bwrap', ['--help']).stdout).includes('--tmp-overlay');

/** The arguments of bubblewrap: `exe` becomes `node` in PATH, `tree` the folder at work. */
function sandbox({ exe, tree, keep, network, env = {}, out, copies }) {
  // (bluebird wants to be in a folder of its name)
  const work = `/work/${path.basename(path.dirname(tree))}`;
  const a = ['--unshare-all', '--die-with-parent', '--new-session', '--uid', '1000', '--gid', '1000', '--hostname', 'test', '--clearenv',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--ro-bind', '/usr', '/usr'];
  for (const d of ['bin', 'sbin', 'lib', 'lib64']) if (fs.existsSync(`/${d}`)) a.push('--symlink', `usr/${d}`, `/${d}`);
  for (const f of fs.readdirSync(ETC)) if (f !== 'resolv.conf' || network) a.push('--ro-bind', path.join(ETC, f), `/etc/${f}`);
  for (const f of ['alternatives', 'ld.so.cache', 'ld.so.conf', 'ld.so.conf.d', 'mime.types', 'protocols', 'services', 'ssl/certs', 'ssl/openssl.cnf']) a.push('--ro-bind-try', `/etc/${f}`, `/etc/${f}`);
  a.push('--ro-bind-try', '/opt/google', '/opt/google'); // a browser, on GitHub's machines
  if (network) a.push('--share-net');
  a.push('--ro-bind', exe, '/opt/node/bin/node', '--ro-bind', path.join(PREFIX, 'include'), '/opt/node/include',
    '--ro-bind', path.join(PREFIX, 'lib/node_modules'), '/opt/node/lib/node_modules',
    '--symlink', '../lib/node_modules/npm/bin/npm-cli.js', '/opt/node/bin/npm', '--symlink', '../lib/node_modules/npm/bin/npx-cli.js', '/opt/node/bin/npx',
    '--ro-bind', HERE, '/suites', '--dir', '/home/test');
  if (keep) a.push('--bind', tree, work, '--bind', path.join(o.dir, 'npm'), '/home/test/.npm');
  else if (OVERLAYS) a.push('--overlay-src', tree, '--tmp-overlay', work);
  else if (copies) a.push('--ro-bind', tree, '/tree', '--tmpfs', work);
  else a.push('--bind', tree, work);
  if (out) a.push('--bind', out, '/out');
  if (exe !== NODE && process.env.BODE_DEV_LIB) { a.push('--ro-bind', process.env.BODE_DEV_LIB, '/lib-of-bode'); env = { ...env, BODE_DEV_LIB: '/lib-of-bode' }; }
  const all = { PATH: `${work}/node_modules/.bin:/opt/node/bin:/usr/bin:/bin`, HOME: '/home/test', USER: 'test', LANG: 'C.UTF-8', TZ: 'UTC', CI: '1', NO_COLOR: '1', SHELL: '/bin/sh',
    npm_config_nodedir: '/opt/node', npm_config_update_notifier: 'false', ...env };
  if (out) for (const k of ['BODE_SWITCHES', 'BODE_JIT', 'BODE_HEAP', 'BODE_GC']) if (process.env[k]) all[k] = process.env[k];
  if (out && process.env.SUITE_OPTIONS) all.NODE_OPTIONS = `${all.NODE_OPTIONS ?? ''} ${process.env.SUITE_OPTIONS}`;
  for (const [k, v] of Object.entries(all)) a.push('--setenv', k, String(v));
  a.push('--chdir', work);
  return a;
}
/** Runs a command, which gets `limit` seconds. What it prints goes to `file`. */
async function run(command, options, file, limit) {
  if (options.keep || OVERLAYS) return start(command, options, file, limit);
  if (parseInt(spawnSync('du', ['-sm', options.tree]).stdout) <= COPY_MB) return start(command, { ...options, copies: true }, file, limit);
  const copy = `${options.tree}-${path.basename(options.out)}`, tree = path.join(copy, path.basename(path.dirname(options.tree)), 'tree');
  fs.rmSync(copy, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(tree), { recursive: true });
  spawnSync('cp', ['-a', '--reflink=auto', options.tree, tree], { stdio: 'inherit' });
  try { return await start(command, { ...options, tree }, file, limit); } finally { fs.rmSync(copy, { recursive: true, force: true }); }
}
function start(command, options, file, limit) {
  return new Promise((resolve) => {
    fs.appendFileSync(file, `$ ${command.join(' ')}\n`);
    const fd = fs.openSync(file, 'a');
    const first = options.copies ? ['/bin/sh', '-c', 'cp -a /tree/. . && exec "$@"', 'sh'] : [];
    const child = spawn('bwrap', [...sandbox(options), '--', ...first, ...command], { stdio: ['ignore', fd, fd], env: { PATH: process.env.PATH }, detached: true });
    fs.closeSync(fd);
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, limit * 1000);
    child.on('error', (e) => { clearTimeout(timer); resolve(`no bubblewrap: ${e.message}`); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve(late ? 'timeout' : code ?? signal); });
  });
}
/** A command may have patterns for files, which are looked up in the tree. */
const expand = (command, tree) => command.flatMap((a) => (/^[^- ][^ ]*[*{]|^[*{]/.test(a) && !a.includes(' ') ? fs.globSync(a, { cwd: tree }).sort() : [a]));

/** The tree of a package, installed and built. Made again only when its entry changes. */
async function prepare(name) {
  const s = SUITES[name], at = path.join(o.dir, name.replace('/', '+')), tree = path.join(at, 'tree'), log = path.join(at, 'prepare.txt'), stamp = path.join(at, 'stamp');
  // (a suite of our own is a folder in tests/suites/programs)
  const own = s.files && path.join(HERE, 'programs', s.files);
  const files = own && fs.readdirSync(own, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort().map((f) => [path.relative(own, f), fs.readFileSync(f, 'base64')]);
  const wanted = crypto.hash('sha256', JSON.stringify([BEFORE, process.version, s.repo, s.commit, s.install, s.prepare, s.submodules, files]));
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === wanted) return { tree, at };
  fs.rmSync(at, { recursive: true, force: true });
  fs.mkdirSync(tree, { recursive: true });
  const step = async (command, network, env, limit = 600) => {
    let code = await run(command, { exe: NODE, tree, keep: true, network, env }, log, limit);
    // (a server that did not answer)
    if (code !== 0 && network) code = await run(command, { exe: NODE, tree, keep: true, network, env }, log, limit);
    if (code !== 0) throw new Error(`${command.join(' ')}: ${code}\n${fs.readFileSync(log, 'utf8').slice(-3000)}`);
  };
  const git = (...a) => step(['git', '-c', 'init.defaultBranch=main', '-c', 'advice.detachedHead=false', '-c', 'url.https://github.com/.insteadOf=git@github.com:', ...a], true);
  if (own) fs.cpSync(own, tree, { recursive: true });
  else {
    await git('init', '-q');
    await git('fetch', '-q', '--depth', '1', `https://github.com/${s.repo}.git`, s.commit);
    await git('checkout', '-q', 'FETCH_HEAD');
  }
  if (s.submodules) await git('submodule', '-q', 'update', '--init', '--depth', '1', ...s.submodules);
  // (what they name may be a module that is still to come)
  const { NODE_OPTIONS, ...early } = s.env ?? {};
  for (const c of s.install ?? [['npm', 'install']]) {
    await step(c[0] === 'npm' ? [...c, '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--legacy-peer-deps', '--loglevel=error', `--before=${BEFORE}`] : c, true, early);
  }
  for (const c of s.prepare ?? []) await step(c[0] === 'gyp' ? commandOf('gyp', c.slice(1), tree) : c, false, s.env, c[0] === 'gyp' ? 3600 : undefined);
  fs.writeFileSync(stamp, wanted);
  return { tree, at };
}

const OFFLINE = /^Error: (?:getaddrinfo (?:EAI_AGAIN|ENOTFOUND) |connect ENETUNREACH )/;
/** The tests in what a program printed as TAP: those with tests below them by the path to them, those of tape and its like by the comment above.
 * The comments of ava name no tests: they are about hooks, and what other tests print may stand between.
 * ava prints errors that nothing catches as if they were tests. Those of a network, which is not there, are left out: a test that connects to a server elsewhere and
 * does not wait for it (is-stream) ends before or after they come, with Node too. `offline` says how many they were. All other errors count. */
function fromTap(text, isAva) {
  const above = [], found = new Map();
  found.offline = 0;
  let group = '', nested = false;
  const add = (id, state, error) => { const old = found.get(id); if (!old || state === 'fail') found.set(id, { state: old?.state === 'fail' ? 'fail' : state, error }); };
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const sub = /^( *)# Subtest: (.*)/.exec(lines[i]);
    if (sub) { nested = true; above.length = sub[1].length / 4; above.push(sub[2]); continue; }
    if (!nested && !isAva && /^# (?!tests |pass |fail |ok$|skip)/.test(lines[i])) { group = lines[i].slice(2); continue; }
    const m = /^( *)(not )?ok\b(?: \d+)?(?: -)? ?(.*?)(?:\s+# (SKIP|TODO|time=).*?)?(?: \{)?$/i.exec(lines[i]);
    if (!m) continue;
    if (isAva && m[2] && OFFLINE.test(m[3])) { found.offline++; continue; }
    const state = /skip|todo/i.test(m[4] ?? '') ? 'skip' : m[2] ? 'fail' : 'pass';
    const names = nested ? [...above.slice(0, m[1].length / 4), m[3]] : [group || m[3]];
    add(names.join(' > ').trim(), state, state === 'fail' ? lines.slice(i, i + 25).join('\n') : undefined);
  }
  return found;
}

/** What two runs of the same program never have in common: times, numbers of processes and ports, places in the library, sizes of memory, random names. */
const normal = (text) => util.stripVTControlCharacters(text).replace(/\r/g, '').replace(/\b\d+(\.\d+)? ?([mµμn]?s|seconds?|minutes?)\b/g, 'TIME').replace(/\b\d+m TIME/g, 'TIME').replace(/\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.,\d]*Z?/g, 'TIME')
  .replace(/\b\d\d?:\d\d:\d\d( [AP]M)?/g, 'TIME').replace(/\b\d{4}-\d\d-\d\dT\d\d_\d\d_\d\d_\d+Z/g, 'TIME').replace(/\bCompleted in TIME( TIME)?/g, 'Completed').replace(/(\bduration_ms:? |"(?:\w*Time|start|end|startAt|runtime|\w*[dD]uration)": ?)\d+(\.\d+)?/g, '$1TIME')
  .replace(/ \(TIME\)$/gm, '').replace(/(?<=Duration +TIME) \([\w %,]+\)/g, '').replace(/\d+ MB heap/g, 'MB heap').replace(/(127\.0\.0\.1|0\.0\.0\.0|localhost|\[::1?\]):\d{4,5}/g, '$1:PORT').replace(/(?<=\/dlx\/)[\da-f]+\/[\w-]+/g, 'RANDOM').replace(/(?<=original state \()[\da-f]+/g, 'HASH')
  .replace(/\(node:([\w/]+):\d+:\d+\)/g, '(node:$1)').replace(/\(node:\d+\)/g, '(node:PID)').replace(/^(?:[\w !#|]*\bat [^\n]*\(<anonymous>\)\n)*[\w !#|]*\bat (?:.*[( ])?(?:node:|\[eval\]).*\n?/gm, '')
  .replace(/^node:.*:\d+\n(.*\n)?( *\^+\n)?/gm, 'node:\n').replace(/[ \t]+$/gm, '')
  // (what pnpm says on the way, by the clock; its last line ends with "done")
  .replace(/^Progress: resolved [^\n]*, added \d+\n/gm, '')
  // (pnpm is a program of its own, in Rust. It names the way of the package that one of its threads happens to make first, and copies those
  // that have scripts to run, where it links the others: with Node alone it says "copied" once in ten times)
  .replace(/^Packages are (?:hard linked|copied|cloned) from /gm, 'Packages are MADE from ').trim();

/** The command for a suite's entry, and how its results are read. */
function commandOf(kind, args, tree) {
  const bin = (tool) => {
    const file = path.join(tree, 'node_modules', tool, 'package.json');
    if (!fs.existsSync(file)) throw new Error(`the package does not bring ${tool} with it`);
    const { bin: b, name } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return path.join('node_modules', tool, typeof b === 'string' ? b : b[name]);
  };
  switch (kind) {
    case 'mocha': return ['node', bin('mocha'), '--reporter', '/suites/reporters/mocha.cjs', ...args];
    case 'jest': return ['node', bin('jest'), '--reporters', '/suites/reporters/jest.cjs', '--coverage=false', ...args];
    case 'vitest': return ['node', bin('vitest'), 'run', '--reporter', '/suites/reporters/vitest.mjs', '--coverage.enabled=false', ...args];
    case 'test': return ['node', '--test', '--test-reporter=/suites/reporters/node.mjs', ...args];
    case 'gyp': return ['node', GYP, ...args];
    case 'tape': return ['node', bin('tape'), ...args];
    case 'tap': return ['node', bin('tap'), ...args];
    case 'program': return ['bash', '/suites/program.sh', ...args];
    default: return args;
  }
}
/** All tests of a suite with one of the two binaries. */
async function results(name, exe, who, { tree, at }) {
  const s = SUITES[name], out = path.join(at, who), log = path.join(out, 'output.txt'), start = Date.now(), found = new Map();
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  // (everything in one sandbox, since what a build makes has to be there for the tests)
  const steps = s.run.map(([kind, ...args], i) => ({ kind, i, command: expand(commandOf(kind, args, tree), tree) }));
  fs.writeFileSync(path.join(out, 'steps.json'), JSON.stringify(steps.map((x) => x.command)));
  const code = await run(['/usr/bin/python3', '-I', '/suites/steps.py', '/out/steps.json'], { exe, tree, out, env: { ...s.env } }, log, s.limit ?? LIMIT);
  for (const { kind, i } of steps) {
    const file = path.join(out, `${i}.results`), printed = path.join(out, `${i}.txt`), exit = path.join(out, `${i}.exit`);
    const text = fs.existsSync(printed) ? fs.readFileSync(printed, 'utf8') : '';
    const add = (id, r) => { if (s.random) id = id.replace(s.random, '*'); let n = 1, as = id; while (found.has(as)) as = `${id} #${++n}`; found.set(as, r); };
    let offline = false; // (did ava fail for errors of the network alone? It counts them with the tests that failed)
    if (/^(tap|tape|printed)$/.test(kind)) {
      const inTap = fromTap(text, s.run[i].some((a) => /^(?:.*\/)?ava(?:\/|$)/.test(a)));
      offline = inTap.offline > 0 && inTap.offline === Number(/^# fail (\d+)$/m.exec(text)?.[1]);
      for (const [id, r] of inTap) add(id, r);
    } else if (kind === 'marks') {
      for (const { groups: { id, mark, pass } } of util.stripVTControlCharacters(text).matchAll(s.marks)) add(id.trim(), { state: pass !== undefined || /[✓✔√]/.test(mark) ? 'pass' : 'fail' });
    } else if (kind === 'program') {
      for (const [, id, body] of text.matchAll(/^== (.*)\n([^]*?)(?=^== |$(?![^]))/gm)) { const said = normal(body); add(id, { state: `printed ${crypto.hash('sha256', said).slice(0, 8)}`, error: said }); }
    } else if (fs.existsSync(file)) for (const l of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) { const [id, state, error] = JSON.parse(l); add(id, { state, error }); }
    const ended = fs.existsSync(exit) ? Number(fs.readFileSync(exit, 'utf8')) : code === 'timeout' ? 'timeout' : `not ended (${code})`;
    add(`[${i + 1}: ${s.run[i].join(' ').slice(0, 120)}]`, { state: `exit ${offline && ended === 1 ? 0 : ended}`, error: text.slice(-3000) });
  }
  const seconds = (Date.now() - start) / 1000, used = path.join(out, 'processor');
  // (a suite that was stopped has none)
  const [user, system] = fs.existsSync(used) ? fs.readFileSync(used, 'utf8').split(' ').map(Number) : [NaN, NaN];
  const all = { seconds, user, system, tests: [...found].map(([id, r]) => [id, r.state, r.error]) };
  fs.writeFileSync(path.join(at, `${who}.json`), JSON.stringify(all));
  return all;
}

// `differs NAME: TEST` and `varies NAME: TEST`, with `*` for any text, below comments that say why
const stays = fs.readFileSync(path.join(HERE, 'stays.txt'), 'utf8').split('\n').filter((l) => /^(differs|varies) /.test(l)).map((l) => {
  const [, how, name, test] = /^(\w+) ([^:]+): (.*)$/.exec(l);
  return { how, name, line: l, used: false, test: new RegExp(`^${test.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's') };
});
/** The lines of two texts that are not in both, with one before them. */
function unlike(a, b) {
  const lines = util.diff(a.split('\n'), b.split('\n')); // (from the second to the first)
  return lines.filter(([how], i) => how !== 0 || (lines[i + 1]?.[0] ?? 0) !== 0).map(([how, l]) => `${how === 0 ? ' ' : how > 0 ? 'node' : 'bode'}\t${l.slice(0, 1000)}`).slice(0, 80).join('\n');
}
/** The tests that differ and are not expected to: `[id, with Node, with bode, error]`. */
function differences(name, node, bode) {
  const a = new Map(node.tests.map((t) => [t[0], t])), b = new Map(bode.tests.map((t) => [t[0], t])), found = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id), y = b.get(id);
    if (x?.[1] === y?.[1]) continue;
    const known = stays.filter((s) => s.name === name && s.test.test(id));
    for (const s of known) s.used = true;
    if (known.length === 0) found.push([id, x?.[1] ?? 'missing', y?.[1] ?? 'missing', x?.[1].startsWith('printed') && y ? unlike(x[2], y[2]) : y?.[2] ?? x?.[2]]);
  }
  return found;
}

/** What a suite costs with both: the processor time of all its processes, that of the system alone, and how long it takes. */
async function times(name, place) {
  const runs = { node: [], bode: [] };
  for (let i = 0; i < o.turns; i++) for (const who of i % 2 ? ['bode', 'node'] : ['node', 'bode']) runs[who].push(await results(name, who === 'node' ? NODE : o.bin, who, place));
  const median = (l) => l.toSorted((a, b) => a - b)[l.length >> 1], of = (who, f) => median(runs[who].map(f)), all = (r) => r.user + r.system;
  const say = (who) => `${of(who, all).toFixed(1)} s (${runs[who].map((r) => all(r).toFixed(1)).join(' ')}; system ${of(who, (r) => r.system).toFixed(1)}; takes ${of(who, (r) => r.seconds).toFixed(1)}; ${runs[who].map((r) => r.tests.filter((t) => t[1] !== 'fail').length).join(' ')} tests)`;
  console.log(`processor ${name}: ${(of('bode', all) / of('node', all)).toFixed(2)} times Node's: Node ${say('node')}, bode ${say('bode')}`);
}

if (o.in) {
  if (!OVERLAYS) { console.error('--in needs a bubblewrap with overlays, 0.11 or later'); process.exit(2); }
  const { tree } = await prepare(o.in);
  for (const [who, exe] of [['node', NODE], ['bode', o.bin]]) {
    console.log(`--- ${who}`);
    const r = spawnSync('bwrap', [...sandbox({ exe, tree, env: { ...SUITES[o.in].env, SUITE_RESULTS: '/tmp/results' } }), '--', ...names], { stdio: ['ignore', 'inherit', 'inherit'], timeout: LIMIT * 1000, killSignal: 'SIGKILL' });
    console.log(`--- exit ${r.status ?? r.signal}`);
  }
  process.exit();
}
let list = Object.keys(SUITES).filter((n) => (names.length === 0 ? !SUITES[n].off : names.includes(n)));
if (o.shard) list = list.filter((_, i) => i % o.shard[1] === o.shard[0] - 1);
if (spawnSync('bwrap', ['--version']).status !== 0) { console.error('needs bubblewrap: these packages are the code of others'); process.exit(2); }
const queue = [...list];
let same = 0;
await Promise.all(Array.from({ length: o.jobs }, async () => {
  for (let name; (name = queue.shift()) !== undefined;) {
    let place;
    try {
      place = await prepare(name);
      for (const [kind, ...args] of SUITES[name].run) commandOf(kind, args, place.tree);
    } catch (e) { console.log(`NOT PREPARED ${name}: ${e.message}`); process.exitCode = 1; continue; }
    if (o.prepare) { console.log(`prepared ${name}`); continue; }
    if (o.turns) { await times(name, place); continue; }
    const before = path.join(place.at, 'node.json');
    let node = o.reuse && fs.existsSync(before) ? JSON.parse(fs.readFileSync(before, 'utf8')) : await results(name, NODE, 'node', place);
    let bode = await results(name, o.bin, 'bode', place), found = differences(name, node, bode);
    // (up to three times more while Node's own runs do not agree: a suite may end early on a busy machine)
    for (let times = 0; found.length > 0 && o.again && times < 3; times++) {
      const first = new Set(found.map((d) => d[0])), old = node;
      node = await results(name, NODE, 'node', place);
      bode = await results(name, o.bin, 'bode', place);
      found = differences(name, node, bode).filter((d) => first.has(d[0]));
      const unlike = differences(name, old, node);
      if (unlike.length === 0) break;
      if (o.show) for (const [id, x, y] of unlike.slice(0, 20)) console.log(`  ${name}, Node's own runs: ${x} | ${y}  ${id}${[old, node].map((r) => r.tests.find((t) => t[0] === id && t[1] === 'fail')?.[2]).filter(Boolean).map((e) => `\n${e.replace(/^/gm, '      ')}`).join('')}`);
    }
    // (some runners only say how many passed, which is then the name of a test)
    const count = (r, s) => r.tests.filter((t) => t[1] === s || (s === 'pass' && t[1].startsWith('printed'))).reduce((n, t) => n + Number(/^(\d+) passed/.exec(t[0])?.[1] ?? 1), 0);
    // (nothing that passes with Node: then the entry in the list is wrong, and says nothing about bode)
    const empty = count(node, 'pass') === 0 && !node.tests.some((t) => t[1] === 'exit 0' && /: (plain|program) /.test(t[0]));
    if (found.length === 0 && !empty) same++; else process.exitCode = 1;
    // (without tests that have names: only commands, of which how they end is compared)
    const ends = (r) => r.tests.map((t) => t[1]).join(', '), only = !empty && node.tests.every((t) => /^\[\d+: /.test(t[0]));
    if (only) console.log(`${found.length === 0 ? 'same' : 'DIFFERENT'} ${name} ${SUITES[name].version}: only how it ends is compared: with Node ${ends(node)}, ${node.seconds.toFixed(0)} s; with bode ${ends(bode)}, ${bode.seconds.toFixed(0)} s`);
    else console.log(`${empty ? 'NOTHING RUN' : found.length === 0 ? 'same' : 'DIFFERENT'} ${name} ${SUITES[name].version}: with Node ${count(node, 'pass')} pass, ${count(node, 'fail')} fail, ${node.seconds.toFixed(0)} s; with bode ${count(bode, 'pass')}, ${count(bode, 'fail')}, ${bode.seconds.toFixed(0)} s`);
    // (then all there is to go by is what the commands printed)
    if (o.printed) for (const [id, state, error] of node.tests) if (state.startsWith('printed')) console.log(`  == ${id}\n${error.replace(/^/gm, '  ').slice(0, 3000)}`);
    if (empty && o.show) for (const [who, r] of [['Node', node], ['bode', bode]]) for (const [id, state, error] of r.tests) console.log(`  with ${who}, ${state}  ${id}\n${(error ?? '').replace(/^/gm, '      ')}`);
    for (const [id, x, y, error] of found.slice(0, o.show ? Infinity : 40)) {
      console.log(`  ${x} | ${y}  ${id}`);
      if (o.show && error) console.log(error.replace(/^/gm, '      '));
    }
    if (found.length > 40 && !o.show) console.log(`  and ${found.length - 40} more`);
  }
}));
if (!o.prepare && !o.turns) console.log(`${same} of ${list.length} the same`);
