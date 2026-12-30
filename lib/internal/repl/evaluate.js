'use strict';
// Turns REPL input into a script: object literals, `await` outside functions, input that needs
// more lines, and the text shown for errors.
const path = require('path');
const { ContextifyScript, run } = require('internal/binding/contextify');
const { realmOf } = require('internal/vm');
const { tokenize } = require('internal/repl/tokens');

const UNFINISHED = 2;

/** An error that more input may repair. */
class Recoverable extends SyntaxError {
  constructor(err) { super(); this.err = err; }
}

const isObjectLiteral = (code) => /^\s*\{/.test(code) && !/;\s*$/.test(code);
const isValidSyntax = (code) => sys.syntaxState(code, true) === 0 || sys.syntaxState(`_=${code}`, true) === 0;
const isUnfinished = (code, allowAwait) => sys.syntaxState(code, allowAwait) === UNFINISHED || (/^\s*\{/.test(code) && isUnfinished(`(${code}`, allowAwait));

/** import() resolves names from the current directory, as a file there would. */
function referrer() {
  try { return require('internal/url').pathToFileURL(path.join(process.cwd(), 'repl')).href; } catch { return 'repl'; }
}

/**
 * Compiles input that has `await` outside functions; undefined when it has none, or when it is
 * only valid without its special meaning. Errors show the place in their message.
 */
function compileAsync(code, file, strict) {
  let id;
  try { id = sys.compileAwait(code, file, referrer(), strict); } catch (err) {
    if (sys.syntaxState(code, false) === 0) return undefined; // a variable called await
    if (isUnfinished(code, true)) throw new Recoverable(err);
    const m = /^[^\n]*:(\d+)\n([^\n]*)\n( *\^)\n\n/.exec(err.stack);
    if (m === null) throw err;
    const offset = code.split('\n', m[1] - 1).join('\n').length + m[3].length;
    if (offset <= code.indexOf('await')) return undefined;
    err.message = `\n${m[2]}\n${m[3]}\n\n${err.message}`;
    err.stack = `${err}`;
    throw err;
  }
  if (id === -1) return undefined;
  return { isAsync: true, run: (context, onSigint) => run(() => sys.runScriptIn(id, context === null ? undefined : realmOf(context), -1, onSigint), -1) };
}

function compilePlain(code, file, strict) {
  const script = new ContextifyScript(strict && code.trim() !== '' ? `'use strict'; void 0;\n${code}` : code, file, strict ? -1 : 0, 0, undefined, false, referrer());
  return { isAsync: false, run: (context, onSigint) => script.runInContext(context, -1, false, onSigint) };
}

/**
 * Compiles one input: { isAsync, run(context, breakOnSigint) }. An async one returns a promise
 * of an array with the result. Throws a Recoverable error if more input is needed.
 */
function compile(input, file, { strict, allowAwait }) {
  const attempt = (code) => {
    const found = allowAwait && code.includes('await') ? compileAsync(code, file, strict) : undefined;
    return found ?? compilePlain(code, file, strict);
  };
  let first;
  if (isObjectLiteral(input) && isValidSyntax(input)) {
    try { return attempt(`(${input.trim()})\n`); } catch (err) { first = err; }
  }
  try { return attempt(input); } catch (err) {
    const shown = first ?? err;
    if (!(shown instanceof Recoverable) && isUnfinished(input, false)) throw new Recoverable(shown);
    throw shown;
  }
}

/** Keeps RegExp.$1 to $9 of the input from one evaluation to the next, whatever the program around the REPL matches. */
class LastMatch {
  #groups = Array(9).fill('');
  // those of the library leave RegExp.$1 alone, so this one comes from a script
  #matcher = compilePlain(`/^${Array(9).fill('([^]*?)').join('\\0\\0\\0')}$/`, 'repl', false).run(null);
  restore() { this.#matcher.test(this.#groups.join('\0\0\0')); }
  save() { this.#groups = this.#groups.map((_, i) => RegExp[`$${i + 1}`]); }
}

/** The import() that does what the static import statements of `code` say. */
function toDynamicImport(code) {
  const tokens = tokenize(code).tokens.filter(({ type }) => type !== 'space' && type !== 'comment');
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].text !== 'import' || ['.', '('].includes(tokens[i + 1]?.text)) continue;
    const names = [];
    let namespace;
    for (i++; i < tokens.length && tokens[i].type !== 'string'; i++) {
      const { text } = tokens[i];
      if (text === '*') { namespace = tokens[i + 2]?.text; i += 2; } else if (text === '{') {
        for (i++; i < tokens.length && tokens[i].text !== '}'; i++) {
          if (tokens[i].text === ',') continue;
          if (tokens[i + 1]?.text === 'as') { names.push(`${tokens[i].text}: ${tokens[i + 2]?.text}`); i += 2; } else names.push(tokens[i].text);
        }
      } else if (text !== ',' && text !== 'from') names.push(`default: ${text}`);
    }
    if (i >= tokens.length) break;
    const source = tokens[i].text.slice(1, -1);
    const target = namespace !== undefined && names.length === 0 ? `const ${namespace} = ` : names.length > 0 ? `const { ${names.join(', ')} } = ` : '';
    out.push(`${target}await import(${JSON.stringify(source)});`);
  }
  return out.join('');
}

/** Rewrites the stack of an error of the input: without the frame of the input itself, which stays where it was awaited, and below. */
function cleanStack(err, lastLine, awaited) {
  const { stack } = err;
  if (typeof stack !== 'string') return;
  if (err.name === 'SyntaxError') {
    let text = stack.replace(/^REPL\d+:\d+\r?\n/, '').replace(/^\s+at\s.*\n?/gm, '');
    if (err.message.includes('Cannot use import statement outside a module')) {
      err.message = `Cannot use import statement inside the Node.js REPL, alternatively use dynamic import: ${toDynamicImport(lastLine)}`;
      text = text.replace(/SyntaxError:.*(\n|$)/, () => `SyntaxError: ${err.message}\n`);
    }
    if (text !== stack) err.stack = text;
    return;
  }
  const lines = stack.split('\n');
  let end = lines.findLastIndex((line) => /^ {4}at (async )?(REPL\d+:-?\d+:\d+|(\S*<anonymous>|Immediate\._onImmediate|Timeout\._onTimeout) \(REPL\d+:-?\d+:\d+\))$/.test(line));
  if (end === -1 && lines.at(-1).startsWith('    at ')) end = lines.length - 1; // the frame of the input was cut off: Node drops the last one then
  else if (end !== -1 && awaited) end++;
  if (end !== -1) err.stack = lines.slice(0, end).join('\n');
}

module.exports = { LastMatch, Recoverable, isValidSyntax, compile, cleanStack };
