// SHARE_ENV: parent and worker have the same variables at once, also while one of them is busy.
const { Worker, SHARE_ENV, isMainThread, workerData, parentPort, threadId } = require('worker_threads');
const list = (env = process.env) => Object.keys(env).filter((k) => k.startsWith('W_')).sort().map((k) => `${k}=${env[k]}`).join(' ');

if (isMainThread) {
  for (const k of Object.keys(process.env)) if (k.startsWith('W_')) delete process.env[k];
  process.env.W_BEFORE = 'parent';
  const turn = new Int32Array(new SharedArrayBuffer(4));
  // this thread waits and reads no messages in between
  const until = (n) => { while (Atomics.load(turn, 0) < n) Atomics.wait(turn, 0, Atomics.load(turn, 0), 100); };
  const next = () => { Atomics.add(turn, 0, 1); Atomics.notify(turn, 0); };
  const w = new Worker(__filename, { env: SHARE_ENV, workerData: { turn, kind: 'turns' } });
  process.env.W_AFTER = 'parent, after the start';
  next();
  until(2);
  console.log('parent sees', list(), '|', process.env.W_BEFORE, 'W_AFTER' in process.env, Object.hasOwn(process.env, 'W_NEW'), JSON.stringify(Object.getOwnPropertyDescriptor(process.env, 'W_NEW')));
  delete process.env.W_NEW;
  process.env.W_BEFORE = 'parent again';
  process.env['W_A=B'] = 'no such name';
  next();
  until(4);
  console.log('parent sees', list());
  console.log(require('child_process').execFileSync('/bin/sh', ['-c', 'echo "child sees $W_BY_WORKER"'], { encoding: 'utf8' }).trim());
  w.on('exit', () => {
    console.log('after its end', list());
    const alone = new Worker(__filename, { env: { W_OWN: 'own', 'W_C=D': 'a name with =' }, workerData: { kind: 'alone' } });
    alone.on('message', (m) => console.log(m)).on('exit', () => console.log('not shared', list()));
  });
} else if (workerData.kind === 'turns') {
  const { turn } = workerData, until = (n) => { while (Atomics.load(turn, 0) < n) Atomics.wait(turn, 0, Atomics.load(turn, 0), 100); };
  const next = () => { Atomics.add(turn, 0, 1); Atomics.notify(turn, 0); };
  const said = [];
  until(1);
  said.push(list());
  process.env.W_NEW = 'worker';
  delete process.env.W_AFTER;
  process.env.W_BEFORE = 'worker';
  next();
  until(3);
  said.push(list());
  process.env.W_BY_WORKER = 'from the worker';
  process.env['W_E=F'] = 'no such name';
  next();
  setTimeout(() => said.forEach((s) => console.log('worker saw', s)), 50);
} else if (workerData.kind === 'alone') {
  // one that shares with a worker that shares with nobody
  parentPort.postMessage(`alone: ${list()}`);
  const inner = new Worker(__filename, { env: SHARE_ENV, workerData: { kind: 'inner' } });
  inner.on('message', (m) => {
    parentPort.postMessage(m);
    parentPort.postMessage(`outer sees ${list()}`);
  });
} else {
  const before = list();
  process.env.W_INNER = 'inner';
  process.env['W_G=H'] = 'another';
  delete process.env.W_OWN;
  parentPort.postMessage(`inner: ${before}`); // when all is changed: the one outside looks at once
}
