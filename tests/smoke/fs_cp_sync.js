'use strict';
// fs.cpSync() of a folder writes into what is there, as the C++ library does it for Node; and the bits of programs that run as their owner stay
const fs = require('fs'), path = require('path');
process.umask(0o022);
const base = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cps-'));
const root = fs.realpathSync(base);
const file = (p, text = p, mode) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); if (mode !== undefined) fs.chmodSync(p, mode); };
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((e) => {
  const p = path.join(dir, e), s = fs.lstatSync(p);
  return `${p}:${(s.mode & 0o7777).toString(8)}${s.isSymbolicLink() ? `->${fs.readlinkSync(p).replaceAll(root, 'ROOT')}` : s.isFile() ? `=${fs.readFileSync(p)}` : ''}`;
});
const told = (e) => `${e.name} ${e.code} ${e.syscall} ${e.errno} ${e.path} ${e.dest} | ${e.message}`.replaceAll(process.cwd(), 'ROOT').replaceAll(root, 'ROOT');
let count = 0;
async function each(name, make, options = {}, from = 's', to = 'd') {
  for (const how of ['sync', 'promise']) {
    const dir = path.join(base, `${count++}`);
    fs.mkdirSync(dir); process.chdir(dir); make();
    let result;
    try { result = how === 'sync' ? fs.cpSync(from, to, { recursive: true, ...options }) : await fs.promises.cp(from, to, { recursive: true, ...options }); } catch (e) { result = told(e); }
    console.log(`${name} ${how}: ${result}`.replaceAll(`/${count - 1}/`, '/'));
    if (fs.existsSync('d') && fs.statSync('d').isDirectory()) console.log('  ', tree('d').join(' ').replaceAll(`ROOT/${count - 1}`, 'ROOT'));
    if (fs.existsSync('other')) console.log('   other', fs.readFileSync('other', 'latin1'));
  }
}
(async () => {
  await each('special bits', () => { file('s/a', 'x', 0o4755); file('s/in/b', 'x', 0o2711); });
  await each('special bits into a folder', () => { file('s/a', 'x', 0o4755); file('d/a', 'old'); });
  await each('a link to a file', () => { file('s/a', 'new'); file('other', 'old'); fs.mkdirSync('d'); fs.symlinkSync('../other', 'd/a'); });
  await each('a second name', () => { file('s/a', 'new'); file('other', 'old'); fs.mkdirSync('d'); fs.linkSync('other', 'd/a'); });
  await each('a link to nothing', () => { file('s/a', 'new'); fs.mkdirSync('d'); fs.symlinkSync('../other', 'd/a'); }, { force: false });
  await each('the same file', () => { file('s/a', 'new'); fs.mkdirSync('d'); fs.symlinkSync('../s/a', 'd/a'); });
  await each('no force', () => { file('s/a', 'new'); file('s/b', 'new'); file('d/a', 'old'); }, { force: false });
  await each('folder on file', () => { file('s/a/b', 'new'); file('d/a', 'old'); });
  await each('file on folder', () => { file('s/a', 'new'); file('d/a/b', 'old'); });
  await each('link on file', () => { fs.mkdirSync('s'); fs.symlinkSync('q', 's/a'); file('d/a', 'old'); });
  await each('links to links', () => { file('s/f', '1'); fs.symlinkSync('f', 's/a'); fs.symlinkSync('a', 's/b'); fs.symlinkSync('gone/x', 's/c'); });
  await each('links as written', () => { fs.mkdirSync('s'); fs.symlinkSync('q', 's/a'); fs.mkdirSync('d'); fs.symlinkSync('r', 'd/a'); }, { verbatimSymlinks: true });
  await each('a link instead of its folder', () => { file('t/in/f', '1'); fs.mkdirSync('s'); fs.symlinkSync('../t/in', 's/l'); fs.mkdirSync('d'); fs.symlinkSync('../t', 'd/l'); });
  await each('a slash behind', () => file('s/a', '1'), {}, 's/', 'd/');
  await each('a file and a slash behind', () => file('s', '1'), {}, 's', 'd/');
  await each('below a file', () => file('s', '1'), {}, 's', 's/x');
  await each('a mode for new files', () => file('s/a', '1'), { mode: fs.constants.COPYFILE_FICLONE });
  await each('links are followed, folder on file', () => { file('t/f', '1'); fs.mkdirSync('s'); fs.symlinkSync('../t', 's/l'); file('d/l', 'old'); }, { dereference: true });
  await each('links are followed, file on folder', () => { file('t', '1'); fs.mkdirSync('s'); fs.symlinkSync('../t', 's/l'); fs.mkdirSync('d/l', { recursive: true }); }, { dereference: true });
  await each('folder below a link to itself', () => { file('s/a/b', '1'); fs.mkdirSync('d'); fs.symlinkSync('../s', 'd/l'); try { fs.cpSync('s', path.resolve('d/l/c')); } catch (e) { console.log(e.code); } });
  await each('times', () => { file('s/a', '1'); fs.chmodSync('s/a', 0o444); fs.utimesSync('s/a', 1e9, 1e9); fs.utimesSync('s', 1e9, 1e9); }, { preserveTimestamps: true });
  console.log(fs.statSync('d').mtimeMs, fs.statSync('d/a').mtimeMs);
  // Root may read and write everything, so these are not in the text of what is printed, which has to be the same in containers.
  if (process.getuid() !== 0) {
    const lines = [], { log } = console;
    console.log = (...what) => lines.push(what.join(' '));
    await each('may not be read', () => file('s/a', 'x', 0));
    await each('may not be written', () => { file('s/a', 'new'); file('d/a', 'old', 0o444); });
    console.log = log;
    require('assert').deepStrictEqual(lines, [
      "may not be read sync: Error EACCES cp 13 d undefined | EACCES, Permission denied 'd'", '   ',
      "may not be read promise: Error EACCES copyfile -13 d/a undefined | EACCES: permission denied, copyfile 'd/a'", '   ',
      "may not be written sync: Error EACCES cp 13 d undefined | EACCES, Permission denied 'd'", '   d/a:444=old',
      'may not be written promise: undefined', '   d/a:644=new',
    ]);
  }
  process.chdir('/');
  fs.rmSync(base, { recursive: true, force: true });
})();
