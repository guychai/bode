// What scripts and functions are called in profiles: those of the inspector, of node:v8 and of --prof. A script has the name it was loaded with, whatever a comment
// sourceURL says, which only counts for `eval` and in profiles of time. And how long a profile of many deep stacks takes.
const vm = require('vm'), v8 = require('v8'), fs = require('fs'), os = require('os'), path = require('path'), { Session } = require('inspector'), { spawnSync } = require('child_process');
const body = 'for (let i = 0; i < 20000; i++) l[i] = { a: i };', url = '\n//# sourceURL=named.js';
function testCjs(l) { for (let i = 0; i < 20000; i++) l[i] = { a: i }; }
const functions = [testCjs, eval(`(function testEval(l) { ${body} })`), eval(`(function testEvalUrl(l) { ${body} })${url}`), (0, eval)(`(function testIndirect(l) { ${body} })`), new Function('l', body), new Function('l', body + url),
  vm.runInThisContext(`(function testVm(l) { ${body} })`, { filename: '/x/vm.js' }), vm.runInThisContext(`(function testVmPlain(l) { ${body} })`), vm.runInThisContext(`(function testVmUrl(l) { ${body} })${url}`, { filename: '/x/vm.js' }),
  vm.compileFunction(`return function testCompiled(l) { ${body} }`, [], { filename: 'http://a/b.js' })()];
const lists = functions.map(() => []), all = () => { for (const [i, f] of functions.entries()) f(lists[i] = []); };
const flat = (n) => [n, ...n.children.flatMap(flat)], place = __filename.slice(0, -path.basename(__filename).length);
const show = (what, nodes) => {
  const seen = new Set();
  for (const { callFrame: { functionName, url, lineNumber, columnNumber } } of nodes) if (/^test/.test(functionName) || (functionName === '' && lineNumber === 0 && columnNumber === 19)) seen.add(`  ${functionName} "${url.replace(place, 'HERE/')}" ${lineNumber}:${columnNumber}`);
  console.log(`${what}\n${[...seen].sort().join('\n')}`);
};
/** Until each function had a sample. Where a collection is forced after every so many objects, 98 % of the time is the collector's, as are the samples: a function has about two
 * in 100 ms there, and at times none in 200. */
const often = () => { for (const f of functions) for (const end = performance.now() + (process.env.BODE_GC ? 1000 : 40); performance.now() < end;) f(lists[0] = []); };

if (process.argv[2] === 'log') { often(); return; }
const s = new Session();
s.connect();
const post = (method, params) => { let r; s.post(method, params, (err, v) => { if (err) throw err; r = v; }); return r; };
if (process.argv[2] === 'deep') {
  const kept = [], many = Array.from({ length: 5000 }, (_, i) => new Function('list', 'next', `list.push({ a${i}: [${i}] }, {}, {}, {}); next?.();`));
  post('HeapProfiler.startSampling', { samplingInterval: 128 });
  for (let i = 0; i < many.length; i += 100) many.slice(i, i + 100).reduceRight((next, f) => () => f(kept, next), undefined)();
  const before = process.cpuUsage().user;
  post('HeapProfiler.stopSampling');
  console.log(process.cpuUsage().user - before < 5e6);
  return;
}
post('HeapProfiler.startSampling', { samplingInterval: 256 });
all();
show('allocations', flat(post('HeapProfiler.stopSampling').profile.head));
const heap = v8.startHeapProfile({ sampleInterval: 256 });
all();
show('allocations, node:v8', flat(JSON.parse(heap.stop()).head));
post('Profiler.enable');
post('Profiler.start');
often();
show('time', post('Profiler.stop').profile.nodes);
const cpu = v8.startCpuProfile();
often();
show('time, node:v8', JSON.parse(cpu.stop()).nodes);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-')), log = path.join(dir, 'log');
console.log(spawnSync(process.execPath, ['--prof', '--no-logfile-per-isolate', `--logfile=${log}`, __filename, 'log']).status);
const lines = fs.readFileSync(log, 'utf8');
console.log(['testCjs', 'testVm', 'testVmPlain', 'testVmUrl'].map((name) => new RegExp(`^code-creation,.*,(${name} .*?),`, 'm').exec(lines)?.[1].replace(place, 'HERE/')).join('\n'));
fs.rmSync(dir, { recursive: true });

// 50 stacks, each 100 functions deep: the time does not grow with the square of the depth (0.8 s in Node). In a process without collections by force, which take half a minute there.
const { BODE_GC, ...env } = process.env;
console.log(`${spawnSync(process.execPath, [__filename, 'deep'], { env }).stdout}`.trim());
