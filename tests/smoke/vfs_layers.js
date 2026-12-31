'use strict';
// File systems made of several providers, those in archives, and archives with damage.
if (!process.execArgv.includes('--experimental-vfs')) {
  const { status } = require('node:child_process').spawnSync(process.execPath, ['--experimental-vfs', '--no-warnings', __filename], { stdio: 'inherit' });
  process.exit(status);
}
const vfs = require('node:vfs');
const zlib = require('node:zlib');
const date = new Date(Date.UTC(2020, 1, 3, 4, 5, 6));
const attempt = (name, fn) => {
  let r;
  try { r = fn(); } catch (err) { r = `${err.name} ${err.code}: ${err.message}`; }
  console.log(name, r);
};

const below = new vfs.MemoryProvider(), low = vfs.create(below);
low.mkdirSync('/d/e', { recursive: true });
low.writeFileSync('/d/e/f', 'low');
below.setReadOnly();
const both = vfs.create(new vfs.ComposableProvider([new vfs.MemoryProvider(), below]));
both.mkdirSync('/new/one/two', { recursive: true });
both.writeFileSync('/new/one/two/file', 'text');
console.log(both.statSync('/new/one/two').isDirectory(), both.readFileSync('/new/one/two/file', 'utf8'));
console.log(both.readdirSync('/new/one', { withFileTypes: true }).map((e) => `${e.parentPath} ${e.name}`));
attempt('link', () => both.linkSync('/none', '/d/link'));
both.mkdirSync('/d2');
attempt('link', () => both.linkSync('/none', '/d/e/link'));
console.log(both.provider.providers[0].readdirSync('/').sort());
for (const [what, p] of [['a number', 1], ['a text', 'x']]) attempt(what, () => vfs.create(p).provider.constructor.name);

const archive = Buffer.concat([...zlib.createZipArchiveSync([
  zlib.ZipEntry.createSync('a', Buffer.from('hello'), { modified: date }),
  zlib.ZipEntry.createSync('d/', Buffer.alloc(0), { modified: date }),
  zlib.ZipEntry.createSync('l', Buffer.from('a'), { modified: date, symlink: true }),
])]);
const zip = vfs.create(new vfs.ZipProvider(new zlib.ZipBuffer(archive)));
attempt('flags of a directory', () => zip.openSync('/d', 'xx'));
const fd = zip.openSync('/a', 'r+');
attempt('no length', () => zip.writeSync(fd, Buffer.from('mn'), 1));
zip.closeSync(fd);
for (const e of zlib.ZipEntry.read(archive)) console.log(e.name, e.isSymlink, e.mode.toString(8));

// the first entry's header and the directory's second one are damaged: the first one is told
const damaged = Buffer.from(archive), second = damaged.indexOf('PK\x01\x02', damaged.indexOf('PK\x01\x02') + 1);
damaged[14] ^= 1;
damaged[second] = 0;
attempt('damaged', () => new zlib.ZipBuffer(damaged));
damaged[14] ^= 1;
attempt('damaged', () => new zlib.ZipBuffer(damaged));

vfs.create(new vfs.MemoryProvider()).mount();
const fs = require('node:fs');
for (const name of ['chownSync', 'lchownSync', 'utimesSync', 'chmodSync']) attempt(name, () => { try { return fs[name](`${vfs.vfsBase()}/77`, 1, 1); } catch (err) { return [err.code, err.syscall]; } });
