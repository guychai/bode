'use strict';
// TypeScript: types are removed by the engine's parser (src/typescript.blood), leaving spaces, so
// lines and columns stay as they are. Only syntax that can be erased is supported, as in Node.
const { codes: { ERR_INVALID_TYPESCRIPT_SYNTAX, ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING, ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX, ERR_WEBASSEMBLY_NOT_SUPPORTED } } = require('internal/errors');
const { emitExperimentalWarning, isUnderNodeModules, kEmptyObject } = require('internal/util');
const { validateObject, validateOneOf, validateString } = require('internal/validators');

/** The lines around code[from..to], as they stand before the stack of a syntax error, and the line's number. */
function snippet(code, from, to) {
  const lines = code.split('\n');
  const at = (offset) => { const line = code.slice(0, offset).split('\n').length - 1; return [line, offset - (line === 0 ? 0 : code.lastIndexOf('\n', offset - 1) + 1)]; };
  const [first, start] = at(from), [last, end] = at(to);
  const show = (text) => text.replaceAll('\t', '    ');
  const out = lines.slice(Math.max(first - 1, 0), last + 2).map(show);
  const index = Math.min(first, 1);
  if (last > first) {
    const marked = new Set([index, index + last - first]);
    out.forEach((line, i) => { out[i] = (marked.has(i) ? '  > ' : '    ') + line; });
  } else if (from < code.length) {
    const before = show(lines[first].slice(0, start)).length;
    out.splice(index + 1, 0, ' '.repeat(before) + '^'.repeat(Math.max(show(lines[first].slice(start, end)).length, 1)));
  }
  return [out.join('\n').trimEnd(), first + 1];
}

function strip(code, filename) {
  // (what removes types in Node is WebAssembly)
  if (require('internal/options').getOption('--jitless')) throw new ERR_WEBASSEMBLY_NOT_SUPPORTED('TypeScript');
  const result = sys.stripTypes(code);
  if (typeof result !== 'string') {
    const [unsupported, message, from, to] = result;
    const err = new (unsupported ? ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX : ERR_INVALID_TYPESCRIPT_SYNTAX)(message);
    const [text, line] = snippet(code, from, to);
    err.stack = `${filename}:${line}\n${text}\n\n${err.stack}`;
    throw err;
  }
  return filename ? `${result}\n\n//# sourceURL=${filename}` : result;
}

/** module.stripTypeScriptTypes() */
function stripTypeScriptTypes(code, options = kEmptyObject) {
  emitExperimentalWarning('stripTypeScriptTypes');
  validateString(code, 'code');
  validateObject(options, 'options');
  const { sourceMap = false, sourceUrl = '', mode = 'strip' } = options;
  validateOneOf(mode, 'options.mode', ['strip']);
  validateString(sourceUrl, 'options.sourceUrl');
  validateOneOf(sourceMap, 'options.sourceMap', [false, undefined]);
  return strip(code, sourceUrl);
}

/** npm does not publish a private package, so its files are the user's own even in node_modules. */
function inPrivatePackage(filename) {
  const file = filename.startsWith('file:') ? require('internal/url').fileURLToPath(filename) : filename;
  return require('internal/options').getOption('--experimental-strip-private-modules') && require('internal/resolve').rootPackage(file)?.data.private === true;
}

/** The JavaScript of a module; `filename` is its path or URL. */
function stripModuleTypes(source, filename, sourceURL = filename) {
  if (isUnderNodeModules(filename)) {
    if (!inPrivatePackage(filename)) throw new ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING(filename);
    emitExperimentalWarning('Type stripping in node_modules');
  }
  return require('internal/compile_cache').transpiled(filename, source, () => strip(source, sourceURL));
}

module.exports = { available: true, stripTypeScriptTypes, stripModuleTypes };
