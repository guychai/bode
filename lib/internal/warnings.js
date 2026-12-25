'use strict';
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');
const { validateString } = require('internal/validators');
const { getOption, kSnapshot } = require('internal/options');

let traceHelped = false;

function onWarning(warning) {
  if (!(warning instanceof Error)) return;
  const disabled = getOption('--disable-warning');
  if ((warning.code && disabled.includes(warning.code)) || (warning.name && disabled.includes(warning.name))) return;
  const isDeprecation = warning.name === 'DeprecationWarning';
  if (isDeprecation && process.noDeprecation) return;
  const trace = process.traceProcessWarnings || getOption('--trace-warnings') || (isDeprecation && process.traceDeprecation);
  let msg = `(node:${process.pid}) `;
  if (warning.code) msg += `[${warning.code}] `;
  if (trace && warning.stack) msg += `${warning.stack}`;
  else msg += typeof warning.toString === 'function' ? `${warning.toString()}` : `${Error.prototype.toString.call(warning)}`;
  if (typeof warning.detail === 'string') msg += `\n${warning.detail}`;
  if (!trace && !traceHelped) {
    traceHelped = true;
    msg += `\n(Use \`${require('path').basename(process.argv0 || 'node', '.exe')} --trace-${isDeprecation ? 'deprecation' : 'warnings'} ...\` to show where the warning was created)`;
  }
  writeOut(msg);
}
function writeOut(message) {
  const file = getOption('--redirect-warnings') || process.env.NODE_REDIRECT_WARNINGS;
  if (file) { require('fs').appendFile(file, `${message}\n`, (err) => { if (err) sys.rawDebug(`${message}\n`); }); return; }
  require('internal/stdio').lazyWrite(2, `${message}\n`);
}

function emitWarning(warning, type, code, ctor) {
  let detail;
  if (type !== null && typeof type === 'object' && !Array.isArray(type)) {
    ctor = type.ctor;
    code = type.code;
    if (typeof type.detail === 'string') detail = type.detail;
    type = type.type || 'Warning';
  } else if (typeof type === 'function') { ctor = type; code = ''; type = 'Warning'; }
  if (type !== undefined) validateString(type, 'type');
  if (typeof code === 'function') { ctor = code; code = ''; } else if (code !== undefined) validateString(code, 'code');
  if (typeof warning === 'string') {
    const message = warning;
    warning = new Error(message);
    Error.captureStackTrace(warning, ctor || process.emitWarning);
    warning.name = String(type || 'Warning');
    if (code !== undefined) warning.code = code;
    if (detail !== undefined) warning.detail = detail;
    // the header was fixed when the trace was captured
    const { stack } = warning; // anything at all, where a program prepares stack traces
    if (typeof stack === 'string') Object.defineProperty(warning, 'stack', { value: stack.replace(/^Error\b/, warning.name), writable: true, configurable: true, enumerable: false });
  } else if (!(warning instanceof Error)) throw new ERR_INVALID_ARG_TYPE('warning', ['Error', 'string'], warning);
  if (warning.name === 'DeprecationWarning') {
    if (process.noDeprecation) return;
    if (process.throwDeprecation) { process.nextTick(() => { throw warning; }); return; }
  }
  process.nextTick(() => process.emit('warning', warning));
}
/** Prints warnings unless --no-warnings. */
function install() {
  if (getOption('--warnings') && process.env.NODE_NO_WARNINGS !== '1' && !process.listeners('warning').includes(onWarning)) process.on('warning', onWarning);
}
/** Emits a warning at once, for when an error is about to end the program. */
function emitWarningSync(message) {
  const warning = new Error(message);
  warning.name = 'Warning';
  process.emit('warning', warning);
}
module.exports = { emitWarning, emitWarningSync, onWarning, install, [kSnapshot]: { forget() { traceHelped = false; process.off('warning', onWarning); }, renew: install } };
