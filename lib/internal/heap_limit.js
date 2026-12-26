'use strict';
// What is done when the heap is full, right before the process or thread ends: a report, a heap snapshot, a profile of allocations.
const actions = { __proto__: null, report: undefined, profile: undefined, snapshot: undefined };
function set(name, action) {
  actions[name] = action;
  const wanted = Object.values(actions).filter(Boolean);
  sys.onHeapFull(wanted.length === 0 ? undefined : () => { for (const action of wanted) action(); });
}
module.exports = {
  setProfiles(count) {
    set('profile', count > 0 ? () => {
      const { isHeapSampling, heapProfile, profileName } = require('internal/profiler');
      if (isHeapSampling()) require('fs').writeFileSync(profileName('Heap', 'heapprofile'), JSON.stringify(heapProfile(false)));
    } : undefined);
  },
  setReport(write) { set('report', write); },
  /** One snapshot is written, however many are asked for: the heap does not grow again after it. */
  setSnapshots(count) {
    set('snapshot', count > 0 ? () => {
      const file = require('v8').writeHeapSnapshot();
      if (/\bdiagnostics\b/.test(process.env.NODE_DEBUG_NATIVE ?? '')) sys.rawDebug(`Wrote snapshot to ${file}\n`);
    } : undefined);
  },
};
