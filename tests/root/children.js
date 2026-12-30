// Programs that are started for another user or group: which rights they have, what they can open, and what is said when that fails.
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path');
const dir = process.argv[2];
const secret = path.join(dir, 'secret');
fs.writeFileSync(secret, 'x', { mode: 0o600 });
const look = 'grep -E "^(Uid|Gid|Groups|CapEff|SigBlk|SigIgn)" /proc/self/status | tr -s "\\t " " "; cat "$1" 2>/dev/null || echo closed; ps -o sid= -p $$ | grep -qw $$ && echo own session; pwd';
const args = ['-c', look, 'sh', secret];
const shown = (r) => JSON.stringify([r.status, r.signal, r.error && [r.error.code, r.error.message], r.stdout && String(r.stdout), r.stderr && String(r.stderr)]);
const all = [{ uid: 1 }, { gid: 1 }, { uid: 1, gid: 1 }, { uid: 0 }, { uid: 0, gid: 0 }, { uid: 1, gid: 2, detached: true }, { uid: 1, cwd: '/usr' }, { uid: -1 }, { gid: -1 }, { uid: 1, cwd: '/none' }, {}];
process.setgroups([5, 6]);
for (const o of all) console.log(JSON.stringify(o), shown(cp.spawnSync('sh', args, { cwd: '/', ...o })));
console.log(shown(cp.spawnSync('id; pwd', { uid: 1, cwd: '/', shell: true })));
console.log(shown(cp.spawnSync('cat', [], { uid: 1, input: 'over standard input' })));
const script = path.join(dir, 'script'); fs.writeFileSync(script, 'echo "$1 $(id -u)"'); fs.chmodSync(script, 0o755);
console.log(cp.execFileSync(script, ['a script without a first line'], { uid: 1, encoding: 'utf8' }));
fs.chmodSync(script, 0o700);
console.log(shown(cp.spawnSync(script, { uid: 1 })).replaceAll(dir, 'DIR'));
(async () => {
  for (const o of all) {
    let child;
    try { child = cp.spawn('sh', args, { cwd: '/', ...o, stdio: ['ignore', 'pipe', 'inherit', 'pipe'] }); } catch (e) { console.log(JSON.stringify(o), e.code, e.message); continue; }
    let text = '';
    child.stdout?.on('data', (d) => { text += d; });
    const how = await new Promise((f) => { child.on('error', (e) => f([e.code, e.message])); child.on('close', (...a) => f(a)); });
    console.log(JSON.stringify(o), JSON.stringify(how), typeof child.pid, JSON.stringify(text));
  }
  // with a channel, and many at once
  const child = cp.fork(path.join(__dirname, 'child.js'), { uid: 1, gid: 1 });
  console.log(await new Promise((f) => child.once('message', f)));
  child.disconnect();
  const many = await Promise.all(Array.from({ length: 40 }, (_, i) => new Promise((f) => cp.execFile('id', ['-u'], { uid: i }, (e, out) => f(e ? e.message : Number(out))))));
  console.log(many.join());
})();
