// Sums up the CPU profiles in a folder: how many processes, how long each, and by which files and functions the time went.
const fs = require('fs'), dir = process.argv[1] ?? process.argv[2], own = {}, file = {}, runs = [];
for (const f of fs.readdirSync(dir)) {
  let p; try { p = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); } catch { continue; }
  const at = new Map(p.nodes.map((n) => [n.id, n])); let sum = 0, idle = 0;
  for (let i = 0; i < p.samples.length; i++) {
    const n = at.get(p.samples[i]), d = Math.max(0, p.timeDeltas[i] ?? 0) / 1e3, c = n.callFrame;
    if (c.functionName === '(idle)') { idle += d; continue; }
    sum += d;
    const where = c.url.replace(/^file:\/\//, '').replace(/^.*node_modules\//, 'nm/');
    const k = `${c.functionName || '(anonymous)'} ${where}:${c.lineNumber + 1}`, w = where || c.functionName;
    own[k] = (own[k] ?? 0) + d; file[w] = (file[w] ?? 0) + d;
  }
  runs.push([sum, idle, p.nodes.find((n) => /^file:|^\//.test(n.callFrame.url))?.callFrame.url.slice(-50)]);
}
runs.sort((a, b) => b[0] - a[0]);
const all = runs.reduce((a, r) => a + r[0], 0), most = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `   ${v.toFixed(0).padStart(7)} ${(100 * v / all).toFixed(1).padStart(5)}%  ${k.slice(-110)}`).join('\n');
console.log(`${process.versions.v8 ? process.execPath : ''} ${runs.length} processes, ${all.toFixed(0)} ms at work, median ${(runs[runs.length >> 1]?.[0] ?? 0).toFixed(0)}, most ${runs.slice(0, 5).map((r) => `${r[0].toFixed(0)} (idle ${r[1].toFixed(0)}) ${r[2]}`).join('; ')}`);
console.log(` files\n${most(file, 14)}\n functions\n${most(own, 32)}`);
