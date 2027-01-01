// Sums what BODE_SWITCHES left: node tools/switches.mjs DIR NAME
import fs from 'node:fs'; import path from 'node:path';
const [dir, name] = process.argv.slice(2), sites = new Map(); let all = 0, files = 0, most = 0;
for (const f of fs.globSync(`${dir}/${name}/**/switches-*.txt`, { exclude: (p) => String(p).includes('tree') })) {
  const [head, ...rest] = fs.readFileSync(f, 'utf8').trim().split('\n'); files++;
  all += parseInt(head); most = Math.max(most, +/(\d+) contexts/.exec(head)[1]);
  for (const l of rest) { const i = l.indexOf(' '); const k = l.slice(i + 1); sites.set(k, (sites.get(k) ?? 0) + +l.slice(0, i)); }
}
const used = fs.globSync(`${dir}/${name}/**/processor`, { exclude: (p) => String(p).includes('tree') }).map((f) => `${path.basename(path.dirname(f))} ${fs.readFileSync(f, 'utf8')}`);
console.log(`SWITCHES ${name}: ${all} in ${files} processes or threads, up to ${most} contexts in one; processor ${used.join(', ')}`);
for (const [k, n] of [...sites].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`   ${n} ${k}`);
