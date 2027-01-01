// Many messages that wait: they stay outside of the heap until their turn comes, and none is lost or comes too early where a port is closed, moved or read by hand meanwhile.
const { Worker, MessageChannel, BroadcastChannel, isMainThread, parentPort, workerData, receiveMessageOnPort } = require('worker_threads');
const N = 20000;
// (everything was sent before this goes on)
const sent = (state) => { while (Atomics.load(state, 0) === 0) Atomics.wait(state, 0, 0); };
const start = (kind, more = {}, transferList = []) => { const state = new Int32Array(new SharedArrayBuffer(8)), w = new Worker(__filename, { workerData: { kind, state, ...more }, transferList }); return { w, state }; };
const inOrder = (l) => l.every((v, i) => v === l[0] + i);
if (isMainThread) (async () => {
  {
    const { w, state } = start('post'), got = [];
    const ended = new Promise((done) => w.on('exit', done)), before = process.memoryUsage().arrayBuffers;
    let outside;
    w.on('message', (m) => { outside ??= process.memoryUsage().arrayBuffers - before < 2e6; got.push(m.i); });
    sent(state);
    await ended;
    console.log('worker:', got.length, inOrder(got), 'outside of the heap', outside);
  }
  {
    // closed behind the last message, and everything in one turn
    const { port1, port2 } = new MessageChannel(), { state } = start('port', { port: port2 }, [port2]), got = [];
    let turns = 0;
    sent(state);
    port1.on('message', (m) => { if (got.length === 0) setImmediate(function again() { turns++; if (got.length < N) setImmediate(again); }); got.push(m.i); });
    await new Promise((done) => port1.on('close', done));
    console.log('port:', got.length, inOrder(got), 'turns', turns);
  }
  {
    // moved away by who hears the hundredth
    const { port1, port2 } = new MessageChannel(), { state } = start('port', { port: port2 }, [port2]), got = [];
    sent(state);
    const counts = await new Promise((done) => {
      port1.on('message', (m) => {
        got.push(m.i);
        if (got.length === 100) { const { w } = start('count', { port: port1 }, [port1]); w.on('message', done); }
      });
    });
    console.log('moved:', got.length, inOrder(got), counts);
  }
  {
    // read by hand, before it is started and while it delivers
    const { port1, port2 } = new MessageChannel(), { state } = start('port', { port: port2, stays: true }, [port2]), got = [];
    sent(state);
    for (let i = 0; i < 64; i++) got.push(receiveMessageOnPort(port1).message.i);
    await new Promise((done) => {
      port1.on('message', (m) => {
        got.push(m.i);
        for (let i = 0; got.length < 5000 && i < 63; i++) got.push(receiveMessageOnPort(port1).message.i);
        if (got.length === N) port1.close(done);
      });
    });
    console.log('by hand:', got.length, inOrder(got));
  }
  {
    // two channels, one of which closes: each hears its own
    const a = new BroadcastChannel('queue a'), b = new BroadcastChannel('queue b'), c = new BroadcastChannel('queue c'), got = { a: [], b: [], c: [] };
    const { w, state } = start('broadcast');
    sent(state);
    const all = new Promise((done) => {
      for (const [k, l] of Object.entries({ a, b, c })) l.onmessage = ({ data }) => {
        got[k].push(data.i);
        if (k === 'b' && data.i === 499) b.close();
        if (got.a.length === N && got.c.length === N) done();
      };
    });
    console.log('read:', receiveMessageOnPort(a).message.i, receiveMessageOnPort(c).message.i, receiveMessageOnPort(a).message.i);
    await all;
    console.log('broadcast:', got.a.length, inOrder(got.a), got.b.length, inOrder(got.b), got.c.length, inOrder(got.c));
    a.close(); c.close(); await w.terminate();
  }
  {
    const c = new BroadcastChannel('queue'), got = [], { w, state } = start('alone');
    const before = process.memoryUsage().arrayBuffers;
    let outside;
    sent(state);
    await new Promise((done) => { c.onmessage = ({ data }) => { outside ??= process.memoryUsage().arrayBuffers - before < 2e6; if (got.push(data.i) === N) done(); }; });
    console.log('one channel:', got.length, inOrder(got), 'outside of the heap', outside);
    c.close(); await w.terminate();
  }
})(); else {
  const { kind, state, port, stays } = workerData, told = () => { Atomics.store(state, 0, 1); Atomics.notify(state, 0); };
  const text = 'x'.repeat(200);
  if (kind === 'count') {
    const got = [];
    port.on('message', (m) => got.push(m.i));
    port.on('close', () => parentPort.postMessage(`then ${got.length} from ${got[0]} ${inOrder(got)}`));
  } else if (kind === 'broadcast') {
    const l = ['a', 'b', 'c'].map((k) => new BroadcastChannel(`queue ${k}`));
    for (let i = 0; i < N + 2; i++) for (const c of l) if (i < N + (c === l[0] ? 2 : c === l[2] ? 1 : 0)) c.postMessage({ i, text });
    told();
  } else if (kind === 'alone') {
    const c = new BroadcastChannel('queue');
    for (let i = 0; i < N; i++) c.postMessage({ i, text });
    told();
  } else {
    const to = port ?? parentPort;
    for (let i = 0; i < N; i++) to.postMessage({ i, text });
    if (stays) setTimeout(() => process.exit(), 3000).unref(); else port?.close();
    told();
  }
}
