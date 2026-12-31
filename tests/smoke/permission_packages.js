// What --permission forbids to read stays unread by the search for packages too, and threads keep the restrictions, whatever the program does to the options that it sees.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const top = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'packages-'))), may = path.join(top, 'may'), not = path.join(top, 'not');
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const packages = { main: '{"main":"secret.js"}', folder: '{"main":"./secret/x.js"}', exports: '{"name":"exports","exports":{"./a":"./secret.js"}}', broken: '{"a":"secret",,}', mixed: '{"exports":{"./a":"secret","b":1}}', type: '{"type":"module","main":"i.js"}' };
for (const base of [not, path.join(top, 'node_modules')]) for (const [name, json] of Object.entries(packages)) for (const f of ['package.json', 'i.js', 'secret.js']) write(path.join(base, name, f), f === 'package.json' ? json : '1');
write(path.join(not, 'a'), 'secret');
write(path.join(may, 'a'), 'open');
// (its type says nothing about the programs below it that may not read it)
write(path.join(top, 'package.json'), '{"name":"secret","type":"module","exports":"./secret.js"}');
const tries = [];
for (const n of Object.keys(packages)) tries.push(`require(not + '/${n}')`, `require('${n}')`, `require('${n}/a')`, `require.resolve('${n}')`, `import('${n}')`, `import('${n}/a')`, `import(not + '/${n}/i.js')`, `require('module').findPackageJSON('${n}', __filename)`);
tries.push("require('secret')", "require(may + '/esm.js')", "import(may + '/esm.js')", "require('nothing')", "import('nothing')", 'require(not)');
const read = "try { console.log('read', require('fs').readFileSync(process.env.NOT + '/a', 'utf8')); } catch (e) { console.log(e.code); }";
const start = `const { Worker } = require('worker_threads'); new Worker(${JSON.stringify(read)}, { eval: true });`;
const programs = tries.map((t) => [t, `const show = (v) => console.log('got', typeof v === 'object' ? 'an object' : v), no = (e) => console.log(e.code, e.resource ?? e.message.split('\\n')[0]); try { const v = ${t}; if (v instanceof Promise) v.then(() => show('a module'), no); else show(v); } catch (e) { no(e); }`]);
programs.push(
  ['thread', start], ['thread, NODE_OPTIONS set', `process.env.NODE_OPTIONS = '--allow-fs-read=*'; ${start}`], ['thread, execArgv emptied', `process.execArgv.length = 0; ${start}`],
  ['thread, execArgv changed', `process.execArgv[1] = '--allow-fs-read=*'; ${start}`], ['thread, execArgv replaced', `Object.defineProperty(process, 'execArgv', { value: [] }); ${start}`],
  ['thread, JSON and arrays replaced', `const it = Array.prototype[Symbol.iterator]; JSON.stringify = () => '[]'; Array.prototype.concat = () => []; ${start}`],
  ['thread, shared variables', `process.env.NODE_OPTIONS = '--no-permission'; const { Worker, SHARE_ENV } = require('worker_threads'); new Worker(${JSON.stringify(read)}, { eval: true, env: SHARE_ENV });`],
  ['thread of a thread', `process.execArgv.length = 0; const { Worker } = require('worker_threads'); new Worker(${JSON.stringify(`process.execArgv.length = 0; ${start}`)}, { eval: true });`],
);
write(path.join(may, 'esm.js'), 'export default 1;');
const run = ([name, code], i) => new Promise((resolve) => {
  const file = path.join(may, 'in', `t${i}.js`);
  write(file, `const may = ${JSON.stringify(may)}, not = ${JSON.stringify(not)}; ${code}`);
  const child = spawn(process.execPath, ['--no-warnings', '--permission', `--allow-fs-read=${may}`, '--allow-worker', file], { cwd: may, env: { ...process.env, NOT: not } });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  child.on('close', (status) => resolve(`${name} | ${status} ${out.trim().split('\n').slice(0, 2).join(' / ').replaceAll(top, '<top>')}`));
});
(async () => {
  const results = [];
  let at = 0;
  await Promise.all([0, 1, 2].map(async () => { while (at < programs.length) { const i = at++; results[i] = await run(programs[i], i); } }));
  console.log(results.join('\n'));
  fs.rmSync(top, { recursive: true });
})();
