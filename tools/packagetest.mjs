#!/usr/bin/env node
// Runs programs that use well-known npm packages, and tools from npm, with Node and with bode, and compares
// what they print. The packages of tests/packages/package.json are installed, without their install scripts,
// into third_party/packages (not committed).
//
//   node tools/packagetest.mjs [NAME...] [--bin PATH] [--jobs N] [--show]      (--list prints the names)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const FROM = path.join(ROOT, 'tests/packages'), DIR = path.join(ROOT, 'third_party/packages');
const names = [], o = { bin: path.join(ROOT, 'bode'), jobs: 2, show: false };
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  if (a[i] === '--bin') o.bin = path.resolve(a[++i]);
  else if (a[i] === '--jobs') o.jobs = Number(a[++i]);
  else if (a[i] === '--show' || a[i] === '--list') o[a[i].slice(2)] = true;
  else names.push(a[i]);
}

// the packages, again only when the list of them changed
fs.mkdirSync(DIR, { recursive: true });
const wanted = fs.readFileSync(path.join(FROM, 'package.json'), 'utf8'), stamp = path.join(DIR, '.installed');
fs.cpSync(FROM, DIR, { recursive: true });
if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== wanted) {
  console.error('installing the packages');
  const r = spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', '--legacy-peer-deps'], { cwd: DIR, stdio: ['ignore', 2, 2] });
  if (r.status !== 0) process.exit(1);
  fs.writeFileSync(stamp, wanted);
}

const bin = (p) => path.join('node_modules', p);
const install = '{"name":"q","version":"1.0.0","license":"MIT","dependencies":{"express":"4.22.3","is-odd":"3.0.1"}}';
const packageManager = (...args) => ({ args, inTemp: { 'package.json': install }, after: (dir) => fs.readdirSync(path.join(dir, 'node_modules')).filter((n) => n[0] !== '.').join(' '), quiet: true });
const TESTS = {
  mocha: { args: [bin('mocha/bin/mocha.js'), 'suites/mocha.spec.cjs'] },
  jest: { args: [bin('jest/bin/jest.js'), '--rootDir', 'suites', '--testMatch', '**/jest.test.cjs', '-i', '--no-cache'] },
  vitest: { args: [bin('vitest/vitest.mjs'), 'run', '--root', 'suites', 'vitest.spec.mjs'] },
  tsc: { args: [bin('typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck', '--types', 'node', 'suites/enum.ts'] },
  tsx: { args: [bin('tsx/dist/cli.mjs'), 'suites/enum.ts'] },
  vite: { args: [bin('vite/bin/vite.js'), 'build', 'vite', '--outDir', 'TEMP', '--emptyOutDir'] },
  next: { args: [bin('next/dist/bin/next'), 'build', 'next'], before: () => fs.rmSync(path.join(DIR, 'next/.next'), { recursive: true, force: true }) },
  npm: packageManager(bin('npm/bin/npm-cli.js'), 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', 'TEMP/.cache'),
  pnpm: packageManager(bin('pnpm/bin/pnpm.cjs'), 'install', '--ignore-scripts', '--store-dir', 'TEMP/.store'),
  yarn: packageManager(bin('yarn/bin/yarn.js'), 'install', '--ignore-scripts', '--cache-folder', 'TEMP/.cache'),
};
for (const f of fs.readdirSync(path.join(FROM, 'programs'))) TESTS[path.parse(f).name] = { args: [`programs/${f}`] };

if (o.list) { console.log(Object.keys(TESTS).join('\n')); process.exit(0); }

/** What differs between any two runs: times, places in the library, temporary directories. */
// (Jest leaves out the time of a test that took less than a millisecond)
const normal = (text, temp) => text.replaceAll(temp, 'TEMP').replaceAll(path.basename(temp), 'TEMP').replace(/\d+(\.\d+)? ?m?s\b/g, 'TIME').replace(/ \(TIME\)$/gm, '').replace(/\d\d:\d\d:\d\d/g, 'TIME').replace(/\(node:([\w/]+):\d+:\d+\)/g, '(node:$1)').replace(/\d+%/g, 'PERCENT').replace(/^.*Duration.*$/gm, '');
async function run(exe, test) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-'));
  for (const [name, text] of Object.entries(test.inTemp ?? {})) fs.writeFileSync(path.join(temp, name), text);
  test.before?.();
  const args = test.args.map((a) => a.replace('TEMP', temp));
  if (test.inTemp) args[0] = path.join(DIR, args[0]);
  const start = Date.now();
  let out = '';
  const code = await new Promise((resolve) => {
    // (one pipe for both, which keeps the order in which they were written; two would be read in any order)
    const child = spawn('/bin/sh', ['-c', 'exec "$0" "$@" 2>&1', exe, ...args], { cwd: test.inTemp ? temp : DIR, stdio: ['ignore', 'pipe', 'ignore'], detached: true, env: { ...process.env, NO_COLOR: '1', CI: '1', NEXT_TELEMETRY_DISABLED: '1' } });
    const timer = setTimeout(() => { out += '\ntimeout'; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it just ended */ } }, 180_000);
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('close', (c, signal) => { clearTimeout(timer); resolve(c ?? signal); });
  });
  if (test.quiet && code === 0) out = '';
  const after = test.after && code === 0 ? test.after(temp) : '';
  fs.rmSync(temp, { recursive: true, force: true });
  return { text: `${normal(out, temp)}\n${after}\nexit ${code}`.trim(), seconds: (Date.now() - start) / 1000, code };
}

const queue = Object.keys(TESTS).filter((n) => names.length === 0 || names.includes(n));
let same = 0;
const count = queue.length;
await Promise.all(Array.from({ length: o.jobs }, async () => {
  for (let name; (name = queue.shift()) !== undefined;) {
    const a = await run('node', TESTS[name]), b = await run(o.bin, TESTS[name]);
    const ok = a.text === b.text;
    if (ok) same++; else process.exitCode = 1;
    console.log(`${ok ? 'same' : 'DIFFERENT'} ${name}  ${a.seconds.toFixed(1)} s, ${b.seconds.toFixed(1)} s`);
    if (o.show || !ok) console.log(`--- node\n${a.text}\n--- bode\n${b.text}`);
  }
}));
console.log(`${same} of ${count} the same`);
