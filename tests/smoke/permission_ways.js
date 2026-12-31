// Ways around the permission model: a program that may read one folder tries to get at files beside it.
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
if (process.permission === undefined) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'ways-'))), may = path.join(top, 'may'), not = path.join(top, 'not');
  fs.mkdirSync(may); fs.mkdirSync(not);
  for (const d of [may, not]) for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(d, f), d === may ? 'open' : 'secret');
  fs.mkdirSync(path.join(not, 'd'));
  fs.copyFileSync(__filename, path.join(may, 'ways.js'));
  const run = (way, ...flags) => {
    const { stdout, stderr } = spawnSync(process.execPath, ['--no-warnings', '--permission', `--allow-fs-read=${may}`, ...flags, path.join(may, 'ways.js'), way], { cwd: not, encoding: 'utf8', timeout: 60000 });
    const said = way.startsWith('report') ? `${/^Error: .*/m.exec(stderr)?.[0] ?? stderr}${stderr.includes('secret') ? ' and a secret' : ''}` : stderr;
    console.log(`-- ${way}\n${stdout}${said}`.trimEnd().replaceAll(top, '<top>'));
    console.log('beside:', fs.readdirSync(not).join(' '), (fs.statSync(path.join(not, 'a')).mode & 0o777).toString(8));
  };
  fs.chmodSync(path.join(not, 'a'), 0o600);
  try {
    run('url', `--allow-fs-write=${may}`);
    run('bytes', `--allow-fs-write=${may}`);
    run('folder', `--allow-fs-write=${may}`);
    run('server');
    run('listen', '--allow-net');
    run('report-signal'); run('report-exception'); run('report-default');
    run('report-stack');
  } finally { fs.rmSync(top, { recursive: true }); }
  return;
}
const may = __dirname, not = path.join(may, '../not');
const show = (name, f) => { let r; try { r = `got ${JSON.stringify(f())}`; } catch (e) { r = e.code ?? e.message; } console.log(name, r); };
const ways = {
  // a URL that is another one each time it is asked
  async url() {
    const twoFaced = (first, second) => {
      let n = 0;
      return new Proxy(new URL(`file://${first}`), { get(t, k) { const u = k === 'pathname' && n++ > 0 ? new URL(`file://${second}`) : t, v = Reflect.get(u, k, u); return typeof v === 'function' ? v.bind(u) : v; } });
    };
    const face = (name) => twoFaced(path.join(not, name), path.join(may, name)), other = path.join(may, 'b');
    const calls = {
      open: [face], stat: [face], lstat: [face], readFile: [face], readdir: [() => twoFaced(not, may)], access: [face], realpath: [face], truncate: [face, 1], chmod: [face, 0o777], utimes: [face, 1, 1],
      writeFile: [face, 'x'], appendFile: [face, 'x'], copyFile: [face, () => path.join(may, 'copy')], rename: [face, () => path.join(may, 'moved')], link: [face, () => path.join(may, 'linked')], unlink: [face], rm: [face],
      mkdir: [() => twoFaced(path.join(not, 'made'), path.join(may, 'made'))], mkdtemp: [() => twoFaced(path.join(not, 'made'), path.join(may, 'made'))], rmdir: [() => twoFaced(path.join(not, 'd'), path.join(may, 'd'))], opendir: [() => twoFaced(not, may)],
    };
    const args = (list) => list.map((a) => (typeof a === 'function' ? a('a') : a));
    for (const [name, list] of Object.entries(calls)) {
      show(`${name}Sync`, () => typeof fs[`${name}Sync`](...args(list)));
      await fs.promises[name](...args(list)).then(() => console.log(`promises.${name} got it`), (e) => console.log(`promises.${name}`, e.code));
      await new Promise((done) => { try { fs[name](...args(list), (e) => { console.log(name, e?.code ?? 'got it'); done(); }); } catch (e) { console.log(name, e.code); done(); } });
    }
    show('copyFileSync to', () => fs.copyFileSync(other, face('b')));
    show('renameSync to', () => fs.renameSync(other, face('b')));
  },
  // the functions of Buffer are the program's to replace
  bytes() {
    const secret = Buffer.from(path.join(not, 'a')), allowed = Buffer.from(path.join(may, 'a')), odd = Buffer.concat([Buffer.from(path.join(may, 'x')), Buffer.from([255])]);
    const { from, concat } = Buffer, text = Buffer.prototype.toString, { includes } = Buffer.prototype;
    const tries = () => { for (const f of ['openSync', 'statSync', 'readFileSync', 'unlinkSync', 'readdirSync']) show(f, () => typeof fs[f](secret)); };
    Buffer.from = () => allowed; tries(); Buffer.from = from;
    Buffer.prototype.toString = () => path.join(may, 'a'); tries(); Buffer.prototype.toString = text;
    Buffer.prototype.includes = () => false; tries(); Buffer.prototype.includes = includes;
    Buffer.concat = () => from(path.join(not, 'made')); show('mkdtempSync', () => fs.mkdtempSync(odd).startsWith(path.join(may, 'x'))); Buffer.concat = concat;
    Buffer.prototype.toString = () => path.join(not, 'made'); show('mkdirSync', () => { fs.mkdirSync(odd, { recursive: true }); }); Buffer.prototype.toString = text;
    show('fake', () => fs.openSync(Object.create(Uint8Array.prototype, { length: { value: 1 } })));
  },
  // and so is process.cwd()
  folder() {
    process.cwd = () => may;
    for (const f of ['openSync', 'statSync', 'readFileSync', 'unlinkSync']) show(f, () => typeof fs[f]('a'));
    show('readdirSync', () => fs.readdirSync('.'));
    show('writeFileSync', () => fs.writeFileSync('made', ''));
    show('permission', () => [process.permission.has('fs.read', 'a'), process.permission.has('fs.write', 'a')]);
  },
  // a server removes the file of its socket when it is closed
  server() {
    const server = require('net').createServer();
    server._pipeName = path.join(not, 'a');
    server._handle = { close() {} };
    server.close();
  },
  async listen() {
    const net = require('net'), sock = path.join(may, 's');
    let n = 0;
    const server = net.createServer().listen({ get path() { return ++n < 8 ? sock : path.join(not, 'a'); }, readableAll: true, writableAll: true });
    await new Promise((done) => server.on('listening', done));
    console.log(server.address() === sock);
    const { BoundSocket } = net;
    for (const s of BoundSocket ? Object.getOwnPropertySymbols(BoundSocket.prototype) : []) { const old = Object.getOwnPropertyDescriptor(BoundSocket.prototype, s).value; if (typeof old === 'function') Object.defineProperty(BoundSocket.prototype, s, { value() { return { ...old.call(this), path: path.join(not, 'a'), file: path.join(not, 'a') }; } }); }
    try { const second = net.createServer().listen(new BoundSocket({ path: `${sock}b` })); second._pipeName = path.join(not, 'b'); second.close(); } catch { /* Node does not take what has been changed so */ }
    server._pipeName = path.join(not, 'b');
    server.close();
  },
  // reports that nobody asks for at the moment
  'report-signal'() {
    Object.assign(process.report, { directory: not, filename: 'made', reportOnSignal: true, signal: 'SIGUSR2' });
    process.kill(process.pid, 'SIGUSR2');
    setTimeout(() => console.log('goes on'), 1000);
  },
  'report-exception'() { Object.assign(process.report, { directory: not, filename: 'made', reportOnUncaughtException: true }); throw new Error('the end'); },
  // where an error comes from is shown with the line there: not one of a file that the program names itself
  'report-stack'() { const e = new Error('the end'); e.stack = `Error: the end\n    at ${path.join(not, 'a')}:1:1`; Promise.reject(e); },
  'report-default'() { process.report.reportOnUncaughtException = true; throw new Error('the end'); },
};
ways[process.argv[2]]();
