'use strict';
// Shows mounted file systems to fs and to the module loaders.
//
// Every operation of fs is a function that checks its arguments and returns a thunk doing the
// system call (see lib/fs.js). `redirect` looks at the arguments of one: if they name a mounted
// path or a virtual descriptor, it returns another thunk. A thunk may have an `async` form that
// returns a promise; the callback and promise forms of fs use that.
const path = require('path');
const { codes: { ERR_INVALID_STATE }, uvException } = require('internal/errors');
const { getOption } = require('internal/options');
const { URL, fileURLToPath } = require('internal/url');
const { parseFileMode } = require('internal/validators');
const state = require('internal/vfs/state');
const { getVfsRoot, getLayerIdFromPath } = require('internal/vfs/router');
const { VFS_FD_MASK, getVirtualFd, closeVirtualFd } = require('internal/vfs/fd');
const { VirtualFileSystem, kReservedRoot, encode } = require('internal/vfs/file_system');
const ENOENT = -2, EBADF = -9, EINVAL = -22, EXDEV = -18;
const layers = new Map(); // id -> VirtualFileSystem
const root = getVfsRoot();
let rootVFS;

const text = (p) => (typeof p === 'string' ? p : p instanceof URL ? fileURLToPath(p) : Buffer.from(p.buffer, p.byteOffset, p.byteLength).toString());
/** The mounted file system a path is in; null for real paths. */
function find(p) {
  if (layers.size === 0) return null;
  const full = path.resolve(p);
  if (full !== root && !full.startsWith(`${root}/`)) return null;
  return layers.get(getLayerIdFromPath(full)) ?? rootVFS;
}
const thunk = (sync, async) => Object.assign(sync, { async: async ?? (async () => sync()) });
const fail = (err) => thunk(() => { throw err; });

// Operations on descriptors, by the method of the handle they call.
const onHandle = {
  __proto__: null, fstat: 'stat', ftruncate: 'truncate', fchmod: 'chmod', futimes: 'utimes', readFile: 'readFile', writeFile: 'writeFile', fchown: null, fsync: null, fdatasync: null,
};
function redirectFd(name, fd, args) {
  const vfd = getVirtualFd(fd);
  if (vfd === undefined) return fail(uvException(EBADF, name === 'readFile' ? 'read' : name === 'writeFile' ? 'write' : name));
  const { entry } = vfd;
  if (name === 'close') return thunk(() => { entry.closeSync(); closeVirtualFd(fd); }, async () => { await entry.close(); closeVirtualFd(fd); });
  if (name === 'read' || name === 'write') {
    const result = name === 'read' ? 'bytesRead' : 'bytesWritten';
    return thunk(() => entry[`${name}Sync`](...args), async () => (await entry[name](...args))[result]);
  }
  const method = onHandle[name];
  if (method === undefined) return fail(uvException(EINVAL, name));
  if (method === null) return thunk(() => {});
  return thunk(() => entry[`${method}Sync`](...args), () => entry[method](...args));
}

/** `op` as it is, or with nothing for a missing file where the options ask for that. */
function orNothing(op, options) {
  if (options?.throwIfNoEntry !== false) return op;
  const quiet = (err) => { if (err?.code !== 'ENOENT') throw err; };
  return thunk(() => { try { return op(); } catch (err) { return quiet(err); } }, () => op.async().catch(quiet));
}
const pathArgs = { __proto__: null, symlink: [1], rename: [0, 1], link: [0, 1], copyFile: [0, 1] };
const special = {
  __proto__: null,
  stat: (fs, [p, options]) => orNothing(redirected(fs, 'stat', [p, options]), options),
  // (`now`: only lstatSync looks at `throwIfNoEntry`)
  lstat: (fs, [p, options, now]) => { const op = redirected(fs, 'lstat', [p, options]); return now === undefined ? op : orNothing(op, options); },
  statfs: (fs, [p, options]) => thunk(() => {
    if (!fs.existsSync(p)) throw uvException(ENOENT, 'statfs', p);
    const n = options?.bigint ? BigInt : Number;
    return { type: n(0), bsize: n(4096), frsize: n(4096), blocks: n(0), bfree: n(0), bavail: n(0), files: n(0), ffree: n(0) };
  }),
  opendir: (fs, [p, options]) => thunk(() => fs.opendirSync(p, options)),
  mkdtemp: (fs, [prefix, options], wasBuffer) => redirected(fs, 'mkdtemp', [prefix, wasBuffer ? 'buffer' : options]),
  mkstemp: (fs, [prefix, options], wasBuffer) => thunk(() => { const r = fs.mkstempSync(prefix); return { ...r, path: encode(r.path, wasBuffer ? 'buffer' : options) }; }),
  readdir(fs, [p, options]) {
    const { encoding, withFileTypes } = typeof options === 'string' ? { encoding: options } : options ?? {};
    const convert = (r) => {
      if (encoding && encoding !== 'utf8') { if (withFileTypes) for (const e of r) e.name = encode(e.name, encoding); else return r.map((n) => encode(n, encoding)); }
      return r;
    };
    return thunk(() => convert(fs.readdirSync(p, options)), async () => convert(await fs.promises.readdir(p, options)));
  },
  chmod: (fs, [p, mode]) => redirected(fs, 'chmod', [p, parseFileMode(mode, 'mode')]),
  lchmod: (fs, [p, mode]) => redirected(fs, 'lchmod', [p, parseFileMode(mode, 'mode')]),
  mkdir(fs, [p, options]) {
    const { mode, recursive } = options !== null && typeof options === 'object' ? options : { mode: options };
    return redirected(fs, 'mkdir', [p, { recursive, mode: mode == null ? undefined : parseFileMode(mode, 'mode') }]);
  },
};
function redirected(fs, name, args) {
  // Providers know their own paths only; name the ones the caller used.
  const relabel = (err) => {
    const { path: inner } = err ?? {}, outer = args.find((a) => typeof a === 'string' && typeof inner === 'string' && inner !== '' && a === fs.mountPoint + inner);
    if (outer !== undefined && outer !== inner) {
      for (const k of ['stack', 'message']) if (typeof err[k] === 'string') err[k] = err[k].replace(`'${inner}'`, () => `'${outer}'`);
      err.path = outer;
    }
    throw err;
  };
  return thunk(() => { try { return fs[`${name}Sync`](...args); } catch (err) { return relabel(err); } }, () => fs.promises[name](...args).catch(relabel));
}

/** The thunk for an operation that concerns a mounted file system, or undefined. */
function redirect(name, args) {
  if (typeof args[0] === 'number') return (args[0] & VFS_FD_MASK) !== 0 ? redirectFd(name, args[0], args.slice(1)) : undefined;
  const where = pathArgs[name] ?? [0];
  const paths = where.map((i) => text(args[i])), found = paths.map(find);
  if (found.every((fs) => fs === null)) return undefined;
  if (found.length === 2 && found[0] !== found[1]) return fail(uvException(EXDEV, name === 'copyFile' ? 'copyfile' : name, paths[0], paths[1]));
  const wasBuffer = args[0] instanceof Uint8Array;
  args = [...args];
  where.forEach((at, i) => { args[at] = paths[i]; });
  return special[name] ? special[name](found[0], args, wasBuffer) : redirected(found[0], name, args);
}

const errnoOf = (err) => { if (typeof err?.errno === 'number') return err.errno; throw err; };
const hooks = {
  redirect, find,
  exists: (p) => find(text(p))?.existsSync(text(p)),
  // For the module loaders. `undefined` means a real path; nothing below the root that is not
  // mounted exists for them.
  loaderStat(p) {
    const fs = find(p);
    if (fs === null) return undefined;
    if (fs === rootVFS) return ENOENT;
    try { return fs.statSync(p).isDirectory() ? 1 : 0; } catch (err) { return errnoOf(err); }
  },
  /** The text of a file, or an error number. */
  loaderRead(p) {
    const fs = find(p);
    if (fs === null) return undefined;
    if (fs === rootVFS) return ENOENT;
    try { return fs.readFileSync(p, 'utf8'); } catch (err) { return errnoOf(err); }
  },
  /** The directory above which a lookup that started at a mounted path does not go. */
  boundary: (p) => { const fs = find(p); return fs === null ? undefined : fs.mountPoint; },
};

// The hooks stay once installed: descriptors and streams may outlive the mount.
function register(id, vfs) {
  if (getOption('--permission') && !getOption('--allow-fs-vfs')) throw new ERR_INVALID_STATE('VFS cannot be used when the permission model is enabled. Use --allow-fs-vfs to allow it.');
  rootVFS ??= new VirtualFileSystem(new (require('internal/vfs/providers/root').ReservedRootProvider)(layers), { emitExperimentalWarning: false, [kReservedRoot]: true });
  layers.set(id, vfs);
  state.hooks = hooks;
}
function deregister(id, mountPoint) {
  if (!layers.delete(id)) return;
  // the next file system at this path is another one
  require('internal/modules/cjs/loader').purge(mountPoint);
  require('internal/modules/esm/loader').purge(mountPoint);
  require('internal/resolve').purge(mountPoint);
}
module.exports = { register, deregister };
