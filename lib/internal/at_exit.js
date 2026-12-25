'use strict';
// What has to be done right before the process ends: profiles and coverage are written then.
const actions = [];
let installed = false;
const run = () => { for (const action of actions) action(); };
const isHandled = (signal) => Object.entries(require('os').constants.signals).some(([name, n]) => n === signal && process.listenerCount(name) > 0);
/** Calls `action` at each end that there may be, so it has to know what it has done already. */
function atExit(action) {
  actions.push(action);
  if (installed) return;
  installed = true;
  const { exit, kill } = sys;
  sys.exit = (code) => { run(); exit(code); };
  sys.kill = (pid, signal) => {
    if (signal > 0 && [0, -1, process.pid, -process.pid].includes(pid) && !isHandled(signal)) run(); // most likely the end
    return kill(pid, signal);
  };
}
module.exports = atExit;
