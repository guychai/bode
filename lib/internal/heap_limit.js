'use strict';
// What is done when the heap is full: a snapshot or a profile of allocations, after which the program gets some more room, or
// a report right before the process or thread ends.
const left = { __proto__: null, snapshots: 0, profiles: 0 };
let report;
const kRoom = 0.2; // of the limit, more after each file
const kSnapshotSize = 5; // a snapshot takes about so many times the memory of the heap while it is made

const debug = (text) => { if (/\bdiagnostics\b/.test(process.env.NODE_DEBUG_NATIVE ?? '')) sys.rawDebug(text); };
/** Where a file goes, or undefined when the program may not write there: then it gets the error soon. */
function place(kind, extension) {
  const { getOption } = require('internal/options'), permission = require('internal/process/permission');
  const file = require('path').resolve(getOption('--diagnostic-dir') || '.', require('internal/profiler').profileName(kind, extension));
  try { permission.check('fs.write', file); } catch (err) { setImmediate(() => { throw err; }); return undefined; }
  return file;
}
function writeSnapshot() {
  const [used] = sys.heapStats();
  if (used * kSnapshotSize > require('os').freemem()) { left.snapshots = 0; debug('Not generating snapshots because it\'s too risky.\n'); return; }
  const file = place('Heap', 'heapsnapshot');
  if (file === undefined) { left.snapshots = 0; return; }
  require('fs').writeFileSync(file, require('internal/profiler').heapSnapshot(true));
  left.snapshots--;
  sys.rawDebug(`Wrote snapshot to ${file}\n`);
}
function writeProfile() {
  const { isHeapSampling, heapProfile } = require('internal/profiler');
  if (!isHeapSampling()) { left.profiles = 0; return; }
  const file = place('Heap', 'heapprofile');
  if (file === undefined) { left.profiles = 0; return; }
  require('fs').writeFileSync(file, JSON.stringify(heapProfile(false)));
  left.profiles--;
}
/** Called with the limit in bytes; tells how much more the program may have, 0 for nothing. */
function full(limit) {
  let more = 0;
  if (left.profiles > 0) { writeProfile(); more = limit * kRoom; }
  if (left.snapshots > 0) { writeSnapshot(); more = limit * kRoom; }
  if (more === 0) report?.();
  return more;
}
const follow = () => sys.onHeapFull(full);
module.exports = {
  setProfiles(count) { left.profiles = count; follow(); },
  setReport(write) { report = write; follow(); },
  setSnapshots(count) { left.snapshots = count; follow(); },
};
