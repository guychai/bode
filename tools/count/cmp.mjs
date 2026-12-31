import { spawnSync } from 'node:child_process';
const [script, rounds, ...bins] = process.argv.slice(2), best = bins.map(() => ({}));
for (let r = 0; r < +rounds; r++) bins.forEach((b, i) => { const s = spawnSync(b, [script], { encoding: 'utf8' }); if (s.status) console.log(b, s.stderr.slice(-300)); const o = JSON.parse(s.stdout); for (const k in o) best[i][k] = Math.min(best[i][k] ?? Infinity, o[k]); });
console.log(''.padEnd(28) + bins.map((b) => b.slice(-14).padStart(16)).join('') + '   each/first');
for (const k in best[0]) console.log(k.padEnd(28) + best.map((o) => o[k].toFixed(1).padStart(16)).join('') + '   ' + best.slice(1).map((o) => (o[k] / best[0][k]).toFixed(2)).join('  '));
