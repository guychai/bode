'use strict';
// What the tab key offers at the REPL prompt: commands, modules, files and property names.
const fs = require('fs');
const path = require('path');
const { Module } = require('internal/modules/cjs/loader');
const { isProxy } = require('util/types');
const { tokenize } = require('internal/repl/tokens');
const { builtinLibs, globalBuiltins, resourceName, modulePaths } = require('internal/repl/shared');

const moduleCall = /\b(require|import)\s*\(\s*['"`](([\w@./:-]+\/)?[\w@./:-]*)$/;
const fileCall = /fs(?:\.promises)?\.\s*[a-z][a-zA-Z]+\(\s*["'](.*)/;
const versionedName = /-\d+\.\d+/;
const importExtensions = ['.cjs', '.js', '.json', '.mjs', '.node', '.wasm'];
const legacyMethods = new Set(['__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const words = ('async await break case catch const continue debugger default delete do else export false finally for function if import in instanceof let new null return switch this throw true try ' +
  'typeof var void while with yield').split(' ');
const assignments = new Set('= += -= *= /= %= **= &= |= ^= <<= >>= >>>= &&= ||= ??= ++ --'.split(' '));
/** Words that are no expression by themselves. */
const statementWords = new Set(words.filter((w) => !['async', 'false', 'let', 'null', 'this', 'true'].includes(w)));

function readdir(dir) { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } }

/** Files and folders that could follow `typed` in require() or import(). */
function moduleNames(typed, subdir, isImport) {
  if (typed === '.') return ['./', '../'];
  if (typed === '..') return ['../'];
  const relative = /^\.\.?\//.test(typed);
  const extensions = isImport ? importExtensions : Object.keys(Module._extensions);
  const indexes = [...extensions.map((e) => `index${e}`), 'package.json', ...isImport ? [] : ['index']];
  const names = [];
  for (const base of relative ? [process.cwd()] : isImport ? modulePaths() : [...modulePaths(), ...Module.globalPaths]) {
    const dir = path.resolve(base, subdir);
    for (const entry of readdir(dir)) {
      const { name } = entry;
      if (versionedName.test(name) || name === '.npm') continue; // left there by npm
      if (!entry.isDirectory()) {
        const extension = path.extname(name), stem = name.slice(0, name.length - extension.length);
        if (extensions.includes(extension) && (isImport || !subdir || stem !== 'index')) names.push(subdir + (isImport ? name : stem));
        continue;
      }
      names.push(`${subdir}${name}/`);
      if (isImport && (subdir || path.basename(dir) !== 'node_modules')) continue;
      if (readdir(path.resolve(dir, name)).some((file) => indexes.includes(file.name))) names.push(subdir + name);
    }
  }
  return names;
}

function fileNames(typed) {
  let entries = readdir(typed), start = '';
  if (entries.length === 0) {
    start = path.basename(typed);
    entries = readdir(path.dirname(typed));
  }
  return [entries.map((e) => e.name).filter((name) => name.startsWith(start)), start];
}

/** Names of all own properties that can follow a dot. */
function propertyNames(object) {
  if (!object) return [];
  let isObjectPrototype = false;
  if (Object.getPrototypeOf(object) === null) {
    const constructor = Object.getOwnPropertyDescriptor(object, 'constructor')?.value;
    const proto = constructor && Object.getPrototypeOf(constructor);
    isObjectPrototype = Boolean(proto) && Object.getPrototypeOf(proto) === object;
  }
  return sys.namedKeys(object, true).filter((name) => /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u.test(name) && !(isObjectPrototype && legacyMethods.has(name)));
}

/**
 * The member expression `line` ends with, as { start, links, member }: the base expression is
 * line.slice(start, links[0].start), each link has a `name` or the range of a computed `key`,
 * and `member` is the typed part of the last name, undefined for a plain name. Undefined when
 * there is none, or when evaluating it could have side effects.
 */
function lastExpression(line) {
  const { tokens: all, complete } = tokenize(line);
  if (!complete) return undefined;
  const tokens = all.filter(({ type }) => type !== 'space' && type !== 'comment');
  const isDot = (i) => tokens[i]?.text === '.' || tokens[i]?.text === '?.';
  const endsValue = (i) => {
    const t = tokens[i];
    return t !== undefined && (t.type === 'punctuator' ? /^[)\]}]$/.test(t.text) : t.type !== 'name' || (!statementWords.has(t.text) && t.text !== 'of'));
  };
  const links = [];
  let i = tokens.length - 1, member;
  if (isDot(i)) { links.unshift({ start: tokens[i].start, name: '' }); member = ''; i--; }
  for (; i >= 0; i--) {
    const t = tokens[i];
    if (t.type === 'name' && isDot(i - 1)) {
      if (links.length === 0) member = t.text;
      links.unshift({ start: tokens[i - 1].start, name: t.text });
      i--;
      continue;
    }
    if (t.type !== 'punctuator') {
      if (t.type === 'name' && statementWords.has(t.text)) return undefined;
      if (t.type === 'template' && t.text[0] !== '`') return undefined;
      return endsWithin(tokens, i) ? undefined : { start: t.start, links, member };
    }
    if (t.text !== ']' && t.text !== ')') return undefined;
    let depth = 1, open = i;
    while (depth > 0) {
      if (--open < 0) return undefined;
      const { text, type } = tokens[open];
      if (type !== 'punctuator') continue;
      if (/^[)\]}]$/.test(text)) depth++;
      else if (/^[([{]$/.test(text)) depth--;
      if (text === '(' && endsValue(open - 1)) { // a call; Node lets constructors run
        let callee = open - 1;
        while (isDot(callee - 1)) callee -= 2;
        if (tokens[callee - 1]?.text !== 'new') return undefined;
        if (depth === 0) open = callee - 1;
      }
      if (assignments.has(text)) return undefined;
    }
    if (isDot(open - 1)) return undefined;
    if (t.text === ']' && endsValue(open - 1)) {
      links.unshift({ start: tokens[open].start, key: [tokens[open].end, t.start] });
      i = open;
      continue;
    }
    return endsWithin(tokens, open) ? undefined : { start: tokens[open].start, links, member };
  }
  return undefined;
}

/**
 * Whether the expression from token `i` on, the last one of valid code, is a part of something that Node does not look into: the branch of a condition, the body
 * of an arrow function, a loop or a label, one of a list, or what is awaited or thrown. Neither are names that are declared there completed.
 */
function endsWithin(tokens, i) {
  const before = tokens[i - 1]?.text;
  if (before === ',') return !['let', 'const', 'var'].includes(tokens[0].text);
  return ['let', 'var', 'const', '=>', '?', ':', ')', 'await', 'yield', 'throw', '++', '--'].includes(before);
}

/** The part of `code` that may be completed. As in Node, code that is not whole yet is cut down to its last word, at spaces. */
function lastPart(code) {
  const whole = code.replace(/\??\.$/, '');
  if (whole === '') return undefined;
  if (sys.syntaxState(whole, true) === 0) return code;
  const at = whole.lastIndexOf(' ');
  return at < 0 ? undefined : lastPart(code.slice(at + 1));
}

/** Calls `done` with the value of `source`, undefined if it throws. */
function evaluate(repl, source, done) {
  repl.eval(`try { ${source} } catch {}`, repl.context, resourceName(), (err, value) => done(err ? undefined : value));
}

/** Follows `links` from `object`, but neither into getters nor into proxies. */
function follow(repl, line, object, links, done) {
  if (isProxy(object)) { done(undefined); return; }
  if (links.length === 0 || object === undefined || object === null) { done(object); return; }
  const [link, ...rest] = links;
  const read = (key) => {
    if (key === undefined || typeof Object.getOwnPropertyDescriptor(object, key)?.get === 'function') { done(undefined); return; }
    follow(repl, line, object[key], rest, done);
  };
  if (link.key === undefined) read(link.name);
  else evaluate(repl, line.slice(...link.key), read);
}

/** Names found on `value` and the objects it inherits from, one list for each. */
function memberLists(value) {
  const lists = [];
  try {
    let object = value;
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) object = value.constructor ? value.constructor.prototype : null;
    for (let i = 0; object !== null && i < 6; i++) {
      lists.push(propertyNames(object));
      object = Object.getPrototypeOf(object);
    }
  } catch { /* a proxy may fail */ }
  return lists;
}

function globalLists(repl, typed) {
  const lists = [sys.lexicalNames(repl.useGlobal ? undefined : require('internal/vm').realmOf(repl.context))];
  for (let object = Object.getPrototypeOf(repl.context); object !== null; object = Object.getPrototypeOf(object)) lists.push(propertyNames(object));
  const own = propertyNames(repl.context);
  if (!repl.useGlobal) own.push(...globalBuiltins());
  lists.push(own);
  if (typed !== '') lists.push(words.slice());
  return lists;
}

/** Those starting with `typed`, sorted within each list; an empty string separates lists. */
function select(lists, typed) {
  const lower = typed.toLowerCase(), seen = new Set(['']), out = [];
  for (const list of lists) {
    const fresh = [...new Set(list.filter((name) => !seen.has(name) && name.toLowerCase().startsWith(lower)))].sort();
    if (fresh.length === 0) continue;
    for (const name of fresh) seen.add(name);
    // the closest names come last, next to the prompt
    if (out.length > 0) fresh.push('');
    out.unshift(...fresh);
  }
  return out;
}

/** Completes `line` for `repl`: callback(null, [names, the text they replace]). */
function complete(repl, line, callback) {
  line = line.trimStart();
  let m;
  if ((m = /^\.(\w*)$/.exec(line)) !== null) { callback(null, [select([Object.keys(repl.commands)], m[1]), m[1]]); return; }
  if ((m = moduleCall.exec(line)) !== null) {
    const [, fn, typed, subdir = ''] = m, libs = builtinLibs.list;
    const lists = repl.allowBlockingCompletions ? [moduleNames(typed, subdir, fn === 'import')] : [];
    lists.push(libs, [...builtinLibs.prefixed]);
    callback(null, [select(lists, typed), typed]);
    return;
  }
  if (repl.allowBlockingCompletions && (m = fileCall.exec(line)) !== null) {
    const [names, start] = fileNames(m[1]);
    callback(null, [select([names], ''), start]);
    return;
  }
  if (line === '') { callback(null, [select(globalLists(repl, ''), ''), '']); return; }
  line = lastPart(line) ?? '';
  const found = /[\w.$]$/.test(line) ? lastExpression(line) : undefined;
  if (found === undefined) { callback(null, [[], undefined]); return; }
  const { start, links, member } = found, target = line.slice(start);
  if (member === undefined) { callback(null, [select(globalLists(repl, target), target), target]); return; }
  const last = links.pop();
  evaluate(repl, line.slice(start, links[0]?.start ?? last.start), (base) => {
    follow(repl, line, base, links, (value) => {
      const before = target.slice(0, target.length - member.length);
      const lists = value === undefined || value === null ? [] : memberLists(value).map((list) => list.map((name) => before + name));
      callback(null, [select(lists, target), target]);
    });
  });
}

module.exports = { complete };
