// A program in WASI does not leave its directory, also when it puts a link where a directory was that it has open.
const { WASI } = require('wasi'), fs = require('fs'), path = require('path'), os = require('os');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'wasi-')), box = path.join(top, 'x/box');
for (const d of ['a/b/c', 'deep/x/y', 'other']) fs.mkdirSync(path.join(box, d), { recursive: true });
fs.writeFileSync(path.join(top, 'secret'), 'outside'); fs.writeFileSync(path.join(box, 'inner'), 'inside');
const wasi = new WASI({ version: 'preview1', preopens: { '/box': box, '/other': path.join(box, 'other') } }), w = wasi.wasiImport;
const instance = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('0061736d010000000503010001070a01066d656d6f72790200', 'hex')));
wasi.initialize(instance);
const m = Buffer.from(instance.exports.memory.buffer), ALL = 0xfffffffn;
const text = (at, s) => { m.write(s, at); return [at, s.length]; };
const names = { 0: 'ok', 2: 'EACCES', 8: 'EBADF', 20: 'EEXIST', 28: 'EINVAL', 31: 'EISDIR', 32: 'ELOOP', 44: 'ENOENT', 54: 'ENOTDIR', 55: 'ENOTEMPTY', 76: 'ENOTCAPABLE' };
const said = (n) => names[n] ?? n;
const FOLLOW = 1, CREATE = 1, DIRECTORY = 2;
/** Opens a file or a directory: its number, or the name of an error. */
const open = (fd, name, how = 0) => {
  const e = w.path_open(fd, FOLLOW, ...text(100, name), how, how & DIRECTORY ? 0xfbffe98n & ALL : 66n, how & DIRECTORY ? ALL : 0n, 0, 0);
  return e === 0 ? m.readUInt32LE(0) : said(e);
};
const read = (fd) => {
  if (typeof fd !== 'number') return fd;
  m.writeUInt32LE(1000, 16); m.writeUInt32LE(50, 20);
  const e = w.fd_read(fd, 16, 1, 0), got = m.toString('latin1', 1000, 1000 + m.readUInt32LE(0));
  w.fd_close(fd);
  return e === 0 ? got : said(e);
};
const list = (fd) => {
  const e = w.fd_readdir(fd, 2000, 2000, 0n, 0), out = [];
  if (e !== 0) return said(e);
  for (let at = 2000, end = at + m.readUInt32LE(0); at < end; at += 24 + m.readUInt32LE(at + 16)) out.push(m.toString('latin1', at + 24, at + 24 + m.readUInt32LE(at + 16)));
  return out.filter((n) => n !== '.' && n !== '..').sort().join();
};
const one = (f, fd, name) => said(w[f](fd, ...text(100, name)));
const two = (f, a, from, b, to) => said(w[f](a, ...text(100, from), b, ...text(300, to)));
const stat = (fd, name, flags = 0) => { const e = w.path_filestat_get(fd, flags, ...text(100, name), 400); return e === 0 ? m.readUInt8(416) : said(e); };
const BOX = 3, OTHER = 4;

const b = open(BOX, 'a/b', DIRECTORY);
console.log('listed:', list(b));
// three levels up: as far as the box where it is made, out of it where it is put then. (Node does not make it.)
fs.symlinkSync('../../..', path.join(box, 'deep/x/y/link'));
console.log('renames:', two('path_rename', BOX, 'a/b', BOX, 'a/moved'), two('path_rename', BOX, 'deep/x/y/link', BOX, 'a/b'));
console.log('open directory, a file outside:', read(open(b, 'secret')));
console.log('open directory, what it has:', list(b));
console.log('open directory, a new directory:', one('path_create_directory', b, 'made'), fs.existsSync(path.join(top, 'made')), fs.existsSync(path.join(box, 'a/moved/made')));
console.log('open directory, a new file:', typeof open(b, 'file', CREATE), fs.existsSync(path.join(top, 'file')), fs.existsSync(path.join(box, 'a/moved/file')));
console.log('open directory, a rename:', two('path_rename', b, 'file', b, 'file2'), 'into another:', two('path_rename', b, 'file2', OTHER, 'file3'), fs.readdirSync(path.join(box, 'other')).join());
console.log('open directory, stat:', stat(b, 'secret'), stat(b, 'made'), stat(b, '.'));
console.log('open directory, removed:', one('path_remove_directory', b, 'made'), one('path_unlink_file', b, 'secret'), fs.existsSync(path.join(top, 'secret')));

// paths of all kinds from the box
fs.symlinkSync('../..', path.join(box, 'up')); fs.symlinkSync('/box/inner', path.join(box, 'absolute')); fs.symlinkSync('/etc', path.join(box, 'etc'));
fs.symlinkSync('../inner', path.join(box, 'other/back')); fs.symlinkSync('deep/x/', path.join(box, 'x'));
for (const p of ['inner', 'deep/../inner', 'other/back', 'deep/x/y/../../../inner', './/inner', 'x/../inner', '../box/inner', 'inner/', 'inner/x', 'none/x', '/inner', '..']) console.log(`${p}:`, read(open(BOX, p)));
for (const p of ['up/secret', 'up/x/box/inner', 'absolute', 'etc/hostname', 'link', 'etc']) console.log(`${p}:`, read(open(BOX, p)));
console.log('back, from its own directory:', read(open(OTHER, 'back')));
console.log('stat:', stat(BOX, 'x', FOLLOW), stat(BOX, 'x'), stat(BOX, 'up'), stat(BOX, 'inner'), stat(BOX, 'none'));
w.fd_close(b);
console.log('closed:', open(b, 'x'));
fs.rmSync(top, { recursive: true });
