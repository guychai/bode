// Flags: --expose-gc --no-opt --no-maglev
'use strict';
// Profiles of allocations for addons: the tree and its samples, how deep it is, and what it takes to make a large one.
const path = require('path');
const addon = require('./build/binding.node');
const say = (...what) => console.log(...what);
// (nothing calls a built-in function, which would be a function of the stack in Node)
const kept = [];
let n = 0;
const drop = () => { kept.length = n = 0; };

function test1() { for (let i = 0; i < 20000; i++) kept[n++] = { a: i }; test2(); test3(); }
function test2() { for (let i = 0; i < 20000; i++) kept[n++] = [i, i]; test3(); }
function test3() { for (let i = 0; i < 20000; i++) kept[n++] = { a: i, b: 1.5 }; }
// neither has a file: the name in the comment is for errors
const named = eval('(function test4(list) { for (let i = 0; i < 20000; i++) list[i] = { a: i }; })\n//# sourceURL=named.js');
const made = new Function('list', 'for (let i = 0; i < 20000; i++) list[i] = { a: i };');

/** The functions of this test in a tree, by their callers. */
function show(node, callers, seen) {
  const ours = /^test\d+$/.test(node.name) || (node.name === '' && node.line === 1 && node.column === 20), way = ours ? [...callers, node.name || 'made'] : callers;
  if (ours) seen.add(`${way.join(' > ')} ${path.basename(node.file)}:${node.line}:${node.column} ${node.script > 0} ${node.size > 0}`);
  for (const c of node.children) show(c, way, seen);
}
const deepest = (node) => 1 + Math.max(0, ...node.children.map(deepest));
function profile(depth, ...functions) {
  say('started', addon.start(1024, depth), addon.start(1024, depth));
  const lists = functions.map(() => []);
  functions.forEach((f, i) => f(lists[i]));
  const [tree, sound, count] = addon.tree(), seen = new Set();
  lists.length = 0;
  addon.stop();
  show(tree, [], seen);
  say(tree.name, tree.children.length > 0, 'sound', sound, 'samples', count > 100, 'not too deep', deepest(tree) <= depth + 1);
  say([...seen].sort().join('\n'));
  drop();
}

say('without one', addon.tree());
// nothing was allocated yet, which is a profile too
for (let i = 0; i < 2; i++) { addon.start(512 * 1024, 64); const [tree, sound] = addon.tree(); say(tree.name, sound); addon.stop(); }
profile(128, test1, named, made);
// of deeper stacks the innermost functions
profile(2, test1, named, made);
profile(1, test1, named, made);

// samples of what was collected go
addon.start(256, 16);
for (let i = 0; i < 50000; i++) kept[n++] = { a: i, b: [i] };
const before = addon.tree()[2];
drop();
gc(); gc();
say('fewer', addon.tree()[2] < before / 2);
addon.stop();

// A sample for nearly each object, and many functions that call each other: making the profile leaves the heap as it is, and takes little more memory than it has.
addon.start(128, 128);
for (let chain = 0; chain < 60; chain++) {
  let f = null;
  for (let i = 0; i < 50; i++) {
    const own = new Function('list', 'next', `for (let j = 0; j < 40; j++) list.push({ a${i}: [j] }); if (next) next(list);`), next = f;
    f = (list) => own(list, next);
  }
  f(kept);
}
gc(); gc();
const { heapUsed, rss } = process.memoryUsage(), start = process.cpuUsage();
addon.make(() => {
  const now = process.memoryUsage(), { user, system } = process.cpuUsage(start);
  // (what it takes: about 10 MB for 240,000 samples)
  say('heap', now.heapUsed - heapUsed < 8e6, 'memory', now.rss - rss < 40e6, 'time', user + system < 3e6);
});
addon.stop();
