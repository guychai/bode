'use strict';
// The library's image (src/library_image.blood): the heap that programs start with, in which what most of them need is loaded and compiled already.
const { pass } = require('internal/moment');
const { getOption, engineFlags } = require('internal/options');

/** What is loaded on top of what the start of every program has. Such a module looks at nothing of the process while it loads, or finds it out again
 * (internal/moment): tools/imagetest.mjs makes images in two surroundings, which have to be the same. */
const modules = [
  'internal/main/run_main_module', 'internal/loop', 'internal/snapshot', 'internal/process/permission', 'internal/inspector/start', 'internal/memory_limits', 'internal/warnings', 'module',
  'internal/modules/cjs/loader', 'internal/modules/run_main', 'internal/modules/esm/loader', 'internal/modules/helpers', 'internal/process/execution', 'internal/watch_mode/report', 'internal/compile_cache',
  'internal/fs_utils', 'internal/pool', 'internal/stdio', 'fs', 'path', 'events', 'buffer', 'util', 'stream', 'timers', 'url',
];
/** Loads the library and writes the image to `file`. */
function write(file) {
  for (const id of modules) require(id);
  pass('forget');
  const wrong = sys.writeImage(resume, file);
  if (wrong !== undefined) sys.rawDebug(`bode: no image of the library: ${wrong}\n`);
  sys.exit(wrong === undefined ? 0 : 1);
}

/** Options that change what of the library is compiled, or how. */
const others = ['--jitless', '--inspect', '--inspect-brk', '--inspect-wait', '--inspect-brk-node', '--expose-internals', '--frozen-intrinsics', '--disable-proto'];
/** Why this program needs a start of its own, or undefined. */
function misfit() {
  if (engineFlags() !== '') return engineFlags();
  return others.find((name) => getOption(name));
}
/** The first function that runs in a process that starts with the image. */
function resume() {
  pass('renew');
  const why = misfit();
  if (why !== undefined) sys.leaveImage(why);
  require('internal/main/run_main_module')();
}
module.exports = { write };
