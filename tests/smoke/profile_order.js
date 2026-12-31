// The names in profiles come in the order in which V8 writes them, which is another one in each kind: programs print or compare the text.
'use strict';
const v8 = require('v8'), { Worker } = require('worker_threads');
const keep = [];
const h = v8.startHeapProfile({ sampleInterval: 128 }); for (let i = 0; i < 50000; i++) keep.push({ i });
const order = (o) => Object.keys(o).join();
const a = JSON.parse(h.stop()); console.log(order(a), order(a.head), order(a.head.callFrame), order(a.samples[0]), order(a.head.children[0].callFrame));
const c = v8.startCpuProfile(); for (let e = Date.now() + 60; Date.now() < e;); const b = JSON.parse(c.stop());
console.log(order(b), order(b.nodes[0]), order(b.nodes[0].callFrame), order(b.nodes.find((n) => n.positionTicks) ?? {}));
const { Session } = require('inspector'), s = new Session();
s.connect(); s.post('HeapProfiler.enable'); s.post('HeapProfiler.startSampling'); s.post('HeapProfiler.stopSampling', (e, r) => console.log(order(r.profile.head), order(r.profile.head.callFrame)));
s.post('Profiler.enable'); s.post('Profiler.start'); s.post('Profiler.stop', (e, r) => console.log(order(r.profile), order(r.profile.nodes[0]), order(r.profile.nodes[0].callFrame)));
const w = new Worker('setInterval(()=>{},50)', { eval: true });
w.on('online', async () => { const p = await w.startHeapProfile(); const t = JSON.parse(await p.stop()); console.log(order(t.head.callFrame)); const q = await w.startCpuProfile(); const u = JSON.parse(await q.stop()); console.log(order(u), order(u.nodes[0].callFrame)); w.terminate(); });
