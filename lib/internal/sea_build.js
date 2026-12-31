'use strict';
// Makes single executable applications: `--experimental-sea-config` writes the program alone, for postject, and
// `--build-sea` a whole executable. The messages, and the order in which things are found wrong, are Node's.
const fs = require('fs');
const { Buffer } = require('buffer');
const { errnoMap } = require('internal/errors');
const { kMagic, kNoteName, kArchiveName, flags, extensions, formats, findNote } = require('internal/sea');

class BuildError extends Error {}
const fail = (text) => { throw new BuildError(text); };
/** The result of `work`, or the build ends with a text made from the reason. */
function attempt(work, message) {
  try { return work(); } catch (err) {
    if (typeof err.errno !== 'number') throw err;
    return fail(message(errnoMap.get(err.errno)?.[1] ?? err.message));
  }
}

const incomplete = 'INCOMPLETE_ARRAY_OR_OBJECT: JSON document ended early in the middle of an object or array. This is a fatal and unrecoverable error.';
/** Parses a configuration file; what is wrong with one is named as Node's parser does. */
function parseObject(text, file) {
  const wrong = (why) => fail(`Cannot parse JSON from ${file}: ${why}`);
  const all = text.trim(), first = all[0];
  if (all === '') wrong('EMPTY: no JSON found');
  if (first === '{' && !all.endsWith('}')) wrong(incomplete);
  if (first !== '{') wrong('INCORRECT_TYPE: The JSON element does not have the requested type.');
  try { return JSON.parse(all); } catch { /* find out why */ }
  let depth = 0;
  for (const { 0: token, index } of all.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]/gs)) {
    if (token === '{' || token === '[') depth++;
    if (token !== '}' && token !== ']') continue;
    if (--depth > 0) continue;
    if (index + 1 < all.length) wrong('TRAILING_CONTENT: Unexpected trailing content in the JSON input.');
    break;
  }
  if (depth > 0) wrong(incomplete);
  if (/"(?:[^"\\\0-\x1f]|\\.)*[\0-\x1f]/.test(all.replace(/"(?:[^"\\\0-\x1f]|\\.)*"/g, ''))) wrong('UNESCAPED_CHARS: Within strings, some characters must be escaped, we found unescaped characters');
  if (!/^\{\s*["}]/.test(all)) wrong('TAPE_ERROR: The JSON document has an improper structure: missing or superfluous commas, braces, missing keys, etc.  This is a fatal and unrecoverable error.');
  return fail(`Cannot read key from ${file}`);
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const texts = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** What the fields may be, and how the message goes on when one is something else. */
const checks = {
  __proto__: null,
  name: [(v) => typeof v === 'string' && v !== '', 'is not a non-empty string'],
  boolean: [(v) => typeof v === 'boolean', 'is not a Boolean'],
  string: [(v) => typeof v === 'string', 'is not a string'],
  texts: [texts, 'is not an array of strings'],
  map: [(v) => isObject(v) && texts(Object.values(v)), 'is not a map of strings'],
};
const fields = {
  __proto__: null, main: 'name', output: 'name', executable: 'name', disableExperimentalSEAWarning: 'boolean', useSnapshot: 'boolean', useCodeCache: 'boolean',
  useVfs: 'boolean', vfsArchive: 'string', assets: 'map', execArgv: 'texts', execArgvExtension: 'string', mainFormat: 'string',
};
const choices = { __proto__: null, execArgvExtension: [extensions, '"none", "env", or "cli"'], mainFormat: [formats, '"commonjs" or "module"'] };

function readConfig(file) {
  const text = attempt(() => fs.readFileSync(file, 'utf8'), (why) => `Cannot read single executable configuration from ${file}: ${why}`);
  const given = parseObject(text, file), config = { __proto__: null, assets: {}, execArgv: [], execArgvExtension: 'env', mainFormat: 'commonjs' };
  for (const key of Object.keys(given)) {
    if (fields[key] === undefined) continue;
    const { 0: accepts, 1: otherwise } = checks[fields[key]], choice = choices[key];
    if (!accepts(given[key])) fail(`"${key}" field of ${file} ${otherwise}`);
    if (choice && !choice[0].includes(given[key])) fail(`"${key}" field of ${file} must be one of ${choice[1]}`);
    config[key] = given[key];
  }
  const { useSnapshot, useCodeCache, useVfs, vfsArchive } = config;
  if (useSnapshot && useCodeCache) sys.rawDebug('"useCodeCache" is redundant when "useSnapshot" is true\n');
  if (useSnapshot && config.mainFormat === 'module') fail('"mainFormat": "module" is not supported when "useSnapshot" is true');
  if (useVfs && useSnapshot) fail('"useVfs" is not supported when "useSnapshot" is true');
  if (useVfs && useCodeCache) fail('"useVfs" is not supported when "useCodeCache" is true');
  if (vfsArchive !== undefined) {
    if (!useVfs) fail('"vfsArchive" requires "useVfs" to be true');
    if (Object.keys(config.assets).length > 0) fail('"vfsArchive" cannot be used together with "assets"');
    if (vfsArchive === '') fail(`"vfsArchive" field of ${file} is not a non-empty string`);
    if (config.execArgv.some((arg) => /^--vfs-load(?:=|$)/.test(arg))) fail('"vfsArchive" cannot be used together with --vfs-load in "execArgv"');
  }
  for (const key of ['main', 'output']) if (config[key] === undefined) fail(`"${key}" field of ${file} is not a non-empty string`);
  return config;
}

// ---- the code cache: the byte code of a CommonJS program (src/code_cache.blood); for a module only that this source was compiled

const kParameters = 'exports, require, module, __filename, __dirname';
function cacheOf(source, format) {
  const cache = Buffer.alloc(8);
  cache.writeUInt32LE(sys.crc32(`bode ${process.versions.bode}, ${format}`), 0);
  cache.writeUInt32LE(sys.crc32(source), 4);
  return cache;
}
const checkCache = (cache, source, format) => cacheOf(source, format).equals(cache);
function makeCache(source, { main, mainFormat }) {
  try {
    if (mainFormat !== 'module') return Buffer.from(sys.packCode(sys.compileFunction(source, main, kParameters, main)) ?? []);
    sys.newSourceModule(main, source);
  } catch (err) {
    sys.rawDebug(`${err.stack}\n`);
    fail('Cannot generate V8 code cache');
  }
  return cacheOf(source, mainFormat);
}

// ---- the program

const number = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const withLength = (bytes) => [number(bytes.length), bytes];
const text = (s) => withLength(Buffer.from(s));

function makeBlob(config) {
  const { useSnapshot } = config, useCodeCache = config.useCodeCache && !useSnapshot; // a snapshot has the code
  let main = attempt(() => fs.readFileSync(config.main), (why) => `Cannot read main script ${config.main}:${why}`);
  if (useSnapshot) main = require('internal/snapshot').buildForExecutable(config.main, main.toString()) ?? fail(`${config.main} does not invoke v8.startupSnapshot.setDeserializeMainFunction(), which is required for snapshot scripts used to build single executable applications.`);
  const cache = useCodeCache ? makeCache(main.toString(), config) : undefined;
  const assets = Object.entries(config.assets).map(([name, file]) => [name, attempt(() => fs.readFileSync(file), (why) => `Cannot read asset ${file}: ${why}`)]);
  if (config.vfsArchive !== undefined) {
    const archive = attempt(() => fs.readFileSync(config.vfsArchive), (why) => `Cannot read vfsArchive ${config.vfsArchive}: ${why}`);
    if (archive.length < 4 || archive.latin1Slice(0, 2) !== 'PK') fail(`vfsArchive ${config.vfsArchive} is not a ZIP archive`);
    assets.push([kArchiveName, archive]);
  }
  const has = {
    __proto__: null, disableWarning: config.disableExperimentalSEAWarning, useSnapshot, useCodeCache, assets: assets.length > 0, execArgv: config.execArgv.length > 0,
    useVfs: config.useVfs, vfsArchive: config.vfsArchive !== undefined,
  };
  const head = Buffer.alloc(10);
  head.writeUInt32LE(kMagic, 0);
  head.writeUInt32LE(Object.keys(flags).reduce((bits, name) => (has[name] ? bits | flags[name] : bits), 0), 4);
  head[8] = extensions.indexOf(config.execArgvExtension);
  head[9] = formats.indexOf(config.mainFormat);
  const parts = [head, ...text(config.main), ...withLength(main)];
  if (cache !== undefined) parts.push(...withLength(cache));
  if (has.assets) parts.push(number(assets.length), ...assets.flatMap(([name, bytes]) => [...text(name), ...withLength(bytes)]));
  if (has.execArgv) parts.push(number(config.execArgv.length), ...config.execArgv.flatMap(text));
  return Buffer.concat(parts);
}

// ---- the executable

const PT_LOAD = 1, PT_NOTE = 4, PT_PHDR = 6, kPage = 4096;
const up = (n, to) => Math.ceil(n / to) * to;
/** An executable with a note added. It goes after everything else, in a segment of its own, and so does the table of
 * segments, as there is no room for more of them where it was. */
function addNote(exe, blob) {
  if (exe.length < 64 || exe.readUInt32BE(0) !== 0x7f454c46) fail('Error: Executable must be a supported format: ELF, PE, or Mach-O');
  if (exe[4] !== 2 || exe[5] !== 1) fail('Error: Only ELF files of 64 bits with the low byte first are supported');
  if (findNote((at, length) => exe.subarray(at, at + length)) !== undefined) fail(`Error: note section ${kNoteName} already exists in the ELF executable`);
  const read = (at) => Number(exe.readBigUInt64LE(at));
  const table = read(32), size = exe.readUInt16LE(54), count = exe.readUInt16LE(56);
  if (size !== 56 || table + size * count > exe.length) fail('Error: Failed to parse ELF binary');
  const segments = Array.from({ length: count }, (_, i) => exe.subarray(table + i * size, table + (i + 1) * size));
  const loads = segments.filter((s) => s.readUInt32LE(0) === PT_LOAD);
  if (loads.length === 0) fail('Error: Failed to parse ELF binary');
  const base = Number(loads[0].readBigUInt64LE(16)) - Number(loads[0].readBigUInt64LE(8));
  const last = loads.reduce((end, s) => Math.max(end, Number(s.readBigUInt64LE(16)) + Number(s.readBigUInt64LE(40)) - base), 0);
  // Older kernels take the table to be in memory where it is in the file, counted from the first segment.
  const at = up(Math.max(exe.length, last), kPage);
  const entry = (type, offset, length, align) => {
    const s = Buffer.alloc(size);
    s.writeUInt32LE(type, 0);
    s.writeUInt32LE(4, 4); // readable
    for (const [i, n] of [offset, base + offset, base + offset, length, length, align].entries()) s.writeBigUInt64LE(BigInt(n), 8 + i * 8);
    return s;
  };
  const tableSize = size * (count + 2), name = Buffer.alloc(up(kNoteName.length + 1, 4));
  name.latin1Write(kNoteName);
  const noteHead = Buffer.alloc(12);
  noteHead.writeUInt32LE(kNoteName.length + 1, 0);
  noteHead.writeUInt32LE(blob.length, 4);
  const note = Buffer.concat([noteHead, name, blob, Buffer.alloc(up(blob.length, 4) - blob.length)]);
  const moved = segments.map((s) => (s.readUInt32LE(0) === PT_PHDR ? entry(PT_PHDR, at, tableSize, 8) : s));
  // the segments that are loaded come in the order of their addresses
  moved.splice(moved.findLastIndex((s) => s.readUInt32LE(0) === PT_LOAD) + 1, 0, entry(PT_LOAD, at, tableSize + note.length, kPage));
  moved.push(entry(PT_NOTE, at + tableSize, note.length, 4));
  const out = Buffer.concat([exe, Buffer.alloc(at - exe.length), ...moved, note]);
  out.writeBigUInt64LE(BigInt(at), 32);
  out.writeUInt16LE(count + 2, 56);
  return out;
}
/** Tells the executable that there is a program in it. */
function markFuse(exe) {
  // not in one piece, as the text may be in the file only once
  const fuse = ['NODE_SEA_FUSE', 'fce680ab2cc467b6e072b8b5df1996b2'].join('_'), at = exe.indexOf(fuse, 0, 'latin1');
  if (at === -1) fail(`Error: sentinel ${fuse} not found`);
  if (exe.indexOf(fuse, at + 1, 'latin1') !== -1) fail(`Error: found more than one occurrence of sentinel ${fuse}`);
  const mark = at + fuse.length;
  if (exe[mark] !== 0x3a) fail(`Error: missing ':' after sentinel ${fuse}`);
  if (exe[mark + 1] === 0x31) fail('Error: Sentinel is already marked');
  if (exe[mark + 1] !== 0x30) fail(`Error: Sentinel has invalid value ${exe[mark + 1]}`);
  exe[mark + 1] = 0x31;
}

// ---- the two options; each gives the exit code

function report(work) {
  try { work(); return 0; } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    if (err.message !== '') sys.rawDebug(`${err.message}\n`);
    return 1;
  }
}
const writeBlob = (file) => report(() => {
  const config = readConfig(file), blob = makeBlob(config);
  attempt(() => fs.writeFileSync(config.output, blob, { mode: 0o600 }), (why) => `Cannot write output to ${config.output}:${why}`);
  sys.rawDebug(`Wrote single executable preparation blob to ${config.output}\n`);
});
const writeExecutable = (file) => report(() => {
  const config = readConfig(file), source = config.executable ?? process.execPath;
  const { mode } = attempt(() => fs.statSync(source), (why) => `Error: Couldn't stat executable ${source}: ${why}`);
  const readExe = () => attempt(() => fs.readFileSync(source), (why) => `Error: Couldn't read executable ${source}: ${why}`);
  // a snapshot is of this heap: the executable is not to be in it
  const early = config.useSnapshot ? undefined : readExe(), blob = makeBlob(config);
  const out = addNote(early ?? readExe(), blob);
  markFuse(out);
  attempt(() => fs.writeFileSync(config.output, out, { mode: 0o600 }), (why) => `Error: Couldn't write output executable: ${config.output}: ${why}`);
  try { fs.chmodSync(config.output, mode); } catch (err) { sys.rawDebug(`Warning: Couldn't set permissions ${mode} on ${config.output}: ${errnoMap.get(err.errno)?.[1] ?? err.message}\n`); }
  fs.writeSync(1, `Generated single executable ${source} + ${file} -> ${config.output}\n`);
});

module.exports = { writeBlob, writeExecutable, checkCache };
