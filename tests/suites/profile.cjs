// A profile of each process and thread in parts of some seconds each, since those that are ended from outside write none: NODE_OPTIONS='--require /suites/profile.cjs', into /out/prof.
const { threadId } = require('worker_threads'), fs = require('fs'), { Session } = require('inspector'), s = new Session();
s.connect(); fs.mkdirSync('/out/prof', { recursive: true });
let part = 0;
const begin = () => { s.post('Profiler.enable'); s.post('Profiler.start'); };
const end = () => s.post('Profiler.stop', (e, r) => { if (r) fs.writeFileSync(`/out/prof/${process.pid}-${threadId}-${part++}.cpuprofile`, JSON.stringify(r.profile)); });
begin();
setInterval(() => { end(); begin(); }, 3000).unref();
process.on('exit', end);
