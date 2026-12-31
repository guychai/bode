'use strict';
// The permission model: what --permission allows, process.permission, and the checks the rest of
// the library makes. With --permission-audit denials are only published.
const { getOption } = require('internal/options');
const { validateString } = require('internal/validators');
const { codes: { ERR_ACCESS_DENIED, ERR_INVALID_ARG_VALUE, ERR_MISSING_OPTION } } = require('internal/errors');

let audit, enabled;
function readOptions() {
  audit = Boolean(getOption('--permission-audit'));
  enabled = Boolean(getOption('--permission')) || audit;
}
readOptions();

/** By scope: [name in errors, option that grants it, diagnostics channel]. */
const scopes = {
  __proto__: null,
  'fs': ['FileSystem', '', 'fs'], 'fs.read': ['FileSystemRead', '--allow-fs-read', 'fs'], 'fs.write': ['FileSystemWrite', '--allow-fs-write', 'fs'],
  'child': ['ChildProcess', '--allow-child-process', 'child'], 'wasi': ['WASI', '--allow-wasi', 'wasi'], 'worker': ['WorkerThreads', '--allow-worker', 'worker'],
  'inspector': ['Inspector', '--allow-inspector', 'inspector'], 'net': ['Net', '--allow-net', 'net'], 'addon': ['Addon', '--allow-addons', 'addon'],
  'ffi': ['FFI', '--allow-ffi', 'ffi'], 'openssl.store': ['OpenSSLStore', '--allow-openssl-store', 'openssl-store'],
};
const granted = new Map(); // scope -> true, false or, for files, the list of paths granted

// Nothing that the program can replace, such as process.cwd() or the methods of Buffer, may have a say in what a path is.
/** An absolute path, from where the process really is. */
function resolve(p) {
  if (p[0] === '/') return require('path').resolve(p);
  const here = sys.cwd();
  if (typeof here !== 'string') throw require('internal/errors').uvException(here, 'uv_cwd');
  return require('path').resolve(here, p);
}
function textOf(ref) {
  if (typeof ref === 'string') return ref;
  const bytes = new Uint8Array(ref);
  return sys.decode(bytes, 0, 0, bytes.length);
}
/** A path as granted: a directory stands for everything in it. */
function pattern(path) {
  path = resolve(path);
  const st = sys.stat(0, path);
  return typeof st !== 'number' && (st[1] & 0o170000) === 0o040000 ? `${path === '/' ? '' : path}/*` : path;
}
function matches(rule, path) {
  const star = rule.indexOf('*');
  if (star === -1) return rule === path;
  const head = rule.slice(0, star);
  return path.startsWith(head) || (head.at(-1) === '/' && path === head.slice(0, -1));
}
function isGranted(scope, resource) {
  if (scope === 'fs') return granted.get('fs.read') === true && granted.get('fs.write') === true;
  const g = granted.get(scope);
  if (typeof g === 'boolean') return g;
  if (resource === '' || resource === undefined) return false;
  const path = resolve(resource);
  return g.some((rule) => matches(rule, path));
}

let publishing = false; // what a subscriber does is not published again
function publish(scope, resource, drop) {
  if (publishing) return;
  const channel = require('diagnostics_channel').channel(`node:permission-model:${scopes[scope][2]}`);
  if (!channel.hasSubscribers) return;
  publishing = true;
  try { channel.publish({ __proto__: null, permission: scopes[scope][0], resource, drop: drop ? true : undefined }); } finally { publishing = false; }
}

/** Whether something is allowed; a denial is published. */
function allows(scope, resource = '') {
  if (!enabled || isGranted(scope, resource)) return true;
  publish(scope, resource, false);
  return false;
}
function denied(scope, resource = '') {
  const [name, flag] = scopes[scope];
  const err = new Error(`Access to this API has been restricted.${flag ? ` Use ${flag} to manage permissions.` : ''}`);
  Error.captureStackTrace(err, denied);
  return Object.assign(err, { code: 'ERR_ACCESS_DENIED', permission: name, resource });
}
/** Throws ERR_ACCESS_DENIED for what allows() has refused, unless denials are only published. */
function deny(scope, resource) { if (!audit) throw denied(scope, resource); }
/** Throws ERR_ACCESS_DENIED for what is not allowed. */
function check(scope, resource = '') {
  if (!enabled) return;
  if (typeof resource !== 'string') resource = textOf(resource);
  if (!allows(scope, resource) && !audit) throw denied(scope, resource);
}

function reference(scope, ref) {
  if (ref == null) return ref;
  const { isURL, fileURLToPath } = require('internal/url');
  if (isURL(ref)) return scope.startsWith('fs') ? fileURLToPath(ref) : ref.href;
  if (require('util/types').isUint8Array(ref)) return ref;
  validateString(ref, 'reference');
  return ref;
}
function has(scope, ref) {
  validateString(scope, 'scope');
  ref = reference(scope, ref);
  if (!(scope in scopes)) return false;
  if (ref == null) return allows(scope);
  if (ref.length === 0) return false;
  return allows(scope, textOf(ref));
}
function drop(scope, ref) {
  validateString(scope, 'scope');
  ref = reference(scope, ref);
  if (ref != null && ref.length === 0) throw new ERR_INVALID_ARG_VALUE('reference', ref, 'must not be empty');
  if (!(scope in scopes)) return;
  const text = ref == null ? '' : textOf(ref);
  for (const s of scope === 'fs' ? ['fs.read', 'fs.write'] : [scope]) {
    if (text === '' || !s.startsWith('fs')) { granted.set(s, false); continue; }
    const g = granted.get(s);
    if (typeof g === 'boolean') continue; // only all of it can be taken back
    const path = resolve(text), all = `${path === '/' ? '' : path}/*`;
    granted.set(s, g.filter((rule) => rule !== path && rule !== all));
  }
  publish(scope, text, true);
}

const availableFlags = () => {
  const flags = ['--allow-fs-read', '--allow-fs-write', '--allow-fs-vfs', '--allow-addons', '--allow-child-process', '--allow-net', '--allow-inspector', '--allow-wasi', '--allow-worker', '--allow-openssl-store'];
  if (getOption('--experimental-ffi') !== false) flags.push('--allow-ffi');
  return flags;
};

/** Reads the options at start-up; `script` is what will run. */
function initialize(script) {
  if (!enabled) {
    for (const flag of availableFlags()) { const v = getOption(flag); if (v === true || v?.length) throw new ERR_MISSING_OPTION('--permission'); }
    return;
  }
  for (const scope of Object.keys(scopes)) if (scope !== 'fs') granted.set(scope, Boolean(getOption(scopes[scope][1])));
  const paths = (list) => (list.includes('*') ? true : list.map(pattern));
  const read = [...(getOption('--allow-fs-read') ?? [])];
  if (script !== undefined) read.push(...getOption('--require'), script); // what was asked to run may be read
  granted.set('fs.read', paths(read));
  granted.set('fs.write', paths(getOption('--allow-fs-write') ?? []));

  const { binding: unguarded } = process;
  process.binding = function binding(name) { if (!enabled) return unguarded(name); throw new ERR_ACCESS_DENIED('process.binding'); };
  Object.freeze(require('path'));
  for (const [flag, code] of [['--allow-addons', 'PERM0001'], ['--allow-child-process', 'PERM0002'], ['--allow-ffi', 'PERM0003'], ['--allow-inspector', 'PERM0004'], ['--allow-wasi', 'PERM0005'], ['--allow-worker', 'PERM0006'], ['--allow-openssl-store', 'PERM0007']]) {
    if (getOption(flag)) process.emitWarning(`The flag ${flag} must be used with extreme caution. It could invalidate the permission model.`, 'SecurityWarning', code);
  }
  for (const [flag, v] of [['--allow-fs-read', read], ['--allow-fs-write', getOption('--allow-fs-write')]]) {
    if (v?.length === 1 && v[0].includes(',')) process.emitWarning(`The ${flag} CLI flag has changed. Passing a comma-separated list of paths is no longer valid. Documentation can be found at https://nodejs.org/api/permissions.html#file-system-permissions`, 'Warning');
  }
  if (getOption('--allow-net')) process.emitWarning('The flag --allow-net is under experimental phase.', 'ExperimentalWarning');
  // (an application that starts from a snapshot has the restrictions of its own command line)
  Object.defineProperty(process, 'permission', { __proto__: null, enumerable: true, configurable: require('internal/snapshot').isBuild(), value: { has, drop } });
}

/** Hands the restrictions on to a Node process started from here, through NODE_OPTIONS. */
function passOn(env, args) {
  const marks = (words) => words.some((w) => /^--permission(?:-audit)?(?:=|$)/.test(w));
  if (args.includes('--permission') || args.includes('--permission-audit') || marks((env.NODE_OPTIONS ?? '').split(/\s+/))) return;
  const flags = [...availableFlags(), '--permission'];
  const add = (word) => { env.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${word}` : word; };
  const { execArgv } = process;
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    for (const flag of flags) {
      if (!arg.startsWith(flag)) continue;
      let value;
      if (Array.isArray(getOption(flag))) {
        if (arg === flag && i + 1 < execArgv.length) value = execArgv[++i].replace(/^\\-/, '-');
        else if (arg[flag.length] === '=') value = arg.slice(flag.length + 1);
      }
      add(value === undefined ? arg : `"${flag}=${value.replace(/["\\]/g, '\\$&')}"`);
      if (value !== undefined) break;
    }
  }
}

require('internal/moment').holds({ renew() { readOptions(); delete process.permission; Object.assign(module.exports, { enabled, audit }); } });
module.exports = { resolve, deny, enabled, audit, isEnabled: () => enabled, isAuditMode: () => audit, has, drop, allows, check, denied, availableFlags, initialize, passOn };
