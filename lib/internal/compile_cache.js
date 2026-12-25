'use strict';
// The compile cache: module.enableCompileCache() and NODE_COMPILE_CACHE.
//
// bode has no machine or byte code to keep. An entry holds what the loader works out from a file
// before running it: whether a file that does not say so is an ES module, the names a CommonJS
// module exports, and TypeScript without its types. It is only used while the source is unchanged.
// The messages of NODE_DEBUG_NATIVE=COMPILE_CACHE are worded as in Node, since tools look for them.
const path = require('path');
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');

const status = Object.freeze({ __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 });
const constants = Object.freeze({ __proto__: null, compileCacheStatus: status });
const MAGIC = 0x626f6465, HEADER = 20; // magic, sizes of source and entry, checksums of source and entry

let verbose;
function log(message) {
  verbose ??= /\bCOMPILE_CACHE\b/i.test(process.env.NODE_DEBUG_NATIVE ?? '');
  if (verbose) sys.rawDebug(`[compile cache] ${message}\n`);
}
const hex = (n) => n.toString(16).padStart(8, '0');

let cache; // { directory, portable, readOnly, entries } once enabled

function enable(given, portable, readOnly) {
  if (typeof given !== 'string') throw new ERR_INVALID_ARG_TYPE('cacheDir', 'string', given);
  const failed = (message) => { log(message); return { status: status.FAILED, message }; };
  const disabled = process.env.NODE_DISABLE_COMPILE_CACHE ? 'Disabled by NODE_DISABLE_COMPILE_CACHE' : process.env.NODE_V8_COVERAGE ? 'Disabled because V8 coverage is being collected' : undefined;
  if (disabled) { log(disabled); return { status: status.DISABLED, message: disabled }; }
  if (cache !== undefined) return { status: status.ALREADY_ENABLED, directory: cache.directory };
  const fs = require('fs');
  const base = path.resolve(given);
  for (const access of ['write', 'read']) {
    if (process.permission?.has(`fs.${access}`, base) === false) return failed(`Skipping compile cache because ${access} permission for ${base} is not granted`);
  }
  const tag = hex(sys.crc32(`bode ${process.versions.bode}, format 1`));
  let directory = path.join(base, `${process.version}-${process.arch}-${tag}${portable ? '' : `-${process.getuid()}`}`);
  if (readOnly) {
    if (!fs.existsSync(directory)) return failed(`read-only cache directory ${directory}...not found`);
  } else {
    try { fs.mkdirSync(directory, { recursive: true }); } catch (err) { return failed(`Cannot create cache directory: ${err.message}`); }
  }
  directory = fs.realpathSync(directory);
  cache = { directory, portable, readOnly, entries: new Map() };
  const { exit } = sys;
  sys.exit = (code) => { persist(); exit(code); };
  return { status: status.ENABLED, directory };
}
function enableCompileCache(options) {
  let directory = options, portable, readOnly;
  if (typeof options === 'object' && options !== null) ({ directory, portable, readOnly } = options);
  directory = directory === undefined ? process.env.NODE_COMPILE_CACHE || path.join(require('os').tmpdir(), 'node-compile-cache') : directory;
  return enable(directory, portable ?? process.env.NODE_COMPILE_CACHE_PORTABLE === '1', readOnly ?? process.env.NODE_COMPILE_CACHE_READONLY === '1');
}
const getCompileCacheDir = () => cache?.directory;

/** Reads the file of an entry: its data, or undefined with the reason in the log. */
function read(entry) {
  const intro = `reading cache from ${entry.file} for ${entry.type} ${entry.name}...`;
  let bytes;
  try { bytes = require('fs').readFileSync(entry.file); } catch (err) { log(`${intro} ${err.code === 'ENOENT' ? 'not found' : err.message}`); return undefined; }
  const reject = (why) => { log(`${intro}${why}`); return undefined; };
  if (bytes.length < HEADER || bytes.readUInt32LE(0) !== MAGIC) return reject('magic number mismatch');
  if (bytes.readUInt32LE(4) !== entry.size) return reject(`code hash mismatch: expected a source of ${entry.size} characters, actual ${bytes.readUInt32LE(4)}`);
  if (bytes.readUInt32LE(12) !== entry.hash) return reject(`code hash mismatch: expected ${hex(entry.hash)}, actual ${hex(bytes.readUInt32LE(12))}`);
  const text = bytes.utf8Slice(HEADER);
  if (bytes.readUInt32LE(8) !== bytes.length - HEADER || bytes.readUInt32LE(16) !== sys.crc32(text)) return reject('cache hash mismatch');
  log(`${intro}success, size=${bytes.length}`);
  return JSON.parse(text);
}
/** The entry of a source text, or undefined when there is no cache. `type`: CommonJS, ESM or StrippedTypeScript. `data` is what an earlier run left. */
function lookup(type, name, source) {
  if (cache === undefined || typeof source !== 'string') return undefined;
  const id = `${type}\0${name}`;
  const hash = sys.crc32(source);
  let entry = cache.entries.get(id);
  if (entry !== undefined && entry.hash === hash && entry.size === source.length) return entry;
  const file = name.startsWith('file://') ? require('internal/url').fileURLToPath(name) : name;
  const key = `${type}\0${cache.portable && path.isAbsolute(file) ? path.relative(cache.directory, file) : file}`;
  entry = { type, name, hash, size: source.length, file: path.join(cache.directory, hex(sys.crc32(key))), data: undefined, saved: undefined, used: false };
  entry.data = read(entry);
  if (entry.data !== undefined) entry.saved = JSON.stringify(entry.data);
  cache.entries.set(id, entry);
  return entry;
}
/** Says that a source compiled, so its entry is worth keeping, and adds what was found out about it. */
function initialize(entry, data) {
  if (entry === undefined) return;
  if (!entry.used) {
    entry.used = true;
    log(entry.saved === undefined ? `${entry.type} ${entry.name} was not initialized, initializing the in-memory entry` : `V8 code cache for ${entry.type} ${entry.name} was accepted, keeping the in-memory entry`);
  }
  entry.data = { ...entry.data, ...data };
}

/** TypeScript without types, from the cache or made by `strip`. */
function transpiled(name, source, strip) {
  const entry = lookup('StrippedTypeScript', name, source);
  if (entry === undefined) return strip();
  if (entry.data !== undefined) {
    entry.used = true;
    log(`retrieving transpile cache for StrippedTypeScript ${name}...success`);
    return entry.data.transpiled;
  }
  const result = strip();
  entry.data = { transpiled: result };
  entry.used = true;
  log(`saving transpilation cache for StrippedTypeScript ${name}`);
  return result;
}

/** Writes what is new to disk. */
function persist() {
  if (cache === undefined) return;
  if (cache.readOnly) { log('read-only, skipping persistence'); return; }
  const fs = require('fs');
  for (const entry of cache.entries.values()) {
    if (!entry.used) { log(`skip ${entry.type} ${entry.name} because the cache was not initialized`); continue; }
    const text = JSON.stringify(entry.data);
    if (text === entry.saved) { log(`skip persisting ${entry.type} ${entry.name} because cache was the same`); continue; }
    const body = Buffer.from(text), head = Buffer.alloc(HEADER);
    [MAGIC, entry.size, body.length, entry.hash, sys.crc32(text)].forEach((n, i) => head.writeUInt32LE(n, i * 4));
    const temporary = `${entry.file}.${process.pid}`;
    try {
      // other processes only ever see whole files
      fs.writeFileSync(temporary, Buffer.concat([head, body]), { mode: 0o600 });
      fs.renameSync(temporary, entry.file);
      entry.saved = text;
      log(`writing cache for ${entry.type} ${entry.name} to ${entry.file}...success`);
    } catch (err) {
      try { fs.unlinkSync(temporary); } catch { /* never made */ }
      log(`writing cache for ${entry.type} ${entry.name} to ${entry.file}...failed: ${err.message}`);
    }
  }
}
function flushCompileCache() { persist(); log('module.flushCompileCache() finished'); }

module.exports = { constants, enableCompileCache, getCompileCacheDir, flushCompileCache, lookup, initialize, transpiled, [require('internal/options').kSnapshot]: { forget() { verbose = undefined; } } };
