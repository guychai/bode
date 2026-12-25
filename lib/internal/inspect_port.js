'use strict';
// Children of a process that is being debugged get inspector ports of their own.
const { validatePort } = require('internal/validators');

const usesInspector = /--inspect(?:-brk|-port)?|--debug-port/;
const isUsingInspector = (execArgv = process.execArgv) => execArgv.some((arg) => usesInspector.test(arg)) || usesInspector.test(process.env.NODE_OPTIONS);

let offset = 1;
/** The port that `given` says (a number, or a function that returns one), or else the next one that is free. */
function getInspectPort(given) {
  let port = typeof given === 'function' ? given() : given;
  if (port == null) {
    port = process.debugPort + offset++;
    if (port > 65535) port += 1023 - 65535;
  }
  validatePort(port);
  return port;
}

const said = /Debugger listening on ws:\/\/\[?(.+?)\]?:(\d+)\/|For help, see: https:\/\/nodejs\.org\/learn\/getting-started\/debugging|Debugger attached|Waiting for the debugger to disconnect\.\.\./;
/** Whether a line on a child's standard error comes from its inspector. */
const isInspectorMessage = (line) => said.test(line);

module.exports = { isUsingInspector, getInspectPort, isInspectorMessage };
