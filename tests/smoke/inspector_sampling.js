// The options of the inspector's profile of allocations: how deep stacks are, and whether what was collected counts.
'use strict';
const { Session } = require('inspector'), session = new Session();
session.connect();
const post = (method, params) => { let answer; session.post(`HeapProfiler.${method}`, params, (e, r) => { answer = e ? e.message : r; }); return answer; };
for (const params of [{ stackDepth: 0 }, { stackDepth: -1 }, { stackDepth: '3' }, { samplingInterval: 0, stackDepth: 0 }, { includeObjectsCollectedByMajorGC: 1 }]) console.log(JSON.stringify(params), post('startSampling', params));

const make = (n) => { for (let i = 0; i < n; i++) make.last = { i, list: [i] }; };
const deep = (levels, n) => { if (levels === 0) make(n); else deep(levels - 1, n); };
const depth = (node) => 1 + Math.max(0, ...node.children.map(depth));
const size = (node) => (node.callFrame.functionName === 'make' ? node.selfSize : 0) + node.children.reduce((sum, c) => sum + size(c), 0);
const all = { includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true };
for (const params of [{}, all, { ...all, stackDepth: 3 }, { ...all, stackDepth: 1 }]) {
  post('startSampling', { samplingInterval: 1024, ...params });
  deep(20, 300000);
  const { head } = post('stopSampling').profile, made = size(head) / 1e6;
  // (without the options at most what the last collection has left)
  console.log(JSON.stringify(params), 'more than 20 callers:', depth(head) > 20, 'at most 4 nodes deep:', depth(head) <= 4, 'at most 2:', depth(head) <= 2, params.stackDepth || params === all ? `more than 15 MB: ${made > 15}` : '');
}
