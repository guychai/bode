#!/usr/bin/env node
// What the profiles in two folders say, one beside the other: node tools/profdiff.mjs NODE-DIR BODE-DIR [HOW-MANY]
import fs from 'node:fs';
const [a, b, most = 40] = process.argv.slice(2);
function read(dir) {
  const groups = new Map(), funs = new Map(); let all = 0, files = 0; const each = [];
  for (const f of fs.readdirSync(dir)) {
    let p; try { p = JSON.parse(fs.readFileSync(`${dir}/${f}`)); } catch { console.log('not whole:', f); continue; }
    files++;
    const at = new Map(p.nodes.map((n) => [n.id, n.callFrame])); let own = 0;
    p.samples.forEach((s, i) => {
      const c = at.get(s), d = p.timeDeltas[i] / 1000;
      if (c.functionName === '(idle)') return;
      const url = c.url.replace(/^file:\/\//, '');
      const g = url === '' ? (c.functionName.startsWith('(') ? c.functionName : 'built in') : url.startsWith('node:') ? 'library' : /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(url)?.[1] ?? 'own code';
      const k = `${c.functionName || '(anonymous)'} ${g === 'library' ? url : g}:${c.lineNumber + 1}`;
      groups.set(g, (groups.get(g) ?? 0) + d); funs.set(k, (funs.get(k) ?? 0) + d); own += d;
    });
    all += own; each.push(Math.round(own));
  }
  return { groups, funs, all, files, each };
}
const x = read(a), y = read(b);
console.log(`${a}: ${x.files} files, ${x.all.toFixed(0)} ms (${x.each.join(' ')})\n${b}: ${y.files} files, ${y.all.toFixed(0)} ms (${y.each.join(' ')})`);
const show = (m, n, k) => { for (const [name, d] of [...new Set([...m.keys(), ...n.keys()])].map((q) => [q, (n.get(q) ?? 0) - (m.get(q) ?? 0)]).sort((p, q) => Math.abs(q[1]) - Math.abs(p[1])).slice(0, k)) console.log(`${(m.get(name) ?? 0).toFixed(0).padStart(7)} ${(n.get(name) ?? 0).toFixed(0).padStart(7)} ${(d > 0 ? '+' : '') + d.toFixed(0)}`.padEnd(26), name); };
console.log('\n   Node    bode, ms by package'); show(x.groups, y.groups, 20);
console.log('\n   Node    bode, ms by function'); show(x.funs, y.funs, +most);
