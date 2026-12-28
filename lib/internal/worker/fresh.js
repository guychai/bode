'use strict';
// What a worker thread needs that does not start from nothing, but as a copy of one that has not heard yet what it is to run:
// a fork of a process (internal/worker/nursery) or an engine made from a template (internal/worker/threads).

/** Variables that matter while bode starts, and to the C library: a thread with others needs a start of its own. */
const early = /^(?:NODE_|BODE_|LC_|LD_|MALLOC_|GLIBC_|(?:LANG|LANGUAGE|TZ|HOME)=)/;
/** What a thread takes over and may change later: ids, limits, directories, standard streams. */
function surroundings() {
  const status = String(sys.readFileText('/proc/self/status')), kept = status.match(/^(?:Umask|Uid|Gid|Groups|Cap\w+|NoNewPrivs|Seccomp|Cpus_allowed|Mems_allowed):.*$/gm);
  const files = [0, 1, 2].map((fd) => { const s = sys.stat(2, fd); return typeof s === 'number' ? s : `${s[0]}:${s[7]}`; });
  return [kept?.join(), sys.readFileText('/proc/self/limits'), String(sys.cwd()), sys.priority(0), ...files];
}
/** Threads for which this is the same can be copies of each other. */
const keyOf = (args, env) => JSON.stringify([args, env.filter((v) => early.test(v)).sort(), surroundings()]);

// Only modules that look at nothing of a thread while they load: `settledState` of internal/worker.js keeps the worst of the others out, and
// tests/smoke/worker_state.js tries what a thread knows of itself.
/** What a thread with a file loads. */
function load() { for (const id of ['stream', 'internal/process/execution', 'internal/modules/run_main', 'module']) require(id); }
/** What most threads load, but not all. */
function loadMore() {
  for (const id of ['internal/modules/helpers', 'internal/inspector/start', 'internal/alarm', 'fs', 'internal/fs_utils', 'internal/pool', 'internal/compile_cache', 'internal/modules/esm/loader']) require(id);
}

/** The first steps of a copy: nothing that is of one thread may be that of the other. `env` is its environment, as NAME=value. */
function begin(env) {
  require('internal/process').forked(env);
  const { kSnapshot } = require('internal/options');
  require.loaded['internal/crypto/random']?.exports[kSnapshot].forget();
  require('internal/loop')[kSnapshot].renew();
}

module.exports = { keyOf, load, loadMore, begin };
