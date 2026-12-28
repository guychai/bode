// bode --expose-gc stress.mjs DIR JOBS SECONDS [share of workers ended early] [seed]
import { Worker } from 'node:worker_threads';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, pbkdf2 } from 'node:crypto';
const [dir, jobs, seconds, early = 0, seed = 1] = [process.argv[2], ...process.argv.slice(3).map(Number)];
const cases = JSON.parse(readFileSync(`${dir}/cases.json`));
let x = seed; const random = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0x1000000;
const end = Date.now() + seconds * 1000;
const n = { run: 0, ended: 0, bad: 0 };
const mem = () => { const s = readFileSync('/proc/self/status', 'latin1'); return { rss: +/VmRSS:\s*(\d+)/.exec(s)[1] >> 10, vm: +/VmSize:\s*(\d+)/.exec(s)[1] >> 10, threads: +/Threads:\s*(\d+)/.exec(s)[1], fds: readdirSync('/proc/self/fd').length }; };
const one = () => new Promise((done) => {
  const c = cases[Math.floor(random() * cases.length)], cut = random() < early;
  const w = new Worker(c.file, { argv: c.argv, stdout: true });
  const me = { c, cut, w, t: Date.now(), exited: false, len: () => out.length }; open.add(me);
  let out = '', error;
  w.stdout.setEncoding('utf8'); w.stdout.on('data', (d) => { out += d; });
  w.on('error', (e) => { error = e; });
  if (cut) setTimeout(() => w.terminate(), random() * 120);
  const closed = new Promise((r) => { w.stdout.on('close', r); w.stdout.on('end', r); });
  w.on('exit', async (code) => {
    me.exited = true;
    if (!cut) await closed;
    open.delete(me); n.run++;
    if (cut) { n.ended++; if (!c.out.startsWith(out)) { n.bad++; console.log('CUT DIFFERS', c.file, c.argv); } } else if (out !== c.out || code !== 0) { n.bad++; const i = [...out].findIndex((ch, k) => ch !== c.out[k]); console.log('DIFFERS', c.file, c.argv, code, error?.message, out.length, c.out.length, JSON.stringify(out.slice(Math.max(0, i - 40), i + 60)), JSON.stringify(c.out.slice(Math.max(0, i - 40), i + 60))); }
    done();
  });
});
const open = new Set();
setTimeout(() => {
  for (const o of open) console.log('STUCK', o.c.file, o.c.argv, 'cut', o.cut, 'exited', o.exited, 'for', Date.now() - o.t, 'out', o.len(), 'of', o.c.out.length, 'thread', o.w.threadId);
  for (const t of readdirSync('/proc/self/task')) { const r = (f) => { try { return readFileSync(`/proc/self/task/${t}/${f}`, 'latin1').trim(); } catch (e) { return e.code; } }; console.log(t, r('comm'), r('syscall'), r('wchan'), r('stat').split(' ').slice(2, 3), r('stat').split(' ').slice(13, 15)); }
  console.log(JSON.stringify(n)); process.kill(process.pid, 9);
}, seconds * 1000 + 15000).unref();
const log = [mem()];
const t = setInterval(() => log.push(mem()), Math.max(1000, seconds * 250));
await Promise.all(Array.from({ length: jobs }, async () => { while (Date.now() < end) await one(); }));
clearInterval(t); gc(); log.push(mem());
console.log(JSON.stringify(n)); for (const l of log) console.log(JSON.stringify(l));
process.exitCode = n.bad ? 1 : 0;
