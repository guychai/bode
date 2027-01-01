'use strict';
// Measure (not for main): the functions of the processor profiles in a folder that took the most time themselves, and with what they call
const fs = require('node:fs'), dir = process.argv[2], most = Number(process.argv[3] ?? 45);
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.cpuprofile'))) {
  const p = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')), byId = new Map(p.nodes.map((n) => [n.id, n])), self = new Map(); let all = 0;
  for (let i = 0; i < p.samples.length; i++) { const d = Math.max(0, p.timeDeltas[i]); self.set(p.samples[i], (self.get(p.samples[i]) ?? 0) + d); all += d; }
  if (all < 3e6) continue;
  const name = (n) => { const c = n.callFrame; return `${c.functionName || '(anonymous)'} ${c.url.replace(/^.*\/(node_modules|lib|test)\//, '$1/')}:${c.lineNumber + 1}`; };
  const own = new Map(), total = new Map();
  (function walk() {
    const stack = [[p.nodes[0], 0]], path = []; const sums = new Map();
    while (stack.length > 0) {
      const top = stack[stack.length - 1], n = top[0], kids = n.children ?? [];
      if (top[1] === 0) { path.push(name(n)); sums.set(n.id, self.get(n.id) ?? 0); own.set(path[path.length - 1], (own.get(path[path.length - 1]) ?? 0) + (self.get(n.id) ?? 0)); }
      if (top[1] < kids.length) { stack.push([byId.get(kids[top[1]++]), 0]); continue; }
      stack.pop(); const k = path.pop(), s = sums.get(n.id);
      if (!path.includes(k)) total.set(k, (total.get(k) ?? 0) + s);
      if (stack.length > 0) { const up = stack[stack.length - 1][0].id; sums.set(up, sums.get(up) + s); }
    }
  })();
  console.log(`PROFILE ${(all / 1e6).toFixed(1)} s, ${p.samples.length} samples`);
  for (const [k, v] of [...own].sort((a, b) => b[1] - a[1]).slice(0, most)) console.log(`SELF ${(v / 1e6).toFixed(2)} s ${(100 * v / all).toFixed(1)} % ${k}`);
  for (const [k, v] of [...total].sort((a, b) => b[1] - a[1]).slice(0, most)) console.log(`WITH ${(v / 1e6).toFixed(2)} s ${k}`);
}
