'use strict';
// Single executable applications: a copy of bode with a program in it. The program is in an ELF note, and one byte of
// the executable, the "fuse", tells whether there is one. Both are what postject writes, or `--build-sea` (sea_build.js).
//
// The note holds, all numbers with the low byte first: a magic number (4 bytes), flags (4), what may add options (1),
// the format of the main script (1); then, each after its length (8): the path of the script, the script or snapshot,
// the code cache if there is a flag for it; then, with flags, the number of assets (8), each a name and its bytes, and
// the number of options (8), each a text. This is Node's layout too.
const { Buffer } = require('buffer');
const kMagic = 0x143da20;
const kNoteName = 'NODE_SEA_BLOB';
const flags = { __proto__: null, disableWarning: 1, useSnapshot: 2, useCodeCache: 4, assets: 8, execArgv: 16, useVfs: 32, vfsArchive: 64 };
const extensions = ['none', 'env', 'cli'], formats = ['commonjs', 'module'];
/** The archive of "vfsArchive" is an asset of this name. */
const kArchiveName = 'node:sea:vfs.zip';

let fuse;
const isSea = () => fuse ??= sys.seaFuse();

const PT_NOTE = 4;
/** The place of the program in an ELF file read by `read(position, length)`: [position, length], or undefined. */
function findNote(read) {
  const head = read(0, 64), table = Number(head.readBigUInt64LE(32)), size = head.readUInt16LE(54), count = head.readUInt16LE(56);
  const entries = read(table, size * count);
  for (let i = 0; i < count; i++) {
    const at = i * size;
    if (entries.readUInt32LE(at) !== PT_NOTE) continue;
    let from = Number(entries.readBigUInt64LE(at + 8));
    const end = from + Number(entries.readBigUInt64LE(at + 32));
    while (from + 12 <= end) {
      const note = read(from, 12), nameSize = note.readUInt32LE(0), dataSize = note.readUInt32LE(4);
      const data = from + 12 + Math.ceil(nameSize / 4) * 4;
      if (nameSize >= kNoteName.length && read(from + 12, kNoteName.length).latin1Slice() === kNoteName) return [data, dataSize];
      from = data + Math.ceil(dataSize / 4) * 4;
    }
  }
  return undefined;
}

function broken() {
  sys.rawDebug(`${process.execPath}: the program in this executable is damaged\n`);
  sys.exit(1);
}
/** Reads the running executable. Assets stay there until somebody asks for them. */
class Resource {
  #fd; #at; #end;
  assets = new Map(); // name -> [position, length]
  #loaded = new Map(); // name -> ArrayBuffer
  constructor() {
    this.#fd = sys.open('/proc/self/exe', 0o2000000, 0); // O_CLOEXEC
    const note = findNote((at, length) => this.#read(at, length)) ?? broken();
    this.#at = note[0];
    this.#end = note[0] + note[1];
    const head = this.#take(10);
    if (head.readUInt32LE(0) !== kMagic) broken();
    this.flags = head.readUInt32LE(4);
    this.extension = extensions[head[8]];
    this.format = formats[head[9]] ?? broken();
    this.path = this.#text();
    const main = this.#span();
    this.main = () => this.#read(...main);
    if (this.has('useCodeCache')) this.codeCache = this.#take(this.#number());
    if (this.has('assets')) for (let n = this.#number(); n > 0; n--) { const name = this.#text(); this.assets.set(name, this.#span()); }
    this.execArgv = this.has('execArgv') ? Array.from({ length: this.#number() }, () => this.#text()) : [];
  }
  has(flag) { return (this.flags & flags[flag]) !== 0; }
  /** The bytes of an asset as an ArrayBuffer, the same one each time unless it was given away. */
  asset(name) {
    const place = this.assets.get(name);
    if (place === undefined) return undefined;
    let bytes = this.#loaded.get(name);
    if (bytes === undefined || bytes.detached) this.#loaded.set(name, bytes = this.#read(...place).buffer);
    return bytes;
  }
  #read(at, length) {
    const bytes = Buffer.from(new ArrayBuffer(length));
    for (let done = 0; done < length;) {
      const n = sys.read(this.#fd, bytes, done, length - done, at + done);
      if (n <= 0) broken();
      done += n;
    }
    return bytes;
  }
  #span(length = this.#number()) {
    const at = this.#at;
    if (length > this.#end - at) broken();
    this.#at += length;
    return [at, length];
  }
  #take(length) { return this.#read(...this.#span(length)); }
  #number() { return Number(this.#take(8).readBigUInt64LE(0)); }
  #text() { return this.#take(this.#number()).utf8Slice(); }
}
let found;
const resource = () => found ??= new Resource();

/** What the command line amounts to: the options of the program go first, and the executable stands for the script. */
function adjustArguments(args, argv0) {
  const { execArgv, extension } = resource(), added = [];
  if (extension === 'cli') {
    const own = [];
    for (const arg of args) {
      if (!arg.startsWith('--node-options=')) { own.push(arg); continue; }
      const { list, error } = require('internal/options').splitEnvironment(arg.slice(15));
      if (error) return { args: [argv0, ...args], error };
      added.splice(0, added.length, ...list);
    }
    args = own;
  }
  return { args: [...execArgv, ...added, argv0, ...args] };
}

const isWarningNeeded = () => isSea() && !resource().has('disableWarning');
let warned = false;
/** What the main script can load are built-in modules: the library's name for one. */
function builtinFor(id) {
  const name = typeof id === 'string' ? require('internal/modules/cjs/loader').builtinId(id) : undefined;
  if (name !== undefined) return name;
  if (!warned && isWarningNeeded()) {
    warned = true;
    require('internal/warnings').emitWarningSync('Currently the require() provided to the main script embedded into single-executable applications only supports loading built-in modules.\n' +
      'To load a module from disk after the single executable application is launched, use require("module").createRequire().\n' +
      'Support for bundled module loading or virtual file systems are under discussions in https://github.com/nodejs/single-executable');
  }
  throw new (require('internal/errors').codes.ERR_UNKNOWN_BUILTIN_MODULE)(id);
}
function embedderRequire(id) { return require('internal/modules/cjs/loader').loadBuiltin(builtinFor(id)); }

/** Runs the program in this executable. */
function run() {
  const sea = resource(), { execPath } = process;
  if (isWarningNeeded()) require('internal/util').emitExperimentalWarning('Single executable application');
  if (sea.has('useVfs')) { runMounted(mount()); return; }
  const source = sea.main().utf8Slice(), { Module } = require('internal/modules/cjs/loader'), { pathToFileURL } = require('internal/url'), { href } = pathToFileURL(execPath);
  const esm = require('internal/modules/esm/loader'), code = sea.has('useCodeCache') ? sea.codeCache : undefined;
  esm.restrict(href, builtinFor);
  if (sea.format === 'module') {
    if (sea.has('useCodeCache')) debug(`SEA module code cache ${require('internal/sea_build').checkCache(code, source, sea.format) ? 'accepted' : 'rejected'}`);
    require('internal/modules/run_main').runWithLoader(() => esm.evalModule(source, href));
    return;
  }
  const module = new Module(execPath, null);
  module.filename = execPath;
  module.paths = Module._nodeModulePaths(execPath);
  embedderRequire.main = module;
  const main = sys.compileFunction(source, sea.path, 'exports, require, module, __filename, __dirname', href, undefined, 0, 0, 0, code);
  if (code !== undefined && sys.codeState() === 0) require('internal/warnings').emitWarningSync('Code cache data rejected.');
  require('internal/inspector/hooks').beforeMain?.();
  main(module.exports, embedderRequire, module, execPath, module.path);
}
function debug(text) { if (/\bSEA\b/i.test(process.env.NODE_DEBUG_NATIVE ?? '')) sys.rawDebug(`${text}\n`); }

/** Shows the assets and the main script as a file system. Gives the path of the script. */
function mount() {
  const sea = resource(), path = require('path'), name = path.basename(sea.path || process.execPath);
  const { VirtualFileSystem, kLoadLayer } = require('internal/vfs/file_system');
  const isArchive = sea.has('vfsArchive');
  let provider;
  if (isArchive) {
    const zip = new (require('internal/zip/archive').ZipBuffer)(Buffer.from(sea.asset(kArchiveName)));
    zip.addSync(name, sea.main(), { __proto__: null, method: 'store' });
    provider = new (require('internal/vfs/providers/zip').ZipProvider)(zip);
  } else provider = require('internal/vfs/providers/memory').createReadOnly(new Map([...Array.from(sea.assets.keys(), (key) => [key, () => Buffer.from(sea.asset(key))]), [name, () => sea.main()]]));
  return path.join(new VirtualFileSystem(provider, { __proto__: null, emitExperimentalWarning: false, [kLoadLayer]: isArchive }).mount(), name);
}
function runMounted(script) {
  if (resource().format === 'module') { require('internal/modules/run_main').runWithLoader(() => require('internal/modules/esm/loader').importMain(require('internal/url').pathToFileURL(script))); return; }
  require('internal/modules/cjs/loader').wrapModuleLoad(script, null, true);
}
/** An archive is at the same place in every thread. */
function mountInWorker() { if (isSea() && resource().has('vfsArchive')) mount(); }

require('internal/moment').holds({ forget() { fuse = found = undefined; } });
module.exports = { kMagic, kNoteName, kArchiveName, flags, extensions, formats, isSea, isWarningNeeded, resource, findNote, adjustArguments, run, mountInWorker };
