// A program that closes the descriptor in which the kernel keeps the list of all others, as if it were its own, goes on: timers, sockets and files work as before.
'use strict';
const assert = require('assert'), fs = require('fs'), net = require('net'), { spawnSync } = require('child_process');
const lists = () => fs.readdirSync('/proc/self/fd').filter((fd) => { try { return fs.readlinkSync(`/proc/self/fd/${fd}`) === 'anon_inode:[eventpoll]'; } catch { return false; } }).map(Number);
const lose = () => { for (const fd of lists()) fs.closeSync(fd); };
const ask = (port, text) => new Promise((resolve, reject) => {
  let all = '';
  net.connect(port, '127.0.0.1').on('error', reject).setEncoding('utf8').on('data', (d) => { all += d; }).on('end', () => resolve(all)).end(text);
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (process.argv[2] === 'early') lose(); // before there is anything to watch
const server = net.createServer({ allowHalfOpen: true }, (s) => s.pipe(s));
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address(), begun = process.cpuUsage();
  assert.strictEqual(await ask(port, 'one'), 'one');
  lose();
  assert.strictEqual(await ask(port, 'two'), 'two');
  // the same number stands for a file now
  const [fd] = lists();
  if (fd !== undefined) { fs.closeSync(fd); fs.openSync(__filename); }
  assert.deepStrictEqual(await Promise.all([ask(port, 'three'), ask(port, 'four'), fs.promises.readFile(__filename, 'utf8').then((t) => t.length > 0)]), ['three', 'four', true]);
  lose();
  await pause(300);
  const { user, system } = process.cpuUsage(begun);
  assert(user + system < 250000, `${user} ${system}`); // it waits, and does not ask again and again
  server.close();
  if (process.argv[2] === 'early') return;
  // (a stream for a descriptor that the parent did not give closes whatever has the number, here the list)
  for (const args of [[__filename, 'early'], ['-e', `const s = fs.createWriteStream('', { fd: ${'fs.readdirSync("/proc/self/fd").find((fd) => { try { return fs.readlinkSync("/proc/self/fd/" + fd) === "anon_inode:[eventpoll]"; } catch { return false; } }) | 0'} }); s.on('error', () => {}).write('x');`]]) {
    const { status, signal, stderr } = spawnSync(process.execPath, args, { timeout: 20000, encoding: 'utf8' });
    assert.deepStrictEqual([status, signal, stderr], [0, null, '']);
  }
  console.log('ok');
});
