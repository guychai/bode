'use strict';
// The compile cache: module.enableCompileCache() and NODE_COMPILE_CACHE.
//
// An entry holds what the loader works out from a file before running it (whether a file that does not say so is an ES
// module, the names a CommonJS module exports, and TypeScript without its types), and the byte code of the functions that
// ran (src/code_cache.blood). It is only used while the source is unchanged, and the byte code only by the same build.
// The messages of NODE_DEBUG_NATIVE=COMPILE_CACHE are worded as in Node, since tools look for them.
const path = require('path');

const status = Object.freeze({ __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 });
const constants = Object.freeze({ __proto__: null, compileCacheStatus: status });
const MAGIC = 0x626f6466, HEADER = 24; // magic, sizes of source and data, checksums of source and data, size of the code, which has a checksum of its own
const MORE = 8; // so many functions, and a quarter of those in the entry, have to be new before its code is written again

let verbose;
function log(message) {
  verbose ??= /\bCOMPILE_CACHE\b/i.test(process.env.NODE_DEBUG_NATIVE ?? '');
  if (verbose) sys.rawDebug(`[compile cache] ${message}\n`);
}
/** `no such file or directory` of `ENOENT: no such file or directory, open '...'`. */
const reason = (err) => /^E\w+: ([^,]+)/.exec(err.message)?.[1] ?? err.message;
const hex = (n) => n.toString(16).padStart(8, '0');

let cache; // { directory, portable, readOnly, entries } once enabled

function enable(given, portable, readOnly) {
  if (typeof given !== 'string') throw Object.assign(new TypeError('cacheDir should be a string'), { code: 'ERR_INVALID_ARG_TYPE' });
  const failed = (message) => { log(message); return { status: status.FAILED, message }; };
  const disabled = process.env.NODE_DISABLE_COMPILE_CACHE ? 'Disabled by NODE_DISABLE_COMPILE_CACHE' : process.env.NODE_V8_COVERAGE ? 'Disabled because V8 coverage is being collected' : undefined;
  if (disabled) { log(disabled); return { status: status.DISABLED, message: disabled }; }
  if (cache !== undefined) return { status: status.ALREADY_ENABLED, directory: cache.directory };
  const fs = require('fs');
  const base = path.resolve(given);
  for (const access of ['write', 'read']) {
    if (process.permission?.has(`fs.${access}`, base) === false) return failed(`Skipping compile cache because ${access} permission for ${base} is not granted`);
  }
  const tag = hex(sys.crc32(`bode ${process.versions.bode}, format 2`));
  const name = `${process.version}-${process.arch}-${tag}${portable ? '' : `-${process.getuid()}`}`;
  let directory = path.join(base, name);
  log(`resolved path ${base} + ${name} -> ${directory}`);
  if (readOnly) {
    if (!fs.existsSync(directory)) return failed(`read-only cache directory ${directory}...not found`);
  } else {
    try { fs.mkdirSync(directory, { recursive: true }); } catch (err) {
      log(`creating cache directory ${directory}...${reason(err)}`);
      return failed(`Cannot create cache directory: ${reason(err)}`);
    }
    log(`creating cache directory ${directory}...success`);
  }
  directory = fs.realpathSync(directory);
  cache = { directory, portable, readOnly, entries: new Map() };
  const { exit } = sys;
  sys.exit = (code) => { persist(); exit(code); };
  return { status: status.ENABLED, directory: base }; // (getCompileCacheDir() says where the files are)
}
function enableCompileCache(options) {
  let directory = options, portable, readOnly;
  if (typeof options === 'object' && options !== null) ({ directory, portable, readOnly } = options);
  directory = directory === undefined ? process.env.NODE_COMPILE_CACHE || path.join(require('os').tmpdir(), 'node-compile-cache') : directory;
  return enable(directory, portable ?? process.env.NODE_COMPILE_CACHE_PORTABLE === '1', readOnly ?? process.env.NODE_COMPILE_CACHE_READONLY === '1');
}
const getCompileCacheDir = () => cache?.directory;

/** Gives the memory of a file that was read back at once, as there may be megabytes of it before the next collection. */
const release = (bytes) => { if (!bytes.buffer.detached) bytes.buffer.transfer(0); };

/** Reads the file of an entry: its data, or undefined with the reason in the log. */
function read(entry) {
  const intro = `reading cache from ${entry.file} for ${entry.type} ${entry.name}...`;
  let bytes, found = '';
  const reject = (why) => { log(`${intro}${found}...${why}`); return undefined; };
  try {
    const fs = require('fs'), fd = fs.openSync(entry.file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); // (a pipe with nobody at its other end is not waited for)
    try {
      // whoever writes an entry can make the program do anything: that has to be this user, or root
      const { uid, mode, size } = fs.fstatSync(fd);
      if ((uid !== process.geteuid() && uid !== 0) || (mode & 0o022) !== 0) return reject('others can write it');
      bytes = Buffer.from(new ArrayBuffer(size)); // of its own, for `release`
      for (let at = 0, n; at < size && (n = fs.readSync(fd, bytes, at, size - at, null)) > 0;) at += n;
    } finally { fs.closeSync(fd); }
  } catch (err) { log(`${intro} ${reason(err)}`); return undefined; }
  if (bytes.length < HEADER) return reject(`cache size mismatch: expected ${HEADER} or more, actual ${bytes.length}`);
  found = `[${[0, 4, 20, 12, 16].map((at) => bytes.readUInt32LE(at)).join(' ')}]`;
  if (bytes.readUInt32LE(0) !== MAGIC) return reject(`magic number mismatch: expected ${MAGIC}, actual ${bytes.readUInt32LE(0)}`);
  if (bytes.readUInt32LE(4) !== entry.size) return reject(`code hash mismatch: expected a source of ${entry.size} characters, actual ${bytes.readUInt32LE(4)}`);
  if (bytes.readUInt32LE(12) !== entry.hash) return reject(`code hash mismatch: expected ${hex(entry.hash)}, actual ${hex(bytes.readUInt32LE(12))}`);
  const end = HEADER + bytes.readUInt32LE(8), text = bytes.utf8Slice(HEADER, end);
  if (end + bytes.readUInt32LE(20) !== bytes.length) return reject(`cache size mismatch: expected ${end + bytes.readUInt32LE(20)}, actual ${bytes.length}`);
  if (bytes.readUInt32LE(16) !== sys.crc32(text)) return reject('cache hash mismatch');
  log(`${intro}${found}... success, size=${bytes.length}`);
  if (bytes.length > end) entry.code = bytes.subarray(end); else release(bytes);
  return JSON.parse(text);
}
/** The entry of a source text, or undefined when there is no cache. `type`: CommonJS, ESM or StrippedTypeScript. `data` is what an earlier run left. */
function lookup(type, name, source) {
  if (cache === undefined || typeof source !== 'string') return undefined;
  const id = `${type}\0${name}`;
  const hash = sys.textSum(source);
  let entry = cache.entries.get(id);
  if (entry !== undefined && entry.hash === hash && entry.size === source.length) return entry;
  const file = name.startsWith('file://') ? require('internal/url').fileURLToPath(name) : name;
  const key = `${type}\0${cache.portable && path.isAbsolute(file) ? path.relative(cache.directory, file) : file}`;
  entry = { type, name, hash, size: source.length, file: path.join(cache.directory, hex(sys.crc32(key))), data: undefined, saved: undefined, used: false, code: undefined, functions: 0, of: undefined };
  entry.data = read(entry);
  if (entry.data !== undefined) entry.saved = JSON.stringify(entry.data);
  cache.entries.set(id, entry);
  return entry;
}
/**
 * Says that a source compiled, so its entry is worth keeping, and adds what was found out about it. `of`: what was made of it with the entry's code, a
 * function or the number of a module.
 */
function initialize(entry, data, of) {
  if (entry === undefined) return;
  if (of !== undefined) {
    const functions = entry.code === undefined ? 0 : sys.codeState(), rejected = entry.code !== undefined && functions === 0;
    if (!entry.used || rejected) log(`V8 code cache for ${entry.type} ${entry.name} was ${entry.code === undefined ? 'not initialized, initializing' : rejected ? 'rejected, refreshing' : 'accepted, keeping'} the in-memory entry`);
    entry.used = true;
    entry.of = of;
    entry.functions = functions;
    if (entry.code !== undefined) release(entry.code);
    entry.code = undefined;
  } else if (!entry.used) {
    entry.used = true;
    log(`V8 code cache for ${entry.type} ${entry.name} was ${entry.saved === undefined ? 'not initialized, initializing' : 'accepted, keeping'} the in-memory entry`);
  }
  entry.data = { ...entry.data, ...data };
}
/** Whether an entry lacks code that a later run would like to find there. */
const lacksCode = ({ of, functions }) => of !== undefined && (functions === 0 || sys.codeState(of) > MORE + functions / 4);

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
    const packed = entry.of === undefined ? entry.code : lacksCode(entry) || text !== entry.saved ? sys.packCode(entry.of) : undefined;
    if (text === entry.saved && (packed === undefined || packed === entry.code)) { log(`skip persisting ${entry.type} ${entry.name} because cache was the same`); continue; }
    const code = packed === undefined ? Buffer.alloc(0) : Buffer.from(packed);
    const body = Buffer.from(text), head = Buffer.alloc(HEADER);
    [MAGIC, entry.size, body.length, entry.hash, sys.crc32(text), code.length].forEach((n, i) => head.writeUInt32LE(n, i * 4));
    const random = Buffer.alloc(4);
    sys.cryptoRandom(random, 0, 4);
    const temporary = `${entry.file}.${hex(random.readUInt32LE())}`;
    let doing, made = false;
    try {
      // Other processes only ever see whole files. (`wx`: whoever may write the folder could have put a link there)
      doing = `Creating temporary file for cache of ${entry.name} (${entry.type})... -> ${temporary}`;
      const fd = fs.openSync(temporary, 'wx', 0o600);
      made = true;
      log(doing);
      doing = `writing cache for ${entry.type} ${entry.name} to temporary file ${temporary} [${[0, 4, 20, 12, 16].map((at) => head.readUInt32LE(at)).join(' ')}]...`;
      try { fs.writeFileSync(fd, Buffer.concat([head, body, code])); } finally { fs.closeSync(fd); }
      log(`${doing}success`);
      doing = `Renaming ${temporary} to ${entry.file}...`;
      fs.renameSync(temporary, entry.file);
      log(`${doing}success`);
      entry.saved = text;
      if (entry.of !== undefined) entry.functions = Infinity; // written once, by flushCompileCache() or at the end
    } catch (err) {
      if (made) try { fs.unlinkSync(temporary); } catch { /* renamed */ }
      log(`${doing}${reason(err)}`);
    }
  }
  log('Clear deserialized cache.');
}
function flushCompileCache() { persist(); log('module.flushCompileCache() finished'); }

require('internal/moment').holds({ forget() { verbose = undefined; } });
/** After source was compiled: files that it asks for may be parsed on another thread (src/ahead.blood), where there is a processor for that and the program may read all files. */
function parseAhead() {
  if (sys.parseAhead()) sys.parseAhead(!require('internal/process/permission').enabled && require('internal/memory_limits').processors() > 1 && (process.env.BODE_AHEAD ? Number(process.env.BODE_AHEAD) * 1024 : 0x200000));
}
module.exports = { parseAhead, constants, enableCompileCache, getCompileCacheDir, flushCompileCache, lookup, initialize, transpiled };
