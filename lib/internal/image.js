'use strict';
// The library's image (src/library_image.blood): the heap that programs start with, in which what most of them need is loaded and compiled already.
const { pass, asked } = require('internal/moment');
const { getOption, engineFlags } = require('internal/options');

/** What is loaded on top of what the start of every program has, as every program needs it. Such a module looks at nothing of the process while it loads, or finds it out again
 * (internal/moment): tools/imagetest.mjs makes images in two surroundings, which have to be the same. */
const modules = [
  'internal/main/run_main_module', 'internal/loop', 'internal/snapshot', 'internal/process/permission', 'internal/inspector/start', 'internal/memory_limits', 'internal/warnings', 'module',
  'internal/modules/cjs/loader', 'internal/modules/run_main', 'internal/modules/esm/loader', 'internal/modules/helpers', 'internal/process/execution', 'internal/watch_mode/report', 'internal/compile_cache',
  'internal/fs_utils', 'internal/pool', 'internal/stdio', 'internal/alarm', 'internal/worker', 'worker_threads', 'fs', 'path', 'events', 'buffer', 'util', 'stream', 'timers', 'url',
  // small, and what tools ask for that need nothing of the network: these are not to wake the others
  'os', 'assert', 'async_hooks', 'fs/promises', 'timers/promises', 'stream/promises', 'util/types', 'string_decoder', 'querystring', 'diagnostics_channel',
];
/** What servers and tools load, and what that loads when the first connection or request comes. It sleeps until one of them is asked for (src/asleep.blood). */
const asleep = [
  'net', 'http', 'https', 'tls', 'dns', 'crypto', 'zlib', 'child_process', 'perf_hooks', 'tty', 'readline', 'stream/web', 'vm', 'internal/cluster/primary', 'internal/fetch/fetch', 'internal/fetch/agent', 'internal/fetch/connection',
  'internal/blob', 'internal/abort_controller',
];
/** Loads the library and writes the image. */
function write() {
  for (const id of modules) require(id);
  const door = require('internal/builtins').layAsleep(asleep, () => { settle(); pass('forget'); });
  const wrong = sys.writeImage(resume, door);
  if (wrong !== undefined) sys.rawDebug(`bode: no image of the library: ${wrong}\n`);
  sys.exit(wrong === undefined ? 0 : 1);
}

/** What was asked for while the library was loaded, and is asked for again in each process: by `renew` of a module, or before the program begins. (What is
 * allowed with --permission is asked at each call.) */
const renewed = ['--permission', '--permission-audit', '--deprecation', '--throw-deprecation', '--trace-deprecation', '--require', '--title', '--watch', '--process-timeout',
  '--report-on-process-timeout', '--use-env-proxy', '--tls-cipher-list', '--tls-min-v1.0', '--tls-min-v1.1', '--tls-min-v1.2', '--tls-min-v1.3', '--tls-max-v1.2', '--tls-max-v1.3', '--experimental-vm-modules',
  'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS', 'NODE_DEBUG_NATIVE', 'NODE_CLUSTER_SCHED_POLICY', '--unhandled-rejections', '--pending-deprecation',
  '--experimental-websocket', '--experimental-eventsource', '--experimental-web-worker', '--experimental-global-navigator', '--webstorage', '--experimental-shadow-realm', '--localstorage-file', 'HOME', 'NODE_PATH', 'NODE_DEBUG', 'LANG', 'LC_ALL', 'LC_MESSAGES'];
/** All other options are a part of the image, with the values that they had: name -> value. */
const settled = new Map();
function settle() {
  const { options, variables } = asked;
  for (const [name, value] of options) if (!renewed.includes(name)) settled.set(name, value);
  const wrong = [...variables].filter((name) => !renewed.includes(name));
  if (wrong.length > 0) { sys.rawDebug(`bode: no image of the library: a module asks for ${wrong.join(', ')} while it is loaded, and does not say how that is found out again (internal/moment)\n`); sys.exit(1); }
  options.clear();
  variables.clear();
}
/** Other options that change what of the library is compiled, or how. (--build-snapshot-config may ask for a snapshot in which little is.) */
const others = ['--build-snapshot-config', '--inspect', '--inspect-brk', '--inspect-wait', '--inspect-brk-node', '--expose-internals', '--frozen-intrinsics'];
/** Why this program needs a start of its own, or undefined. */
function misfit() {
  // (the program's code is compiled later, and the library's is never strict by an option)
  const flags = engineFlags().split(' ').filter((flag) => flag !== '' && !flag.startsWith('--use-strict=')).join(' ');
  if (flags !== '') return flags;
  for (const [name, value] of settled) if (getOption(name) !== value) return name;
  return others.find((name) => getOption(name));
}
/** The first function that runs in a process that starts with the image. */
function resume() {
  // (nothing that is asked for here is told of: internal/bootstrap/realm)
  pass('renew');
  const why = misfit();
  if (why !== undefined) sys.leaveImage(why);
  require('internal/builtins').begin();
  require('internal/main/run_main_module')();
}
module.exports = { write };
