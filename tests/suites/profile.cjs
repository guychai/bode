// A profile of each worker thread in parts of some seconds each, since threads that are ended from outside write none: NODE_OPTIONS='--require /suites/profile.cjs', into /out/prof.
const { isMainThread, threadId } = require('worker_threads');
if (!isMainThread) {
  const fs = require('fs'), { Session } = require('inspector'), s = new Session();
  s.connect(); fs.mkdirSync('/out/prof', { recursive: true });
  let part = 0;
  const begin = () => { s.post('Profiler.enable'); s.post('Profiler.start'); };
  const end = () => s.post('Profiler.stop', (e, r) => { if (r) fs.writeFileSync(`/out/prof/thread-${process.pid}-${threadId}-${part++}.cpuprofile`, JSON.stringify(r.profile)); });
  begin();
  setInterval(() => { end(); begin(); }, 4000).unref();
  process.on('exit', end);
}
