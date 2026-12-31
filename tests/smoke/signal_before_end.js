// Ctrl-c goes to a program and its children: the program hears of it before it hears that a child has ended by it, in whatever order it began to watch them.
'use strict';
const { spawn } = require('node:child_process'), { once } = require('node:events');
const busy = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
const child = async (told) => { const c = spawn('cat', { stdio: ['pipe', 'pipe', 'inherit'] }); c.on('exit', (code, signal) => told.push(`child ${signal}`)); c.stdin.write('x'); await once(c.stdout, 'data'); return c; };
(async () => {
  const told = [], first = await child(told);
  process.on('SIGINT', () => told.push('signal'));
  const second = await child(told);
  for (const c of [first, second]) {
    const closed = once(c, 'close');
    process.kill(process.pid, 'SIGINT'); c.kill('SIGINT');
    busy(150); // both are there when the loop looks
    await closed;
    // one that takes the place of the first
    if (c === first) { const third = await child(told), ended = once(third, 'close'); process.kill(process.pid, 'SIGINT'); third.kill('SIGINT'); busy(150); await ended; }
  }
  console.log(told.join(', '));
  process.exit();
})();
