// The permission model put its checks before the operations of node:fs while the module was loaded. An application with a startup snapshot has it loaded
// already, so with `"execArgv": ["--permission"]` most operations were allowed. Programs start with the library's image, where it is the same. Prints "ok".
//   bode tests/smoke/late_permission.js
'use strict';
const fs = require('fs');

/** Tries what --permission forbids, in all three forms; ends with a line for each that was not refused. */
function attempt(file) {
  const other = `${file}.other`, dir = file.slice(0, file.lastIndexOf('/')), date = new Date(0);
  const calls = {
    access: [file], stat: [file], lstat: [file], statfs: [file], readdir: [dir], opendir: [dir], realpath: [file], readlink: [file], readFile: [file], open: [file], copyFile: [file, other], cp: [file, other],
    writeFile: [other, ''], appendFile: [file, 'x'], mkdir: [other], mkdtemp: [other], rename: [file, other], link: [file, other], symlink: [file, other], truncate: [file], chmod: [file, 0o600],
    chown: [file, process.getuid(), process.getgid()], lchown: [file, process.getuid(), process.getgid()], utimes: [file, date, date], lutimes: [file, date, date], rmdir: [dir], unlink: [file], rm: [file],
  };
  const lines = [], note = (name, err) => { if (err?.code !== 'ERR_ACCESS_DENIED') lines.push(`${name}: ${err?.code ?? 'allowed'}`); };
  const tried = (name, call) => { try { call(); note(name); } catch (err) { note(name, err); } };
  const waiting = [];
  for (const [name, args] of Object.entries(calls)) {
    tried(`${name}Sync`, () => fs[`${name}Sync`](...args));
    // (some callback functions throw, and others hand the error on)
    waiting.push(new Promise((done) => { try { fs[name](...args, (err) => { note(name, err); done(); }); } catch (err) { note(name, err); done(); } }));
    waiting.push((async () => fs.promises[name](...args))().then(() => note(`promises.${name}`), (err) => note(`promises.${name}`, err)));
  }
  for (const name of ['fsync', 'fdatasync', 'fchmod', 'fchown', 'futimes']) tried(`${name}Sync`, () => fs[`${name}Sync`](1, 0, 0));
  tried('existsSync', () => fs.existsSync(file));
  Promise.all(waiting).then(() => console.log(lines.length === 0 ? 'all refused' : lines.join('\n')));
}

if (process.argv[2] === 'attempt') { attempt(process.argv[3]); return; }
const { spawnSync } = require('child_process'), path = require('path');
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'late-permission-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const target = path.join(dir, 'target');
let failed = false;
function expect(name, program, args) {
  fs.writeFileSync(target, 'text');
  const { stdout, stderr, status } = spawnSync(program, args, { encoding: 'utf8' });
  if (stdout === 'all refused\n' && fs.readFileSync(target, 'utf8') === 'text' && fs.readdirSync(dir).every((n) => !n.startsWith('target.'))) return;
  failed = true;
  console.log(`${name}: ${status}\n${stdout}${stderr}`);
}
expect('a program', process.execPath, ['--permission', __filename, 'attempt', target]);

const app = path.join(dir, 'app'), main = path.join(dir, 'main.js'), config = path.join(dir, 'sea.json');
fs.writeFileSync(main, `const fs = require('fs');\n${attempt}\nrequire('v8').startupSnapshot.setDeserializeMainFunction(() => attempt(${JSON.stringify(target)}));\n`);
fs.writeFileSync(config, JSON.stringify({ main, output: app, useSnapshot: true, disableExperimentalSEAWarning: true, execArgv: ['--permission'] }));
const built = spawnSync(process.execPath, ['--build-sea', config], { encoding: 'utf8' });
if (built.status !== 0) { failed = true; console.log(built.stdout, built.stderr); } else expect('an application with a snapshot', app, []);
if (failed) process.exitCode = 1; else console.log('ok');
