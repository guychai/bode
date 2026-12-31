'use strict';
// The domains that are Node's own: workers that wait for a client, events of programs, what waits at a disconnect, and the description of the protocol.
const http = require('http'), inspector = require('inspector'), { Worker } = require('worker_threads');

const connect = () => { const s = new inspector.Session(); s.connect(); return s; };
const post = (s, method, params) => new Promise((resolve) => s.post(method, params, (err, r) => resolve(err ? err.message : r)));

async function workers() {
  const s = connect();
  await post(s, 'NodeWorker.enable', { waitForDebuggerOnStart: true });
  s.on('NodeWorker.receivedMessageFromWorker', ({ params }) => console.log('worker says', params.message));
  const detached = new Promise((resolve) => s.once('NodeWorker.detachedFromWorker', resolve));
  const w = new Worker('console.log("runs")', { eval: true, name: 'one' });
  // listeners that come after `new Worker()` hear of it too
  const { params } = await new Promise((resolve) => s.once('NodeWorker.attachedToWorker', resolve));
  console.log(params.workerInfo.title.replace(/\d+/, 'N'), params.waitingForDebugger);
  await post(s, 'NodeWorker.sendMessageToWorker', { sessionId: params.sessionId, message: '{"id":2,"method":"Runtime.runIfWaitingForDebugger"}' });
  console.log('exit', await new Promise((resolve) => w.on('exit', resolve)));
  await detached;
  s.disconnect();
}

function events() {
  const s = connect(), request = { url: 'u', method: 'GET', headers: { a: 'b' } };
  const emit = (name, params) => { try { inspector.Network[name]({ requestId: '1', timestamp: 1, wallTime: 1, ...params }); console.log(name); } catch (err) { console.log(name, err instanceof TypeError, err.message); } };
  emit('requestWillBeSent'); // nobody listens
  s.post('Network.enable');
  emit('requestWillBeSent');
  emit('requestWillBeSent', { request: { ...request, headers: { a: 5 } } });
  emit('requestWillBeSent', { request });
  emit('dataSent', { dataLength: 1, data: {} });
  s.disconnect();
}

function disconnected() {
  const s = connect();
  for (const expression of ['Promise.resolve(1)'])
    s.post('Runtime.evaluate', { expression, awaitPromise: true }, (err, r) => console.log(expression, err ? `${err.code} ${err.message}` : r.result.value));
  s.disconnect();
  console.log('disconnected');
}

async function description() {
  inspector.open(0);
  const url = inspector.url().replace(/^ws(.*?)\/[^/]*$/, 'http$1/json/protocol');
  const { version, domains } = await new Promise((resolve) => http.get(url, (m) => { let text = ''; m.on('data', (d) => { text += d; }); m.on('end', () => resolve(JSON.parse(text))); }));
  console.log(version, domains.map((d) => d.domain).sort().join(' '));
  for (const [domain, name] of [['Runtime', 'awaitPromise'], ['Debugger', 'stepOut'], ['Profiler', 'setSamplingInterval']]) {
    const command = domains.find((d) => d.domain === domain).commands.find((c) => c.name === name);
    console.log(domain, name, (command.parameters ?? []).map((p) => `${p.name}${p.optional ? '?' : ''}`));
  }
  for (const domain of ['Runtime', 'Debugger', 'NodeWorker']) console.log(domain, domains.find((d) => d.domain === domain).events.map((e) => e.name).sort().join(' '));
  inspector.close();
}

process.stderr.write = () => true;
if (process.argv[2] === 'events') events();
else {
  const other = (flags) => process.stdout.write(require('child_process').spawnSync(process.execPath, [...flags, __filename, 'events'], { encoding: 'utf8' }).stdout);
  workers().then(() => { other(['--experimental-network-inspection']); console.log('without the option'); other([]); }).then(disconnected).then(description);
}
