// The same native addons in several worker threads at once, with the main thread among them.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const { uses, clean } = require('./addons.js');
delete uses['@parcel/watcher']; // made for one thread: in Node it is refused in the main thread after a worker had it, and what several workers get varies
const name = workerData?.name;
const show = async (name) => { try { return require('util').inspect(await uses[name](require(name))); } catch (err) { return `${err.code}: ${err.message}`; } };
if (!isMainThread) show(name).then((text) => { clean(); parentPort.postMessage(text); });
else {
  const other = (name) => new Promise((resolve) => {
    let text = 'nothing';
    const w = new Worker(__filename, { workerData: { name } });
    w.on('message', (m) => { text = m; });
    w.on('error', (err) => { text = `error ${err.message}`; });
    w.on('exit', (code) => { resolve(`${text} ${code}`); });
  });
  (async () => {
    for (const name of Object.keys(uses)) {
      const [first, ...rest] = await Promise.all([other(name), other(name), other(name)]);
      const own = await show(name), late = await other(name);
      console.log(name, first, rest.every((t) => t === first) ? 'all' : rest, own === first.slice(0, -2) ? 'main' : own, late === first ? 'late' : late);
    }
    clean();
  })();
}
