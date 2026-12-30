// When the loop ends: timers come last in a turn, and what happens to something that is not waited for (a watcher, a socket) after nothing else is left goes unseen.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), dgram = require('dgram'), { spawnSync } = require('child_process');
if (process.argv[2]) {
  const f = path.join(os.tmpdir(), `lp-${process.pid}`); fs.writeFileSync(f, ''); process.on('exit', () => { fs.unlinkSync(f); console.log('exit'); });
  const poke = () => fs.writeFileSync(f, 'x'), say = (n) => () => console.log(n);
  ({ timeout() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); setTimeout(poke, 20); },
     immediate() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); setImmediate(poke); },
     main() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); poke(); },
     read() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); fs.readFile(f, poke); },
     timers() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); setTimeout(() => { poke(); setTimeout(say('later'), 1); }, 20); },
     timerThenImmediate() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); setTimeout(() => { poke(); setImmediate(say('immediate')); }, 20); },
     udp() { const s = dgram.createSocket('udp4', () => console.log('message')); s.bind(0, '127.0.0.1', () => { s.unref(); const p = s.address().port, c = dgram.createSocket('udp4'); setTimeout(() => { c.send('x', p, '127.0.0.1'); c.unref(); }, 20); }); },
     beforeExit() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); process.once('beforeExit', () => { console.log('beforeExit'); poke(); }); },
     beforeExitTimer() { const w = fs.watch(f, { persistent: false }, () => { console.log('event'); w.close(); }); process.once('beforeExit', () => { console.log('beforeExit'); setTimeout(poke, 5); }); },
  })[process.argv[2]]();
} else for (const k of ['timeout', 'immediate', 'main', 'read', 'timers', 'timerThenImmediate', 'udp', 'beforeExit', 'beforeExitTimer']) { const s = new Map(); for (let i = 0; i < 3; i++) { const o = spawnSync(process.execPath, [__filename, k], { encoding: 'utf8' }); const t = (o.stdout + o.stderr.slice(0, 200)).trim().replaceAll('\n', ' '); s.set(t, (s.get(t) ?? 0) + 1); } console.log(k.padEnd(20), [...s].map(([t, n]) => `${n}x ${t}`).join(' / ')); }
