'use strict';
// Glob patterns: *, ?, [sets], {a,b}, ** and extglobs, as path.matchesGlob and fs.glob use them. The rules are those of
// minimatch with Node's settings: a backslash separates like a slash, and nothing can be escaped but by a set.
const path = require('path');
const { validateBoolean, validateInteger, validateObject, validateString, validateStringArray } = require('internal/validators');
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');

// Braces are expanded in the steps of Node's `brace-expansion`, whose limits keep a short pattern from filling the memory.
const MOST = 100_000, LONGEST = 4_000_000;
/** The leftmost `{` that has its `}`, as [before, between, after]. */
function braces(s) {
  const open = [];
  let left = -1, right = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') open.push(i);
    else if (s[i] === '}' && open.length > 0) {
      const from = open.pop();
      if (left === -1 || from < left) { left = from; right = i; }
      if (open.length === 0) break;
    }
  }
  return left === -1 ? undefined : [s.slice(0, left), s.slice(left + 1, right), s.slice(right + 1)];
}
/** Splits at the commas that are not in braces of their own. */
function splitCommas(s) {
  const parts = [''];
  while (s !== '') {
    const m = braces(s);
    const [first, ...more] = (m ? m[0] : s).split(',');
    parts.push(parts.pop() + first, ...more);
    if (!m) break;
    parts.push(`${parts.pop()}{${m[1]}}`);
    s = m[2];
  }
  return parts;
}
function sequence(body, letters) {
  const n = body.split('..'), number = (t) => (letters && !/\d/.test(t) ? t.charCodeAt(0) : parseInt(t, 10));
  const from = number(n[0]), to = number(n[1]), width = Math.max(n[0].length, n[1].length), padded = n.some((t) => /^-?0\d/.test(t));
  const step = (n.length === 3 ? Math.max(Math.abs(number(n[2])), 1) : 1) * (to < from ? -1 : 1), out = [];
  for (let i = from, length = 0; (step > 0 ? i <= to : i >= to) && out.length < MOST; i += step) {
    let t = letters ? String.fromCharCode(i).replace('\\', '') : `${i}`;
    if (!letters && padded) t = i < 0 ? `-${t.slice(1).padStart(width - 1, '0')}` : t.padStart(width, '0');
    if ((length += t.length) > LONGEST) break;
    out.push(t);
  }
  return out;
}
function join(starts, between, ends, noEmpty) {
  const out = [];
  let length = 0;
  for (const a of starts) for (const b of ends) {
    if (out.length >= MOST) return out;
    const all = a + between + b;
    if (noEmpty && all === '') continue;
    if (length + all.length > LONGEST) return out;
    out.push(all);
    length += all.length;
  }
  return out;
}
// what a backslash protects stands as half of a character meanwhile: such halves are in no text but in broken ones
const PROTECTED = '\\{},.', stand = (i) => String.fromCharCode(0xdbfb + i);
function expandParts(s, top) {
  let out = [''], noEmpty = false, first = true;
  for (;;) {
    const m = braces(s);
    if (!m) return join(out, s, [''], noEmpty);
    const [before, body, after] = m, last = after === '';
    let between = before, values = [''];
    if (before.endsWith('$')) { between += `{${body}}`; first = false; } else {
      const letters = /^[a-zA-Z]\.\.[a-zA-Z](?:\.\.-?\d+)?$/.test(body), isSequence = letters || /^-?\d+\.\.-?\d+(?:\.\.-?\d+)?$/.test(body);
      if (!isSequence && !body.includes(',')) {
        // a list may still begin before the next `}`
        if (!after.split(/[\n\r\u2028\u2029]/).some((line) => { const comma = line.search(/,(?!,)/); return comma !== -1 && comma < line.lastIndexOf('}'); })) return join(out, s, [''], noEmpty);
        s = `${before}{${body}${stand(2)}${after}`;
        top = true;
        continue;
      }
      if (first) { noEmpty = top && !isSequence; first = false; }
      if (isSequence) values = sequence(body, letters);
      else {
        let parts = splitCommas(body);
        if (parts.length === 1) parts = expandParts(parts[0], false).map((p) => `{${p}}`);
        if (parts.length === 1) between += parts[0];
        else {
          const skipEmpty = noEmpty && last && before === '' && out.every((o) => o === '');
          let length = 0;
          values = [];
          fill: for (const p of parts) for (const v of expandParts(p, false)) {
            if (skipEmpty && v === '') continue;
            if (values.length >= MOST || length + v.length > LONGEST) break fill;
            values.push(v);
            length += v.length;
          }
        }
      }
    }
    out = join(out, between, values, noEmpty && last);
    if (last) return out;
    s = after;
  }
}
function expandBraces(pattern) {
  if (pattern.length > 65536) throw new TypeError('pattern is too long');
  if (!/\{(?:(?!\{).)*\}/.test(pattern)) return [pattern];
  if (pattern.startsWith('{}')) pattern = `\\{\\}${pattern.slice(2)}`;
  return expandParts(pattern.replace(/\\([\\{},.])/g, (_, c) => stand(PROTECTED.indexOf(c))), true).map((p) => p.replace(/[\udbfb-\udbff](?![\udc00-\udfff])/g, (c) => PROTECTED[c.charCodeAt(0) - 0xdbfb]));
}

const escaped = (c) => c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&');
// Named classes in sets; those that say what is not in them are kept apart.
const classes = {
  __proto__: null, alnum: '\\p{L}\\p{Nl}\\p{Nd}', alpha: '\\p{L}\\p{Nl}', ascii: '\\x00-\\x7f', blank: '\\p{Zs}\\t', cntrl: '\\p{Cc}', digit: '\\p{Nd}', lower: '\\p{Ll}',
  punct: '\\p{P}', space: '\\p{Z}\\t\\r\\n\\v\\f', upper: '\\p{Lu}', word: '\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}', xdigit: 'A-Fa-f0-9',
};
const absent = { __proto__: null, graph: '\\p{Z}\\p{C}', print: '\\p{C}' };
const nothing = '(?!)';
/** The set that starts at the `[` at `at`: its source, where it ends, and what kind it is; undefined if nothing closes it. */
function setSource(seg, at) {
  const inSet = (c) => c.replace(/[[\]\\^-]/, '\\$&');
  let i = at + 1, yes = '', no = '', from, count = 0, unicode = false;
  const negated = seg[i] === '!' || seg[i] === '^';
  if (negated) i++;
  for (const start = i; ;) {
    if (i >= seg.length) return undefined;
    if (seg[i] === ']' && i > start) break;
    const named = /^\[:([a-z]+):\]/.exec(seg.slice(i, i + 12))?.[1];
    if (named !== undefined && (named in classes || named in absent)) {
      if (from !== undefined) return { source: nothing, end: seg.length, magic: true, unicode };
      if (named in classes) yes += classes[named]; else no += absent[named];
      unicode ||= named !== 'ascii' && named !== 'xdigit';
      count += 2;
      i += named.length + 4;
      continue;
    }
    const c = seg[i++];
    if (from !== undefined) {
      // a range the wrong way round holds nothing
      if (c === from) { yes += inSet(c); count++; } else if (c > from) { yes += `${inSet(from)}-${inSet(c)}`; count += 2; }
      from = undefined;
    } else if (seg[i] === '-' && seg[i + 1] !== ']') { from = c; i++; } else { yes += inSet(c); count++; }
  }
  if (count === 0) return { source: nothing, end: seg.length, magic: true, unicode };
  if (count === 1 && !negated) return { source: escaped(yes.at(-1)), end: i, magic: false, unicode };
  const sources = [];
  if (yes !== '') sources.push(`[${negated ? '^' : ''}${yes}]`);
  if (no !== '') sources.push(`[${negated ? '' : '^'}${no}]`);
  return { source: sources.length === 2 ? `(?:${sources.join('|')})` : sources[0], end: i, magic: true, unicode };
}
/**
 * Takes the extglobs of a segment apart: a list of texts and of { type, alternatives, text }, whose alternatives are such lists.
 * Within one, the list of alternatives ends at `)`; without that, undefined.
 */
function parseExtglobs(seg, at = 0, inside = false) {
  const alternatives = [];
  let list = [], text = '', set = -1;
  const flush = () => { if (text !== '') list.push(text); text = ''; };
  for (let i = at; i < seg.length; i++) {
    const c = seg[i];
    if (set !== -1) { if (c === ']' && i > set + 1 && !(i === set + 2 && '!^'.includes(seg[set + 1]))) set = -1; text += c; continue; }
    if (c === '[') { set = i; text += c; continue; }
    if ('?*+@!'.includes(c) && seg[i + 1] === '(') {
      const inner = parseExtglobs(seg, i + 2, true);
      // what is not closed is a text to its end
      if (inner === undefined) { if (inside) return undefined; text += seg.slice(i); flush(); return { list }; }
      flush();
      list.push({ type: c, alternatives: inner.alternatives, text: seg.slice(i, inner.end + 1) });
      i = inner.end;
      continue;
    }
    if (inside && (c === '|' || c === ')')) {
      flush();
      alternatives.push(list);
      list = [];
      if (c === ')') return { alternatives, end: i };
      continue;
    }
    text += c;
  }
  if (inside) return undefined;
  flush();
  return { list };
}
/** Makes the source of a regular expression from such lists; `found` learns whether there is anything but plain text, and whether it needs the flag `u`. */
function textSource(text, whole, found) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '*') {
      while (text[i + 1] === '*') i++;
      out += whole && /^\*+$/.test(text) ? '[^/]+?' : '[^/]*?';
      found.magic = true;
    } else if (c === '?') { out += '[^/]'; found.magic = true; } else if (c === '[') {
      const set = setSource(text, i);
      if (set === undefined) { out += '\\['; continue; }
      out += set.source;
      found.magic ||= set.magic;
      found.unicode ||= set.unicode;
      i = set.end;
    } else out += escaped(c);
  }
  return out;
}
const noDot = '(?!\\.)', noTraversal = '(?!^\\.\\.?$)';
/** `start` and `end` tell whether the list is at the start and at the end of the segment, `rest` is what follows it, and `negated` whether it is within `!(…)`. */
function listSource(list, { start, end, dot, rest, negated }, found) {
  const whole = start && end && list.every((part) => typeof part === 'string');
  let out = '', first = start;
  list.forEach((part, k) => {
    if (typeof part === 'string') { out += textSource(part, whole, found); first = false; return; }
    out += extglobSource(part, { start: first, end: end && k === list.length - 1, dot, rest: [...list.slice(k + 1), ...rest] }, found);
    first &&= part.type === '!';
  });
  if (start && typeof list[0] === 'string' && list[0] !== '.' && list[0] !== '..') {
    const wild = (at) => out[at] === '[' || out[at] === '.';
    if (!dot && wild(0)) out = noDot + out;
    else if (wild(0) || (out.startsWith('\\.') && wild(2)) || (out.startsWith('\\.\\.') && wild(4))) out = noTraversal + out;
  }
  return negated ? `${out}$` : out;
}
function extglobSource({ type, alternatives, text }, { start, end, dot, rest }, found) {
  const none = alternatives.length === 1 && alternatives[0].length === 0;
  const body = (dots) => {
    const sources = type === '!' ? alternatives.map((a) => listSource([...a, ...rest], { start, end: true, dot: dots, rest: [], negated: true }, found)) : alternatives.map((a) => listSource(a, { start, end, dot: dots, rest }, found));
    return (start && end ? sources.filter((s) => s !== '') : sources).join('|');
  };
  if (type === '!') {
    found.magic = true;
    return none ? `${start && !dot ? noDot : ''}[^/]+?` : `(?:(?!(?:${body(dot)}))${start && !dot ? noDot : ''}[^/]*?)`;
  }
  const once = body(dot);
  if (start && end && once === '') return text.replace(/[^]/g, escaped);
  found.magic = true;
  if (type === '@' || type === '?') return `(?:${once})${type === '?' ? '?' : ''}`;
  // only the first of several must not start with a dot
  const more = dot ? once : body(true);
  return more === once ? `(?:${once})${type}` : `(?:(?:${once})(?:${more})*?)${type === '*' ? '?' : ''}`;
}
/** A segment of a pattern: '**', a text that is to be the same, or a regular expression. */
function compileSegment(seg, dot) {
  if (seg === '**' || !/[*?[(]/.test(seg)) return seg;
  const found = { magic: false, unicode: false };
  const source = listSource(parseExtglobs(seg).list, { start: true, end: true, dot, rest: [] }, found);
  if (!found.magic) return source.replace(/\\([^])/g, '$1');
  return new RegExp(`^${source}$`, (process.platform === 'darwin' ? 'i' : '') + (found.unicode ? 'u' : ''));
}
const matchSegment = (m, name) => (typeof m === 'string' ? m === name : m.test(name));

/** Takes out of a list of names what leads nowhere: '.', nothing between two slashes, and `a/..`. */
function tidy(names) {
  for (let again = true; again;) {
    again = false;
    for (let i = names[0] === '' && names[1] === '' ? 2 : 1; i < names.length - 1; i++) if (names[i] === '.' || names[i] === '') names.splice(i--, 1);
    if (names.length === 2 && names[0] === '.' && (names[1] === '.' || names[1] === '')) names.pop();
    for (let i = 1; i < names.length; i++) {
      if (names[i] !== '..' || ['', '.', '..', '**'].includes(names[i - 1])) continue;
      names.splice(i - 1, 2, ...(i === 1 && names[i + 1] === '**' ? ['.'] : []));
      if (names.length === 0) names.push('');
      again = true;
      i = Math.max(i - 2, 0);
    }
  }
  return names;
}
/** The names in a path; two slashes at the start count as two on Windows. */
const split = (p, windows) => (windows && /^\/\/[^/]/.test(p) ? ['', ...p.split(/\/+/)] : p.split(/\/+/));
const isDrive = (name) => /^[a-z]:$/i.test(name);
/** The alternatives of a pattern, each a list of parts; '' at the start stands for the root, at the end for folders only. */
function compile(pattern, { dot = false, windows = false } = {}) {
  const text = pattern.replaceAll('\\', '/'), out = [], seen = new Set();
  const queue = [...new Set(expandBraces(text))].filter((p) => p !== '' || text === '').map((p) => split(p, windows));
  for (let names of queue) {
    names = names.filter((s, i) => s !== '**' || names[i - 1] !== '**');
    // the folder above any folder is among them, or the one above the first
    const up = names.findIndex((s, i) => s === '**' && names[i + 1] === '..' && names.slice(i + 2, i + 4).filter((n) => n !== '' && n !== '.' && n !== '..').length === 2);
    if (up !== -1) { queue.push(names.toSpliced(up, 1), names.toSpliced(up + 1, 1)); continue; }
    tidy(names);
    const key = names.join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(names.map((s) => compileSegment(s, dot)));
  }
  return out;
}

function matches(parts, names, dot) {
  const hidden = (name) => (dot ? name === '.' || name === '..' : name[0] === '.');
  const failed = new Set();
  const from = (i, j) => {
    const start = i * (names.length + 1) + j;
    if (failed.has(start)) return false;
    failed.add(start);
    for (; i < parts.length; i++, j++) {
      if (parts[i] === '**') {
        if (i === parts.length - 1) return j < names.length && !names.slice(j).some(hidden);
        for (; j < names.length; j++) { if (from(i + 1, j)) return true; if (hidden(names[j])) return false; }
        return false;
      }
      if (j >= names.length || !matchSegment(parts[i], names[j])) return false;
    }
    return j === names.length || (j === names.length - 1 && names[j] === '');
  };
  return from(0, 0);
}
const namesOf = (p, windows) => tidy(split(windows ? p.replaceAll('\\', '/') : p, windows));
/** Whether paths match a pattern; with `dot` its wildcards take a leading dot too. */
function createMatcher(pattern, dot = false) {
  const alternatives = compile(pattern, { dot });
  return (p) => { const names = namesOf(p); return alternatives.some((parts) => matches(parts, names, dot)); };
}
function matchGlobPattern(p, pattern, windows) {
  validateString(p, 'path');
  validateString(pattern, 'pattern');
  const names = namesOf(p, windows);
  return compile(pattern, { windows }).some((parts) => {
    if (windows && isDrive(names[0]) && isDrive(parts[0]) && names[0].toLowerCase() === parts[0].toLowerCase()) parts[0] = names[0];
    return matches(parts, names, false);
  });
}

/** What a search finds out about paths, once each. Paths that cannot be read are taken for missing or empty. */
const lookups = {
  list: ['readdir', { __proto__: null, withFileTypes: true }, []], lstat: ['lstat', undefined, null], stat: ['stat', undefined, null], realpath: ['realpath', undefined, null],
};
/**
 * The search itself: a generator that yields ['found', result] and questions [lookup, path], whose answers it is resumed
 * with, so that callers decide whether to wait for the file system; with `whole`, entries name their folders in full. Like Node, it goes through the last directory first.
 */
function search(patterns, options, whole) {
  const { DirentFromStats } = require('internal/fs_utils');
  if (options !== undefined) validateObject(options, 'options');
  const { cwd, exclude, followSymlinks, maxDepth, withFileTypes } = options ?? {};
  const base = require('internal/url').toPathIfFileURL(cwd) ?? '.';
  if (followSymlinks != null) validateBoolean(followSymlinks, 'options.followSymlinks');
  const limited = maxDepth != null && maxDepth !== Infinity;
  if (limited) validateInteger(maxDepth, 'options.maxDepth', 0);
  if (exclude != null) {
    if (Array.isArray(exclude)) exclude.forEach((e, i) => { if (typeof e !== 'string') throw new ERR_INVALID_ARG_TYPE(`options.exclude[${i}]`, 'string', e); });
    else if (typeof exclude !== 'function') throw new ERR_INVALID_ARG_TYPE('options.exclude', ['string[]', 'function'], exclude);
  }
  if (typeof patterns === 'object') validateStringArray(patterns, 'patterns'); else { validateString(patterns, 'patterns'); patterns = [patterns]; }

  const root = path.resolve(base);
  const excluded = Array.isArray(exclude) ? exclude.flatMap((e) => compile(path.resolve(root, e))) : [];
  const matchesExcluded = (full) => { const names = excluded.length > 0 && namesOf(full); return excluded.some((parts) => matches(parts, names, false)); };
  const refuses = (dirent, name) => typeof exclude === 'function' && exclude(withFileTypes ? dirent : name);
  /** Whether a folder is left out with all that it holds, though it may be a result itself, as with `a/**`. */
  const isClosed = (full) => matchesExcluded(full) || matchesExcluded(`${full}/`);
  const depthOf = (full) => { const rel = path.relative(root, full); return rel === '' ? 0 : rel.split('/').length; };
  const holdsRoot = (dir) => root !== dir && root.startsWith(dir === '/' ? dir : `${dir}/`);
  const found = new Set(), known = new Map();
  const nameIn = (dir, name) => (dir === '' || dir === '.' ? name : dir.endsWith('/') ? dir + name : `${dir}/${name}`);
  function* ask(what, of) {
    const key = `${what}\0${of}`;
    let answer = known.get(key);
    if (answer === undefined) known.set(key, answer = yield [what, of]);
    return answer;
  }
  function* direntOf(full, shown = full) { const st = yield* ask('lstat', full); return st && new DirentFromStats(path.basename(shown), st, path.dirname(shown)); }
  const leadsToFolder = function* (full) { return (yield* ask('stat', full))?.isDirectory() ?? false; };
  function* isDir(full, dirent) { return dirent.isDirectory() || (Boolean(followSymlinks) && dirent.isSymbolicLink() && (yield* leadsToFolder(full))); }
  function* add(rel, full, dirent) {
    if (rel === '') rel = '.';
    if (found.has(rel) || (limited && depthOf(full) > maxDepth) || matchesExcluded(full)) return;
    found.add(rel);
    if (withFileTypes && (dirent === undefined || rel === '.' || (!whole && base !== root))) dirent = yield* direntOf(full, whole ? full : path.isAbsolute(rel) ? rel : path.join(base, rel));
    yield ['found', withFileTypes ? dirent : rel];
  }
  /** Matches what follows from part `i` on in one directory; `later` gets the directories to go on with. */
  function* visit({ parts, i, dir, rel, dirent, reals }, seen, later) {
    const key = `${i}\0${dir}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (i === parts.length) { if (dirent !== undefined || (yield* ask('lstat', dir)) !== null) yield* add(rel, dir, dirent); return; }
    const part = parts[i], last = i === parts.length - 1;
    if (part === '**') yield* visit({ parts, i: i + 1, dir, rel, dirent, reals }, seen, later);
    if (limited && depthOf(dir) >= maxDepth && !(last && typeof part === 'string' && part !== '**') && !(parts.absolute && holdsRoot(dir))) return;
    if (followSymlinks && !(i === 0 && (part === '.' || part === '..'))) {
      const real = yield* ask('realpath', dir);
      if (real !== null) { if (reals.includes(real)) return; reals = [...reals, real]; }
    }
    if (part === '**') {
      for (const d of yield* ask('list', dir)) {
        if (d.name[0] === '.') continue;
        const full = path.join(dir, d.name), name = nameIn(rel, d.name);
        if (refuses(d, d.name)) continue;
        if (yield* isDir(full, d)) { if (!isClosed(full) && !refuses(d, name)) later.push({ parts, i, dir: full, rel: name, dirent: d, reals }); } else if (last && !parts.directories) yield* add(name, full, d);
      }
      return;
    }
    if (typeof part === 'string') {
      const full = path.join(dir, part), name = part === '..' && rel === '' ? '../' : part === '..' || part === '.' ? path.join(rel, part) : nameIn(rel, part);
      if ((yield* ask('lstat', full)) === null) return;
      const ends = last || (i === parts.length - 2 && (parts[i + 1] === '**' || parts[i + 1] === '.') && !(yield* leadsToFolder(full))); // `file/**` finds the file
      if ((!ends || parts.directories) && !(yield* leadsToFolder(full))) return;
      if (ends && !parts.directories) { yield* add(name, full); return; }
      if (isClosed(full) || refuses(withFileTypes ? yield* direntOf(full) : undefined, name)) return;
      later.push({ parts, i: i + 1, dir: full, rel: name, reals });
      return;
    }
    for (const d of yield* ask('list', dir)) {
      if (!matchSegment(part, d.name)) continue;
      const full = path.join(dir, d.name);
      const name = nameIn(rel, d.name);
      if (last && !parts.directories) { yield* add(name, full, d); continue; }
      if (!(yield* isDir(full, d)) || isClosed(full) || refuses(d, name)) continue;
      if (last) yield* add(name, full, d); else later.push({ parts, i: i + 1, dir: full, rel: name, dirent: d, reals });
    }
  }
  return (function* () {
    for (const p of patterns) for (const parts of compile(p)) {
      // Node finds neither the folder where the search starts nor just the one above it
      if (parts.length === 1 && ['', '.', '..'].includes(parts[0])) continue;
      if (parts.at(-1) === '.' && parts.at(-2) === '**' && parts[0] !== '.') continue;
      const absolute = parts[0] === '', seen = new Set(), directories = parts.at(-1) === '' && parts.length > (absolute ? 2 : 1);
      const queue = [{ parts: Object.assign(parts.slice(absolute ? 1 : 0, parts.at(-1) === '' ? -1 : undefined), { absolute, directories }), i: 0, dir: absolute ? '/' : root, rel: absolute ? '/' : '', reals: [] }];
      while (queue.length > 0) yield* visit(queue.pop(), seen, queue);
    }
  })();
}

function globSync(patterns, options) {
  const fs = require('fs'), found = [], steps = search(patterns, options, false);
  for (let s = steps.next(); !s.done;) {
    const [what, value] = s.value;
    if (what === 'found') { found.push(value); s = steps.next(); continue; }
    const [name, args, none] = lookups[what];
    let answer;
    try { answer = fs[`${name}Sync`](value, args); } catch { answer = none; }
    s = steps.next(answer);
  }
  return found;
}
/** The results one by one, without blocking. */
function glob(patterns, options) {
  const fs = require('fs/promises'), steps = search(patterns, options, true);
  return (async function* () {
    for (let s = steps.next(); !s.done;) {
      const [what, value] = s.value;
      if (what === 'found') { yield value; s = steps.next(); continue; }
      const [name, args, none] = lookups[what];
      s = steps.next(await fs[name](value, args).catch(() => none));
    }
  })();
}
module.exports = { createMatcher, matchGlobPattern, globSync, glob };
