'use strict';
// In a child of `--watch` or `--test --watch`: tells the parent which files the program loads, or
// looked for in vain, so that it watches them.
let send;
function channel() {
  if (send !== undefined) return send;
  if (!process.env.WATCH_REPORT_DEPENDENCIES) return (send = null);
  if (process._isWorker) return (send = (message) => require('internal/worker').state.control?.postMessage({ type: require('internal/worker').messageTypes.DEPENDENCY, message }));
  if (!process.send) return null; // the channel may yet open
  return (send = (message) => { if (process.connected) process.send(message, undefined, undefined, () => {}); });
}
module.exports = {
  required(files) { channel()?.({ 'watch:require': files }); },
  imported(url) { channel()?.({ 'watch:import': [url] }); },
};
