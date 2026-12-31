// run.mjs APP ROUNDS COUNT NAME=BIN... : samples servers in turns and prints microseconds of a request by layer and by function, the median of all rounds
import fs from 'node:fs'; import path from 'node:path'; import { spawn, spawnSync, execFileSync } from 'node:child_process'; import { once } from 'node:events';
const HERE = import.meta.dirname, ROOT = path.resolve(HERE, '../../..'), DIR = path.join(ROOT, 'third_party/apps'), OUT = fs.mkdtempSync('/tmp/layers-');
const [app, rounds, count, ...bins] = process.argv.slice(2), list = bins.map((b) => b.split(/[=@]/)).map(([n, b, jit]) => [n, fs.realpathSync(b.includes('/') ? b : execFileSync('which', [b], { encoding: 'utf8' }).trim()), jit]);
fs.cpSync(path.join(ROOT, 'tools/bench/apps'), DIR, { recursive: true }); for (const f of ['client', 'now', 'plain', 'plainjson']) fs.copyFileSync(path.join(HERE, `${f}.js`), path.join(DIR, `${f}.js`));
if (!app.startsWith('plain') && !fs.existsSync(path.join(DIR, 'node_modules'))) spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: DIR, stdio: 'inherit' });
execFileSync('cc', ['-O2', '-w', '-o', path.join(OUT, 'sample'), path.join(HERE, 'sample.c')]);
const got = new Map(list.map(([n]) => [n, []]));
for (let r = 0; r < +rounds; r++) for (const [n, bin, jit] of r % 2 ? list.toReversed() : list) {
  const at = path.join(OUT, n), log = fs.openSync(`${at}.log`, 'w'), isBode = !/node$/.test(bin);
  fs.rmSync('/tmp/go', { force: true }); fs.rmSync(`${at}.rate`, { force: true });
  const p = spawn(path.join(OUT, 'sample'), [count, at, bin, ...(isBode ? [] : ['--perf-basic-prof']), '--require', './now.js', `./${app}.js`], { cwd: DIR, stdio: ['ignore', 'pipe', log], env: { ...process.env, NODE_ENV: 'production', ...(isBode && { BODE_JIT: jit ? `map,${jit}` : 'map' }) } });
  let text = ''; for await (const d of p.stdout) { text += d; if (/^\d+$/m.test(text)) break; }
  const c = spawn(process.execPath, ['client.js', /^\d+$/m.exec(text)[0], app, 'all', process.env.WARM ?? '60000'], { cwd: DIR, stdio: 'ignore', env: { ...process.env, OUT: at } });
  await once(p, 'exit'); c.kill(); fs.closeSync(log); for (const f of fs.readdirSync('/tmp')) if (/^perf-\d+\.map$/.test(f)) fs.rmSync(`/tmp/${f}`);
  const x = spawnSync(process.execPath, [path.join(HERE, 'layers.mjs'), at, bin], { encoding: 'utf8', env: { ...process.env, JSON_OUT: `${at}.json` } }); if (x.status !== 0) { console.log(n, x.stderr.slice(-600)); continue; }
  const j = JSON.parse(fs.readFileSync(`${at}.json`)); got.get(n).push(j); console.log(`round ${r} ${n}: ${j.busy.toFixed(1)} us, ${j.rate.toFixed(0)}/s, idle ${(j.idle * 100).toFixed(0)} %`);
}
const mid = (l) => l.toSorted((a, b) => a - b)[l.length >> 1] ?? 0, cols = ['all', 'own', 'shared', 'native', 'collector', 'system'];
const table = (what, rows, by = cols) => { for (const [n, all] of got) { console.log(`\n${n}, ${what}: ${by.map((c) => c.padStart(9)).join('')}`); const keys = new Set(all.flatMap((j) => Object.keys(j[what]))), v = (k, c) => mid(all.map((j) => j[what][k]?.[c] ?? 0));
  if (what === 'layers') { const sum = (c) => mid(all.map((j) => Object.values(j.layers).reduce((a, l) => a + (l[c] ?? 0), 0))); console.log(by.map((c) => sum(c).toFixed(2).padStart(9)).join('') + '  sum'); }
  for (const k of [...keys].sort((a, b) => what === 'layers' ? (a < b ? -1 : 1) : v(b, 'all') - v(a, 'all')).slice(0, rows)) console.log(by.map((c) => v(k, c).toFixed(2).padStart(9)).join('') + '  ' + k.replace(/.*node_modules\//, '').slice(0, 90)); } };
fs.mkdirSync('out', { recursive: true });
for (const [n, all] of got) { const o = {}; for (const what of ['layers', 'functions', 'shared']) { o[what] = {}; for (const k of new Set(all.flatMap((j) => Object.keys(j[what])))) { const r = {}; for (const c of cols) { const x = all.reduce((a, j) => a + (j[what][k]?.[c] ?? 0), 0) / all.length; if (x > 0) r[c] = +x.toFixed(4); } o[what][k] = r; } } fs.writeFileSync(`out/${app}-${n}.json`, JSON.stringify(o)); }
table('layers', 40); table('functions', +(process.env.ROWS ?? 70)); table('shared', 60, ['all']);
process.exit();
