'use strict';
// --prof: samples of what runs, written to a log in the format of V8's (which `--prof-process` and V8's own tools read)
// while the program goes on.
//
// The log knows functions by the addresses of their code. bode's functions have none that would mean anything, so each gets
// a range of its own that no address of the process is in. Time outside of JavaScript belongs to the program file itself.
const { getOption } = require('internal/options');
const { NODE, scriptUrl, watch } = require('internal/profiler');

const kAddresses = 0x100000, kRange = 0x1000; // where the ranges begin, and how long each is
const kIdle = 1, kCollector = 2; // as profiler.js counts them
const VM_JS = 0, VM_GC = 1, VM_EXTERNAL = 6;
const kPause = 100e6; // ns between two looks for new samples
const O_WRONLY = 1, O_CREAT = 0o100, O_TRUNC = 0o1000, O_CLOEXEC = 0o2000000;

const hex = (n) => `0x${n.toString(16)}`;
const field = (text) => text.replace(/[\\,\n\r]|[^\x20-\x7e]/g, (c) => (c === ',' ? '\\x2C' : c === '\\' ? '\\\\' : c === '\n' ? '\\n' : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));

/** The name of the log: one for each thread, unless --no-logfile-per-isolate. */
function fileName(threadId) {
  const path = require('path'), given = String(getOption('--logfile') ?? 'v8.log');
  if (given === '-' || getOption('--logfile-per-isolate') === false) return given;
  return path.join(path.dirname(given), `isolate${hex(kAddresses * (threadId + 1))}-${process.pid}-${path.basename(given)}`);
}
/** The program file in memory: [path, start, end, offset] of its code. */
function image() {
  try {
    for (const line of require('fs').readFileSync('/proc/self/maps', 'latin1').split('\n')) {
      const m = /^([0-9a-f]+)-([0-9a-f]+) r-xp ([0-9a-f]+) \S+ \d+ +(\/.*)$/.exec(line);
      if (m !== null && m[4] === process.execPath) return [m[4], parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
    }
  } catch { /* not allowed to look */ }
  return [process.execPath, 0x10000, 0x20000, 0];
}

function start() {
  const interval = Math.max(1, Number(getOption('--prof-sampling-interval')) || 1000);
  const name = fileName(require('internal/worker').state.threadId);
  const { open, write, exit: _ } = sys;
  const fd = name === '-' ? 1 : open(require('path').resolve(name), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0o644);
  if (fd < 0) { sys.rawDebug(`${process.execPath}: cannot write the log ${name}\n`); return; }
  const put = (text) => {
    const bytes = Buffer.from(text, 'latin1');
    for (let at = 0; at < bytes.length;) {
      const n = write(fd, bytes, at, bytes.length - at, -1);
      if (n === -11 && fd === 1) { sys.poll([1, 4], 1000); continue; } // a full pipe
      if (n <= 0) return;
      at += n;
    }
  };
  const [file, low, high, offset] = image(), begin = sys.hrtime(), micros = (ns) => Math.max(0, Math.round((ns - begin) / 1000));
  const [major, minor, build, patch] = process.versions.v8.split(/[.-]/);
  put(`v8-version,${major},${minor},${build},${patch},-node.${process.versions.v8.split('.').pop()},0\nv8-platform,${process.platform},${process.platform}\n` +
      `shared-library,${field(file)},${hex(low)},${hex(high)},${offset}\nprofiler,begin,${interval}\n`);

  const parents = [], kinds = [], stacks = []; // of all nodes so far; the stack of a node is written out once
  const stackOf = (i) => {
    if (i < 0 || typeof kinds[i] === 'number') return '';
    return stacks[i] ??= `,${hex(kAddresses + i * kRange)}${stackOf(parents[i])}`;
  };
  const known = new Map(); // functions by script and place: the same one in several nodes has one address
  let turn = 0;
  const run = watch(interval, () => {
    const now = sys.hrtime();
    if (now - turn < kPause) return;
    turn = now;
    flush();
  });
  function flush() {
    const [nodes, samples, times] = run.take(parents.length);
    let out = '';
    for (let at = 0; at < nodes.length; at += NODE) {
      const i = parents.length, what = nodes[at + 1], script = nodes[at + 2], line = nodes[at + 3], column = nodes[at + 4];
      parents.push(nodes[at]);
      kinds.push(what);
      if (typeof what === 'number') continue;
      const key = `${script}:${line}:${column}:${what}`, same = known.get(key);
      if (same !== undefined) { stacks[i] = `,${hex(same)}${stackOf(nodes[at])}`; continue; }
      const address = kAddresses + i * kRange;
      known.set(key, address);
      out += `code-creation,JS,11,${micros(sys.hrtime())},${hex(address)},${kRange},${field(`${what} ${scriptUrl(script)}:${line}:${column}`)},${hex(address)},~\n`;
    }
    for (let k = 0; k < samples.length; k++) {
      const i = samples[k], what = kinds[i];
      if (what === kIdle) continue;
      const own = typeof what === 'number', stack = stackOf(own ? parents[i] : i), state = what === kCollector ? VM_GC : own ? VM_EXTERNAL : VM_JS;
      const pc = own ? hex(low) : stack.slice(1).split(',', 1)[0];
      out += `tick,${pc},${micros(times[k])},0,0x0,${state}${own ? stack : stack.slice(pc.length + 1)}\n`;
    }
    if (out !== '') put(out);
  }
  let over = false;
  require('internal/at_exit')(() => { if (over) return; over = true; flush(); put('profiler,end\n'); });
}
module.exports = { start };
