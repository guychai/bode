// Messages that are too large for the memory: an error for who sends them, and for who gets them, but not the end of the process.
'use strict';
const { MessageChannel, Worker, receiveMessageOnPort } = require('node:worker_threads'), { spawnSync } = require('node:child_process'), fs = require('node:fs'), v8 = require('node:v8');
v8.setFlagsFromString('--expose-gc');
const gc = require('node:vm').runInNewContext('gc');
const MB = 1 << 20, SIZE = 200 * MB;
/** From now on the process gets so many bytes more. */
function limit(more) {
  spawnSync('true'); // the first child makes room for machine code, which is not to be counted
  gc(); // what is dead has to go now: later it would make room that is not to be there
  const now = Number(/^VmSize:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'latin1'))[1]) * 1024;
  const r = spawnSync('prlimit', ['--pid', `${process.pid}`, `--as=${more === Infinity ? 'unlimited' : now + more}:unlimited`]);
  if (r.status !== 0) throw new Error(`prlimit: ${r.error ?? r.stderr}`);
}
const tell = (name, f) => { try { console.log(name, f()); } catch (e) { console.log(name, `${e}`, e.code, e.constructor.name); } };

async function main() {
  const big = new Uint8Array(SIZE); big[SIZE - 1] = 7;
  const { port1, port2 } = new MessageChannel(), other = new MessageChannel();
  const worker = new Worker(`const { parentPort: p } = require('worker_threads'); let port;
    p.on('message', (m) => { if (m.port) port = m.port; p.postMessage(typeof m === 'string' ? m : m.length ?? Object.keys(m)); });
    p.on('messageerror', (e) => p.postMessage(String(e)));`, { eval: true });
  const answer = () => new Promise((r) => { worker.once('message', r); });
  worker.postMessage('ready'); console.log(await answer());

  limit(150 * MB);
  tell('to a port', () => port1.postMessage(big));
  tell('structuredClone', () => structuredClone(big));
  tell('serialize', () => v8.serialize(big));
  tell('to a thread', () => worker.postMessage(big));
  tell('in an object', () => worker.postMessage({ a: [1, big.buffer] }));
  tell('with a port', () => worker.postMessage({ big, port: other.port2 }, [other.port2]));
  const text = () => worker.postMessage(Array(150).fill('x'.repeat(MB)).map((s, i) => s + i));
  tell('text', text);
  // wherever it ends: at the message, or at one of the texts, which are only put together for it
  for (let more = 90; more < 200; more += 15) { limit(more * MB); tell('text', text); }
  limit(150 * MB);
  tell('new', () => new ArrayBuffer(SIZE));
  // the port is still here, and what is small still goes
  other.port1.postMessage('still'); tell('the port', () => receiveMessageOnPort(other.port2));
  worker.postMessage('small'); console.log(await answer());
  worker.postMessage({ port: other.port2 }, [other.port2]); console.log(await answer());

  // enough for who sends it, but not for who takes it
  limit(Infinity);
  port1.postMessage(big); port1.postMessage('abc'); port1.postMessage(big);
  limit(150 * MB);
  tell('taken', () => receiveMessageOnPort(port2)); tell('taken', () => receiveMessageOnPort(port2));
  limit(150 * MB); // (what the first one had is free again, which makes no room either)
  await new Promise((r) => { port2.once('messageerror', (e) => { console.log('messageerror', String(e)); r(); }); port2.on('message', (m) => { console.log('message', m.length ?? m); r(); }); });
  await worker.terminate();
}
main().then(() => process.exit(), (e) => { console.log(e); process.exit(1); });
