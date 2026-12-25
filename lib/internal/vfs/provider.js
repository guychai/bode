'use strict';
// The interface between a VirtualFileSystem and whatever holds its files. A provider writes
// open, stat, readdir and whatever else it supports; the rest is built on those here.
const { codes: { ERR_METHOD_NOT_IMPLEMENTED }, uvException } = require('internal/errors');
const { COPYFILE_EXCL } = require('internal/constants').fs;
const EACCES = -13, EEXIST = -17, EROFS = -30;
const flagOf = (options, flag) => (options !== null && typeof options === 'object' ? options.flag ?? flag : flag);

class VirtualProvider {
  get readonly() { return false; }
  get supportsSymlinks() { return false; }
  get supportsWatch() { return false; }

  async lstat(path, options) { return this.stat(path, options); }
  lstatSync(path, options) { return this.statSync(path, options); }
  lchownSync(path, uid, gid) { return this.chownSync(path, uid, gid); }
  async readFile(path, options) {
    const handle = await this.open(path, flagOf(options, 'r'));
    try { return await handle.readFile(options); } finally { await handle.close(); }
  }
  readFileSync(path, options) {
    const handle = this.openSync(path, flagOf(options, 'r'));
    try { return handle.readFileSync(options); } finally { handle.closeSync(); }
  }
  async #write(path, data, options, flag) {
    if (this.readonly) throw uvException(EROFS, 'open', path);
    const handle = await this.open(path, flagOf(options, flag), options?.mode);
    try { await handle.writeFile(data, options); } finally { await handle.close(); }
  }
  #writeSync(path, data, options, flag) {
    if (this.readonly) throw uvException(EROFS, 'open', path);
    const handle = this.openSync(path, flagOf(options, flag), options?.mode);
    try { handle.writeFileSync(data, options); } finally { handle.closeSync(); }
  }
  async writeFile(path, data, options) { await this.#write(path, data, options, 'w'); }
  writeFileSync(path, data, options) { this.#writeSync(path, data, options, 'w'); }
  async appendFile(path, data, options) { await this.#write(path, data, options, 'a'); }
  appendFileSync(path, data, options) { this.#writeSync(path, data, options, 'a'); }
  async exists(path) { try { await this.stat(path); return true; } catch { return false; } }
  existsSync(path) { try { this.statSync(path); return true; } catch { return false; } }
  async copyFile(src, dest, mode) {
    if (this.readonly) throw uvException(EROFS, 'copyfile', dest);
    if ((mode & COPYFILE_EXCL) !== 0 && await this.exists(dest)) throw uvException(EEXIST, 'copyfile', dest);
    await this.writeFile(dest, await this.readFile(src));
  }
  copyFileSync(src, dest, mode) {
    if (this.readonly) throw uvException(EROFS, 'copyfile', dest);
    if ((mode & COPYFILE_EXCL) !== 0 && this.existsSync(dest)) throw uvException(EEXIST, 'copyfile', dest);
    this.writeFileSync(dest, this.readFileSync(src));
  }
  async realpath(path, options) { await this.stat(path); return path; }
  realpathSync(path, options) { this.statSync(path); return path; }
  async access(path, mode) { checkAccess(path, await this.stat(path), mode); }
  accessSync(path, mode) { checkAccess(path, this.statSync(path), mode); }
}
/** R_OK, W_OK and X_OK are the owner's permission bits shifted down. */
function checkAccess(path, stats, mode) {
  if (((stats.mode >> 6) & mode & 7) !== (mode & 7)) throw uvException(EACCES, 'access', path);
}

// What a provider that does not write a method answers: read-only file systems refuse every
// change, anything else is simply not there.
const missing = (name, syscall) => function(path, other) {
  if (syscall !== undefined && this.readonly) throw uvException(EROFS, syscall, syscall === 'link' || syscall === 'symlink' ? other : path);
  throw new ERR_METHOD_NOT_IMPLEMENTED(name);
};
const define = (name, fn) => Object.defineProperty(VirtualProvider.prototype, name, { __proto__: null, value: Object.defineProperty(fn, 'name', { value: name }), writable: true, configurable: true, enumerable: false });
for (const name of ['open', 'stat', 'readdir', 'readlink', 'mkdir', 'rmdir', 'unlink', 'rename', 'link', 'symlink']) {
  const changes = ['open', 'stat', 'readdir', 'readlink'].includes(name) ? undefined : name;
  const sync = missing(`${name}Sync`, changes), async = missing(name, changes);
  define(`${name}Sync`, sync);
  define(name, async function(...args) { return Reflect.apply(async, this, args); });
}
for (const name of ['watch', 'watchAsync', 'watchFile', 'unwatchFile']) define(name, missing(name));

module.exports = { VirtualProvider };
