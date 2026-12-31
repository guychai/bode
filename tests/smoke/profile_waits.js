// A profile of a thread that waits many thousand times a second, each time for a moment: what it does in between has its samples, and the waits do not have one each.
const v8 = require('v8'), { Worker } = require('worker_threads');
const worker = new Worker("const { parentPort } = require('worker_threads'); parentPort.on('message', (m) => parentPort.postMessage(m));", { eval: true });
const work = (n) => { let s = 0; for (let i = 0; i < 300; i++) s += [i, n].length; return s; };
const profile = v8.startCpuProfile(), begin = Date.now();
let turns = 0;
worker.on('message', () => {
  turns++;
  work(turns);
  if (Date.now() - begin < 1000) { worker.postMessage(turns); return; }
  const { nodes, samples, timeDeltas } = JSON.parse(profile.stop()), names = new Map(nodes.map((n) => [n.id, n.callFrame.functionName]));
  const busy = samples.filter((id) => names.get(id) !== '(idle)').length;
  console.log('turns', turns > 1000, 'busy', busy > 50 || busy, 'not too many', samples.length < 3000 || samples.length, 'in order', timeDeltas.every((d) => d >= 0));
  worker.terminate();
});
worker.postMessage(0);
