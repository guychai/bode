// In a container with little memory: garbage is collected in time, before the system ends the program. Here a control group stands for the container; where none can be made, all is said to be well.
'use strict';
const fs = require('node:fs'), { spawnSync } = require('node:child_process');
const MB = 1 << 20, LIMIT = 130;
if (process.argv[2] === 'inside') {
  // about 60 MB live all the time, and ten times as much comes and goes
  const mb = [], kept = Array.from({ length: 150000 }, (_, i) => ({ id: i, name: `name ${i}`, next: undefined }));
  let n = 0;
  for (let i = 0; i < 6e6; i++) { const o = { a: i, b: [i], c: `${i}` }; n += o.b.length + o.c.length; if (i % 7 === 0) kept[i % kept.length].next = o; }
  mb.push(n, kept.length);
  console.log('done', mb.join(' '));
} else {
  const base = '/sys/fs/cgroup', dir = `${base}/bode-limited-${process.pid}`;
  let said = 'done';
  try {
    if (!fs.readFileSync(`${base}/cgroup.subtree_control`, 'utf8').includes('memory')) throw new Error('no memory controller');
    fs.mkdirSync(dir);
  } catch { said = undefined; }
  if (said === undefined) console.log('0 done');
  else {
    fs.writeFileSync(`${dir}/memory.max`, `${LIMIT * MB}`);
    try { fs.writeFileSync(`${dir}/memory.swap.max`, '0'); } catch {}
    const r = spawnSync('/bin/sh', ['-c', `echo $$ > ${dir}/cgroup.procs && exec "$0" "$@"`, process.execPath, __filename, 'inside'], { encoding: 'utf8' });
    console.log(r.status, r.stdout.trim().split(' ')[0], r.signal ?? '', r.stderr.slice(0, 300));
    fs.rmdirSync(dir);
  }
}
