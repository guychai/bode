'use strict';
// Coverage in V8's form, from the counters the compiler puts into code while coverage is on
// (src/coverage.blood): how often each function ran, and where within it the count is another one.
//
// A range without an end (-1) counts what follows a statement. How the ranges are cleaned up follows
// V8: open ones end where the next range or the enclosing one ends, those that say nothing new go.
const { mkdirSync, writeFileSync } = require('fs');
const path = require('path');
const { pathToFileURL } = require('internal/url');

// ---- NODE_V8_COVERAGE

let directory, leaves = false;
/** Counts in what is compiled from now on. */
function start() { sys.setCoverage(true); }
/** Lets this process and its children write their counts into a directory. */
function reportTo(dir) {
  directory = process.env.NODE_V8_COVERAGE = path.resolve(dir);
  start();
  if (leaves) return;
  leaves = true;
  const { exit, kill } = sys;
  sys.exit = (code) => { write(); exit(code); };
  sys.kill = (pid, signal) => {
    if (signal > 0 && [0, -1, process.pid, -process.pid].includes(pid) && !isHandled(signal)) write(); // most likely the end
    return kill(pid, signal);
  };
}
const isHandled = (signal) => Object.entries(require('os').constants.signals).some(([name, n]) => n === signal && process.listenerCount(name) > 0);
/** Writes what was counted since the last time. */
function write() {
  if (directory === undefined) return;
  const result = take().map(({ scriptId, url, functions }) => ({ scriptId, url, functions }));
  const report = { result, timestamp: sys.hrtime() / 1000, 'source-map-cache': require('internal/source_map').cached() };
  const file = path.join(directory, `coverage-${process.pid}-${Date.now()}-${require('worker_threads').threadId}.json`);
  try { mkdirSync(directory, { recursive: true }); writeFileSync(file, JSON.stringify(report)); } catch (err) { sys.rawDebug(`${process.execPath}: Failed to write coverage: ${err.message}\n`); }
}
function stop() { directory = undefined; sys.setCoverage(false); }

// ---- counts

/** Calls visit(block, parent, next) for all; a true result removes the block. `next` starts within the parent. */
function pass(fn, visit) {
  const kept = [], stack = [fn], { blocks } = fn;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    while (stack.length > 1 && stack.at(-1).end <= block.start) stack.pop();
    const parent = stack.at(-1), next = blocks[i + 1];
    if (visit(block, parent, next !== undefined && next.start < parent.end ? next : undefined, kept.at(-1))) continue;
    kept.push(block);
    stack.push(block);
  }
  fn.blocks = kept;
}
const mergeNeighbors = (block, parent, next) => {
  if (next === undefined || next.start !== block.end || next.count !== block.count) return false;
  next.start = block.start;
  return true;
};
const byPosition = (a, b) => a.start - b.start || b.end - a.end;
function tidy(fn) {
  fn.blocks.sort(byPosition);
  pass(fn, (block, parent, next, last) => {
    if (block.end !== -1 || last?.start !== block.start) return false;
    if (last.end === -1) last.count = Math.max(last.count, block.count);
    return true;
  });
  pass(fn, (block, parent, next) => {
    if (block.end !== -1) return false;
    if (block.start >= fn.end) return true;
    // the closing brace of a function is never left uncovered
    block.end = next !== undefined ? next.start : parent === fn ? parent.end - 1 : parent.end;
    return false;
  });
  pass(fn, mergeNeighbors);
  fn.blocks.sort(byPosition);
  pass(fn, (block, parent, next, last) => {
    if (last?.start !== block.start || last.end !== block.end) return false;
    last.count = Math.max(last.count, block.count);
    return true;
  });
  pass(fn, (block, parent) => block.count === parent.count);
  pass(fn, mergeNeighbors);
  pass(fn, (block, parent) => block.count === 0 && parent.count === 0);
  pass(fn, (block) => block.start === block.end);
}

/** From offsets in bytes to those in the text. */
function offsets(text) {
  if (Buffer.byteLength(text) === text.length) return (at) => at;
  const table = [];
  let at = 0;
  for (const char of text) { const n = Buffer.byteLength(char); for (let i = 0; i < n; i++) table.push(at); at += char.length; }
  table.push(at);
  return (byte) => table[byte] ?? at;
}
/** Where a function without a name was put, or the kind of an accessor. */
function nameOf(name, text, from) {
  if (name === '') {
    return /^(?:static\s+)?(?:async\s*)?(?:\*\s*)?(#[\w$]+)\s*\(/.exec(text.slice(from, from + 100))?.[1] ??
      /([\w$.#]+)\s*=\s*$/.exec(text.slice(Math.max(0, from - 200), from))?.[1].replaceAll('.prototype.', '.') ?? '';
  }
  const [, kind] = /^(?:static\s+)?([gs]et)\s+[\w$#['"]/.exec(text.slice(from, from + 30)) ?? [];
  return kind && !name.startsWith(`${kind} `) ? `${kind} ${name}` : name;
}

const initializers = [, , '<instance_members_initializer>', '<static_initializer>'];

/** [{scriptId, url, functions, source}] for the programs' scripts, counted since the last call with `reset`. */
function take(reset = true) {
  const list = sys.coverage(reset), scripts = new Map(), byNumber = new Map(), strays = [];
  for (let i = 0; i < list.length; i += 7) {
    const id = list[i], kind = list[i + 1], number = list[i + 2], range = { __proto__: null, start: list[i + 3], end: list[i + 4], count: list[i + 5] };
    if (kind !== 0) {
      if (!scripts.has(id)) scripts.set(id, []);
      byNumber.set(number, Object.assign(range, { name: list[i + 6] ?? initializers[kind], blocks: [] }));
      scripts.get(id).push(range);
    } else if (byNumber.has(number)) byNumber.get(number).blocks.push(range);
    else strays.push([id, range]);
  }
  // blocks within all but the first of the functions that make up an initializer
  for (const [id, block] of strays) scripts.get(id)?.findLast((f) => f.name[0] === '<' && f.start <= block.start && block.start <= f.end)?.blocks.push(block);
  const out = [];
  for (const [id, functions] of scripts) {
    const [name, source, isWrapped] = sys.scriptInfo(id), offset = offsets(source);
    if (isWrapped) functions.splice(functions.findIndex((f) => f.start < 0), 1); // the script around the wrapper
    const top = functions.reduce((a, b) => (byPosition(a, b) <= 0 ? a : b));
    for (const f of functions) {
      f.isTop = f === top;
      if (f.isTop) { f.start = 0; f.end = source.length; f.name = ''; } else { f.start = offset(f.start); if (f.name === '<static_initializer>') f.start -= /(?:static\s+)?$/.exec(source.slice(0, f.start))[0].length; f.end = offset(f.end); if (f.name[0] !== '<') f.name = nameOf(f.name, source, f.start); }
      f.isBlock = f.count > 0 || f.name[0] === '<';
      if (f.count === 0) f.blocks = [];
      for (const b of f.blocks) { b.start = offset(b.start); if (b.end !== -1) b.end = offset(b.end); }
    }
    functions.sort(byPosition);
    const around = [], shown = [];
    for (const f of functions) {
      while (around.length > 0 && around.at(-1).end <= f.start) around.pop();
      if (f.blocks.length > 0) tidy(f);
      if (f.count > 0 || around.at(-1)?.count > 0) {
        shown.push({ functionName: f.name, ranges: [f, ...f.blocks].map(({ start: startOffset, end: endOffset, count }) => ({ startOffset, endOffset, count })), isBlockCoverage: f.isBlock });
      }
      around.push(f);
    }
    if (shown.length > 0) out.push({ scriptId: `${id}`, url: name.startsWith('/') ? pathToFileURL(name).href : name, functions: shown, source });
  }
  return out;
}

module.exports = { start, reportTo, write, stop, take };
