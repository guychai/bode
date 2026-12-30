'use strict';
// What lies in the queue between two threads: the order of messages of all kinds, many before anybody reads, ports that travel while messages wait for
// them, large buffers, and ends that close with something left.
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const next = (port, name = 'message') => new Promise((r) => port.once(name, r));
const kind = (v) => {
  if (v === null || typeof v !== 'object') return String(v);
  if (v instanceof ArrayBuffer) return `buffer ${v.byteLength} ${new Uint8Array(v).at(-1)}`;
  if (v instanceof SharedArrayBuffer) return `shared ${new Int32Array(v)[0]}`;
  if (v instanceof Uint8Array) return `bytes ${v.length} ${v.at(-1)}`;
  if (typeof v.postMessage === 'function') return 'port';
  return `{${Object.entries(v).map(([k, x]) => `${k}: ${kind(x)}`).join(', ')}}`;
};
/** Messages of all kinds, numbered. */
function send(port, n) {
  for (let i = 0; i < n; i++) {
    const { port1, port2 } = new MessageChannel(), buffer = new ArrayBuffer(1000 * i + 1), shared = new SharedArrayBuffer(8);
    new Uint8Array(buffer).fill(i); new Int32Array(shared)[0] = i;
    if (i % 5 === 0) port.postMessage(i);
    else if (i % 5 === 1) port.postMessage({ i, buffer }, [buffer]);
    else if (i % 5 === 2) { port1.postMessage(`waits ${i}`); port.postMessage({ i, port: port2 }, [port2]); }
    else if (i % 5 === 3) port.postMessage({ i, shared, text: 'é'.repeat(i) });
    else port.postMessage({ i, bytes: new Uint8Array(200000).fill(i) });
    if (i % 5 !== 2) port1.close(); else port1.unref();
  }
}
async function take(port, n) {
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = await new Promise((r) => { const look = () => { const got = receiveMessageOnPort(port); if (got) r(got.message); else setTimeout(look, 1); }; look(); });
    all.push(kind(m) + (m.port ? ` with ${receiveMessageOnPort(m.port)?.message}` : ''));
    m.port?.close();
  }
  return all;
}
const parts = {
  /** All of it is there before the reader begins, first with a listener, then asked for. */
  async order(port) {
    if (!port) { send(parentPort, 40); parentPort.postMessage('end'); return; }
    const all = []; let done; port.on('message', (m) => { if (m === 'end') done(); else { all.push(kind(m)); m.port?.close(); } });
    await new Promise((r) => { done = r; }); console.log(all.join('\n'));
  },
  async asked(port) {
    if (!port) { const { port: p } = await next(parentPort); send(p, 25); parentPort.postMessage('sent'); await next(parentPort); return; }
    const { port1, port2 } = new MessageChannel(); port.postMessage({ port: port2 }, [port2]); await next(port);
    console.log((await take(port1, 25)).join('\n'), receiveMessageOnPort(port1)); port.postMessage('go'); port1.close();
  },
  /** A port goes to the thread and comes back, over and over, while the other end goes on sending. */
  async travels(port) {
    if (!port) { parentPort.on('message', ({ port: p }) => { if (!p) { parentPort.close(); return; } const got = receiveMessageOnPort(p)?.message; parentPort.postMessage({ got, port: p }, [p]); }); return; }
    const { port1, port2 } = new MessageChannel(), got = []; let there = port2, n = 0;
    for (let i = 0; i < 30; i++) {
      port1.postMessage(n++); port1.postMessage({ n: n++, bytes: new Uint8Array(3000) });
      port.postMessage({ port: there }, [there]); port1.postMessage(n++);
      const back = await next(port); there = back.port; got.push(kind(back.got), kind(receiveMessageOnPort(there)?.message));
    }
    for (let m; (m = receiveMessageOnPort(there)) !== undefined;) got.push(kind(m.message));
    console.log(got.join(' ')); port.postMessage({}); there.close();
  },
  /** The sender closes right after its last message: all of them still come, and then the end. */
  async closes(port) {
    if (!port) { const { port: p } = await next(parentPort); for (let i = 0; i < 100; i++) p.postMessage({ i, bytes: new Uint8Array(i * 100) }); p.close(); return; }
    const { port1, port2 } = new MessageChannel(); port.postMessage({ port: port2 }, [port2]); let n = 0, sum = 0; port1.on('message', (m) => { n++; sum += m.bytes.length; }); await next(port1, 'close'); console.log('came', n, sum);
  },
  /** Nobody reads, and the thread is stopped. */
  async stopped(port) {
    if (!port) { parentPort.postMessage('here'); for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
    await next(port); send(port, 60); await port.terminate(); console.log('stopped');
  },
};
if (!isMainThread) { parts[workerData](); return; }
(async () => {
  const open = () => fs.readdirSync('/proc/self/fd').filter((f) => { try { return fs.readlinkSync(`/proc/self/fd/${f}`).startsWith('socket:'); } catch { return false; } }).length;
  let before;
  for (let round = 0; round < 2; round++) {
    for (const name of Object.keys(parts)) {
      const w = new Worker(__filename, { workerData: name }), gone = next(w, 'exit');
      if (round === 0) console.log(`- ${name}`);
      const log = console.log; if (round > 0) console.log = () => {};
      await parts[name](w); await gone; console.log = log;
    }
    await new Promise((r) => setTimeout(r, 100));
    if (round === 0) before = open();
  }
  console.log('sockets left', Math.max(0, open() - before));
})();
