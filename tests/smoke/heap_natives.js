'use strict';
// What stands behind objects outside of the heap is in heap snapshots, under the names of Node.
const v8 = require('v8'), vm = require('vm'), zlib = require('zlib'), { Worker } = require('worker_threads');
function snapshot() {
  const stream = v8.getHeapSnapshot();
  stream.pause();
  stream.read(0);
  return JSON.parse(stream.read(stream.readableLength));
}
const N = 6, STRING = 2, ELEMENT = 1; // numbers per node: type, name, id, size, edges, detachedness
/** The nodes that a way of [edge, name of the node] leads to from those called `from`. */
function leads({ nodes, edges, strings }, from, ...way) {
  const nameOf = (at) => strings[nodes[at + 1]], first = new Map(), start = strings.indexOf(from);
  let list = [];
  for (let i = 0, e = 0; i < nodes.length; e += nodes[i + 4] * 3, i += N) { first.set(i, e); if (nodes[i + 1] === start && nodes[i] !== STRING) list.push(i); }
  for (const [edge, name] of way) {
    const next = [];
    for (const at of list) {
      for (let e = first.get(at), end = e + nodes[at + 4] * 3; e < end; e += 3) {
        const label = edges[e] === ELEMENT ? edges[e + 1] : strings[edges[e + 1]], to = edges[e + 2];
        if ((edge === undefined || label === edge) && (name === undefined || nameOf(to) === name)) next.push(to);
      }
    }
    list = next;
  }
  return list.map((at) => nodes[at + 3]);
}
const has = (...args) => leads(...args).length > 0;
let all = snapshot();
console.log('before', has(all, 'Node / ZlibStream'), has(all, 'Node / Worker'), has(all, 'Node / Environment', ['principal_realm', 'Node / PrincipalRealm'], ['process_object', 'process']));
const gzip = zlib.createGzip(), script = new vm.Script('const foo = 12345'), worker = new Worker('setInterval(() => {}, 100)', { eval: true });
all = snapshot();
console.log('stream', has(all, 'Node / ZlibStream', ['native_to_javascript', 'Zlib'], ['javascript_to_native', 'Node / ZlibStream']));
console.log('script', has(all, 'Node / ContextifyScript', [undefined, '(shared function info)'], ['script'], ['source', 'const foo = 12345']));
console.log('worker', has(all, 'Node / Worker', ['native_to_javascript', 'Worker'], ['messagePort', 'MessagePort'], ['javascript_to_native', 'Node / MessagePort'], ['data', 'Node / MessagePortData']));
worker.terminate();
gzip.write('hello world', () => {
  all = snapshot();
  console.log('memory', leads(all, 'Node / ZlibStream', ['zlib_memory', 'Node / zlib_memory']).map((size) => size > 1024));
  gzip.close();
  console.log(typeof script);
});
