// Details of worker threads that Node's own tests do not look at.
const { Worker, MessageChannel } = require('worker_threads');
const url = require('url');
process.noDeprecation = true;
const forWorker = 'const { parentPort: port, resourceLimits, workerData } = require("worker_threads");';
/** Runs a worker to its end and prints what came of it, as it came or as `order` puts it. */
const run = (name, options, code = '', more, order = (log) => log) => new Promise((resolve) => {
  let worker;
  try { worker = new Worker(forWorker + code, { eval: true, ...options }); } catch (e) { console.log(name, 'throws', e.name, e.code, e.message); resolve(); return; }
  const log = [];
  worker.on('message', (m) => log.push(m));
  worker.on('error', (e) => log.push(`error ${e?.code ?? e?.message}, thread ${worker.threadId === -1 ? 'gone' : 'there'}`));
  worker.on('exit', (exitCode) => { log.push(`exit ${exitCode}`); setImmediate(() => { console.log(name, ...order(log), 'listeners left:', worker.eventNames().length); resolve(worker); }); });
  more?.(worker, log);
});
const attempt = (name, f) => { try { f(); console.log(name, 'accepted'); } catch (e) { console.log(name, e.name, e.code, e.message); } };
(async () => {
  for (const value of [false, 0, '', null, {}, 'x']) {
    await run(`execArgv ${JSON.stringify(value)}`, { execArgv: value });
    await run(`argv ${JSON.stringify(value)}`, { argv: value });
  }
  attempt('parsed url', () => new Worker(url.parse('file:///nonexistent.js')));
  for (const list of [new Set(), 5, {}, 'ab', false]) await run(`transferList ${String(list)}`, { transferList: list });
  const { port1 } = new MessageChannel();
  await run('transferList like an array', { transferList: { 0: port1, length: 1 }, workerData: port1 }, 'port.postMessage(workerData.constructor.name)');

  // sizes of nothing, or less, mean the default
  for (const stackSizeMb of [undefined, 0, -1, 1, '1', NaN]) await run(`stackSizeMb ${stackSizeMb}`, { resourceLimits: { stackSizeMb } }, 'const f = (n) => (n === 0 ? "deep enough" : f(n - 1)); port.postMessage([resourceLimits.stackSizeMb, f(1000)]);');
  for (const codeRangeSizeMb of [-1, 5]) await run(`codeRangeSizeMb ${codeRangeSizeMb}`, { resourceLimits: { codeRangeSizeMb } }, 'port.postMessage(resourceLimits.codeRangeSizeMb)');
  await run('too much memory', { resourceLimits: { maxOldGenerationSizeMb: 12 } }, 'const a = []; for (;;) a.push([1, 2, 3, {}]);');

  await run('terminate with a callback', {}, 'setInterval(() => {}, 1000)', (worker, log) => worker.on('online', async () => { log.push('result', typeof await worker.terminate(() => log.push('called'))); }));
  await run('type is no option', { type: 'module' }, 'port.postMessage([typeof require, typeof module])');
  await run('stdin', { stdin: true }, '', (worker, log) => worker.on('exit', () => log.push(`stdin destroyed: ${worker.stdin.destroyed}`)));
  await run('process of a worker', { argv: ['a', undefined] }, `port.postMessage([typeof process._eval, Object.getOwnPropertyDescriptor(process, '_eval').writable, process.argv.slice(1)]);
    for (const name of ['abort', 'chdir', 'umask', 'cwd', 'setuid']) port.postMessage([name, process[name].name, process[name].length, process[name].disabled]);`);

  // (its last message and its error take two ways, and either may be there first, in Node too; both are there before 'exit')
  const messageFirst = (log) => { const end = log.findIndex((x) => /^exit/.test(x)), before = log.slice(0, end); return [...before.filter(Array.isArray), ...before.filter((x) => !Array.isArray(x)), ...log.slice(end)]; };
  await run('throws', {}, 'process.on("exit", (code) => port.postMessage(["at exit", code, process.exitCode])); throw new Error("first")', undefined, messageFirst);
  await run('handler throws', {}, 'process.on("exit", (code) => port.postMessage(["at exit", code])); process.on("uncaughtException", () => { throw new Error("in the handler"); }); throw new Error("first")');
  await run('exit handler throws', {}, 'process.on("exit", () => { throw new Error("at exit"); }); throw new Error("first")');
})();
