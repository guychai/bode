'use strict';
// Startup snapshots: --build-snapshot runs a script and writes the heap it leaves behind to a file, and
// --snapshot-blob goes on with that heap in another process. The heap itself is written and read by
// src/node_snapshot.blood; here is what happens before and after.
const { codes: { ERR_DUPLICATE_STARTUP_SNAPSHOT_MAIN_FUNCTION, ERR_NOT_BUILDING_SNAPSHOT, ERR_NOT_SUPPORTED_IN_SNAPSHOT } } = require('internal/errors');
const { getOption, engineFlags, kSnapshot, snapshotHooks } = require('internal/options');
const { validateFunction } = require('internal/validators');

const kFailure = 14; // the exit code for a snapshot that cannot be used
let building = false;
let restored = false; // this process began with a snapshot
let main; // [function, data] of setDeserializeMainFunction()
let limit; // Error.stackTraceLimit as the script changed it
const beforeWriting = [], afterReading = [];

const isBuildingSnapshot = () => building;
function check(callback) {
  if (!building) throw new ERR_NOT_BUILDING_SNAPSHOT();
  validateFunction(callback, 'callback');
}
/** What require('v8').startupSnapshot offers. */
const namespace = {
  __proto__: null,
  addDeserializeCallback(callback, data) { check(callback); afterReading.push([callback, data]); },
  addSerializeCallback(callback, data) { check(callback); beforeWriting.push([callback, data]); },
  setDeserializeMainFunction(callback, data) {
    check(callback);
    if (main !== undefined) throw new ERR_DUPLICATE_STARTUP_SNAPSHOT_MAIN_FUNCTION();
    main = [callback, data];
  },
  isBuildingSnapshot,
};
function refuse(what) { if (building) throw new ERR_NOT_SUPPORTED_IN_SNAPSHOT(what); }
const runAll = (list) => { for (const [callback, data] of list) callback(data); list.length = 0; };

function fail(text, code = 1) { sys.rawDebug(`${text}\n`); sys.exit(code); }

// ---- building

/** Built-in modules known to work in a snapshot; for others there is a warning. */
const verified = new Set(['assert', 'assert/strict', 'buffer', 'console', 'constants', 'crypto', 'diagnostics_channel', 'dns', 'events', 'fs', 'fs/promises', 'net', 'os', 'path', 'path/posix',
  'path/win32', 'process', 'punycode', 'querystring', 'stream', 'stream/promises', 'string_decoder', 'sys', 'timers', 'timers/promises', 'url', 'util', 'util/types', 'v8', 'zlib']);
/** require() of the script: it finds built-in modules only. */
function requireForSnapshot(id) {
  const { Module } = require('internal/modules/cjs/loader');
  const name = typeof id === 'string' ? Module._builtinId(id) : undefined;
  if (name === undefined) throw Object.assign(new Error(`Cannot find module '${id}'. `), { code: 'MODULE_NOT_FOUND' });
  if (building && !verified.has(name) && !name.startsWith('internal/')) {
    verified.add(name);
    require('internal/warnings').emitWarningSync(`It's not yet fully verified whether built-in module "${id}" works in user snapshot builder scripts.\n` +
      'It may still work in some cases, but in other cases certain run-time states may be out-of-sync after snapshot deserialization.\n' +
      'To request support for the module, use the Node.js issue tracker: https://github.com/nodejs/node/issues');
  }
  return Module._builtin(id);
}

const standard = () => ({ value: Number(getOption('--stack-trace-limit')), configurable: true, writable: true, enumerable: true });
/** Keeps a changed Error.stackTraceLimit; otherwise the option of the process to come counts. */
function noteLimit() {
  const found = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'), usual = standard();
  if (found === undefined || Object.keys(usual).every((k) => usual[k] === found[k])) return;
  sys.rawDebug('Error.stackTraceLimit has been modified by the snapshot builder script.\n');
  if (!found.configurable) { sys.rawDebug('It is not configurable and will stay as it is after snapshot deserialization.\n'); return; }
  limit = Object.setPrototypeOf(found, null);
  sys.rawDebug('It will be preserved after snapshot deserialization and override --stack-trace-limit passed into the deserialized application.\n' +
    'To allow --stack-trace-limit override in the deserialized application, delete Error.stackTraceLimit.\n');
}

/** What the script runs as: a function of (require, __filename, __dirname). */
function runScript(file, source) {
  const path = require('path'), filename = path.resolve(file);
  building = true;
  refresh('build');
  Object.defineProperty(Error, 'stackTraceLimit', standard());
  sys.compileFunction(source, filename, 'require,__filename,__dirname', require('internal/url').pathToFileURL(filename).href)(requireForSnapshot, filename, path.dirname(filename));
}
/** After the script and all it began have ended: the bytes of the snapshot. */
function take(compile) {
  const { runThenTicks } = require('internal/process/task_queues');
  runThenTicks(runAll, beforeWriting);
  noteLimit();
  building = false;
  const flags = engineFlags();
  refresh('end');
  refresh('forget');
  const bytes = Buffer.from(sys.writeSnapshot(resume, flags, compile));
  refresh('renew'); // for the rest of this process
  return bytes;
}

/** The script to build from and whether to compile the whole library: --build-snapshot script, or --build-snapshot-config file. */
function readSettings() {
  const file = getOption('--build-snapshot-config');
  if (file === undefined) {
    if (process.argv.length < 2) fail(`${process.execPath}: --build-snapshot must be used with an entry point script.\nUsage: node --build-snapshot /path/to/entry.js`, 9);
    if (process.argv[1] === 'node:embedded_snapshot_main') fail('Node.js was built without embedded snapshot', 9);
    return { builder: process.argv[1], compile: true };
  }
  const text = readFile(file, 'Cannot read snapshot configuration from');
  let config;
  try { config = JSON.parse(text); } catch (err) { fail(`Cannot parse JSON from ${file}: ${err.message}`); }
  if (typeof config?.builder !== 'string' || config.builder === '') fail(`"builder" field of ${file} is not a non-empty string`);
  if (config.withoutCodeCache !== undefined && typeof config.withoutCodeCache !== 'boolean') fail(`"withoutCodeCache" field of ${file} is not a boolean`);
  process.argv.splice(1, 0, config.builder);
  return { builder: config.builder, compile: !config.withoutCodeCache };
}
function readFile(file, what) {
  try { return require('fs').readFileSync(file, 'utf8'); } catch (err) { return fail(`${what} ${file}: ${err.message.replace(/^\w+: |, \w+.*$/g, '')}`); }
}
const isBuild = () => Boolean(getOption('--build-snapshot')) || getOption('--build-snapshot-config') !== undefined;
let settings;
function startBuild() {
  settings = readSettings();
  // the snapshot of a process that did nothing, as C++ source
  if (settings.builder === 'node:generate_default_snapshot_source') { building = true; return; }
  runScript(settings.builder, readFile(settings.builder, 'Cannot read main script'));
}
function endBuild() {
  const isSource = settings.builder === 'node:generate_default_snapshot_source';
  const file = require('path').resolve(isSource ? 'snapshot.cc' : getOption('--snapshot-blob') ?? 'snapshot.blob');
  const bytes = take(settings.compile);
  try { require('fs').writeFileSync(file, isSource ? asSource(bytes) : bytes); } catch { fail(`Cannot open ${file} for output.`); }
}
function* lines(bytes) { for (let i = 0; i < bytes.length; i += 64) yield `  "${bytes.toString('hex', i, i + 64).replace(/../g, '\\x$&')}"\n`; }
const asSource = (bytes) => `// The default startup snapshot of bode ${process.version}, generated.\nextern const char bode_default_snapshot[] =\n${[...lines(bytes)].join('')};\nextern const unsigned long bode_default_snapshot_size = ${bytes.length};\n`;

/** For --build-sea: runs the main script of a program here and now, and returns the snapshot it leaves, or undefined without a main function. */
function buildForExecutable(file, source) {
  const loop = require('internal/loop'), { argv } = process;
  process.argv = [argv[0], file];
  runScript(file, source);
  loop.run();
  process.emit('exit', process.exitCode || 0);
  if (process.exitCode) sys.exit(process.exitCode & 255);
  if (main === undefined) return undefined;
  return take(true);
}

// ---- running

const reasons = {
  __proto__: null, 1: 'The startup snapshot is not a Node.js snapshot blob.', 2: 'The startup snapshot is truncated.', 4: 'Failed to load the startup snapshot because it is damaged.',
  3: 'Failed to load the startup snapshot because it was built with another build of bode.',
  5: 'Failed to load the startup snapshot because it was built with different V8 configurations.',
};
/** Goes on with the heap in `bytes`. Does not return. */
function enter(bytes) { fail(reasons[sys.loadSnapshot(bytes, engineFlags())], kFailure); }
function load(file) {
  let bytes;
  try { bytes = require('fs').readFileSync(file); } catch { fail(`Cannot open ${file}`, kFailure); }
  enter(bytes);
}

/** Modules that hold something of the process they run in have a method for before ('forget') and after ('renew') it changes, and may have some for before the script of a snapshot runs ('build') and for its end ('end'). */
function refresh(method) {
  const { loaded } = require('internal/builtins');
  // the options first: others depend on them
  for (const id of ['internal/options', 'internal/process', ...Object.keys(loaded).filter((id) => id.startsWith('internal/') && id !== 'internal/options' && id !== 'internal/process')]) {
    const { exports } = loaded[id];
    if (typeof exports !== 'string') Object.getOwnPropertyDescriptor(exports, kSnapshot)?.value[method]?.();
  }
  for (const hook of snapshotHooks) hook[method]?.();
}

/** The first function that runs in a restored heap. */
function resume(cached) {
  restored = true;
  refresh('renew');
  Object.defineProperty(Error, 'stackTraceLimit', limit ?? standard());
  if (/(?:^|,)CODE_CACHE(?:,|$)/i.test(process.env.NODE_DEBUG_NATIVE ?? '')) sys.rawDebug(`snapshot contains ${cached} code cache\n`);
  require('internal/main/run_main_module')();
}
/** Runs the callbacks for a restored heap and its main function, if it has one. */
function runMain() {
  runAll(afterReading);
  if (main === undefined) return false;
  const [callback, data] = main;
  callback(data);
  return true;
}

module.exports = { namespace, refuse, isBuild, startBuild, endBuild, buildForExecutable, enter, load, runMain, isBuilding: isBuildingSnapshot, isRestored: () => restored, hasMain: () => main !== undefined };
