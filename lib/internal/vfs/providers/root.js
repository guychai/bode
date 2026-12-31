'use strict';
// The directory the mount points are in: read-only, one entry per mounted file system. It also
// answers for paths below it that belong to none.
const { VirtualProvider } = require('internal/vfs/provider');
const { decodeOpenFlags } = require('internal/vfs/file_handle');
const { createDirectoryStats } = require('internal/vfs/stats');
const { isLayerId } = require('internal/vfs/router');
const { uvException } = require('internal/errors');
const { Dirent } = require('internal/fs_utils');
const { UV_DIRENT_DIR } = require('internal/constants').fs;
const ENOENT = -2, EEXIST = -17, EISDIR = -21, EINVAL = -22, EROFS = -30;

class ReservedRootProvider extends VirtualProvider {
  #layers;
  constructor(layers) { super(); this.#layers = layers; }
  get readonly() { return true; }
  #has(path) { return path === '/' || (isLayerId(path.slice(1)) && this.#layers.has(+path.slice(1))); }
  #find(path, syscall) { if (!this.#has(path)) throw uvException(ENOENT, syscall, path); }
  _refuse(path, syscall) { this.#find(path, syscall); throw uvException(EROFS, syscall, path); }
  openSync(path, flags) {
    const { writable, create } = decodeOpenFlags(flags);
    if (writable || create) throw uvException(EROFS, 'open', path);
    this.#find(path, 'open');
    throw uvException(EISDIR, 'open', path);
  }
  statSync(path, options) { this.#find(path, 'stat'); return createDirectoryStats({ mode: 0o555, bigint: options?.bigint }); }
  readdirSync(path, options) {
    if (path !== '/') throw uvException(ENOENT, 'scandir', path);
    const { withFileTypes = false, recursive } = options ?? {};
    const ids = [...this.#layers.keys()].sort((a, b) => a - b);
    const out = ids.map((id) => (withFileTypes ? new Dirent(`${id}`, UV_DIRENT_DIR, '/') : `${id}`));
    if (recursive) {
      for (const id of ids) {
        for (const e of this.#layers.get(id).provider.readdirSync('/', { withFileTypes, recursive: true })) {
          if (withFileTypes) e.name = `${id}/${e.name}`;
          out.push(withFileTypes ? e : `${id}/${e}`);
        }
      }
    }
    return out;
  }
  readlinkSync(path) { this.#find(path, 'readlink'); throw uvException(EINVAL, 'readlink', path); }
  realpathSync(path) { this.#find(path, 'realpath'); return path; }
  mkdirSync(path, options) {
    if (!this.#has(path)) throw uvException(EROFS, 'mkdir', path);
    if (!options?.recursive) throw uvException(EEXIST, 'mkdir', path);
  }
}
const hidden = (value) => ({ __proto__: null, value, writable: true, configurable: true, enumerable: false });
const proto = ReservedRootProvider.prototype;
for (const [name, syscall = name] of [['rmdir'], ['unlink'], ['chmod'], ['lchmod', 'chmod'], ['chown'], ['utimes', 'utime'], ['lutimes', 'utime']]) {
  Object.defineProperty(proto, `${name}Sync`, hidden(function(path) { this._refuse(path, syscall); }));
}
for (const name of ['open', 'stat', 'readdir', 'readlink', 'realpath', 'mkdir']) Object.defineProperty(proto, name, hidden(async function(...args) { return this[`${name}Sync`](...args); }));
module.exports = { ReservedRootProvider };
