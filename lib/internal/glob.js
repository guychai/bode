'use strict';
// Glob patterns: *, ?, [sets], {a,b}, ** and extglobs, as path.matchesGlob and fs.glob use them.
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
const classes = {
  '[:alnum:]': '\\p{L}\\p{Nl}\\p{Nd}', '[:alpha:]': '\\p{L}\\p{Nl}', '[:ascii:]': '\\x00-\\x7f', '[:blank:]': '\\p{Zs}\\t', '[:cntrl:]': '\\p{Cc}', '[:digit:]': '\\p{Nd}',
  '[:lower:]': '\\p{Ll}', '[:print:]': '\\P{C}', '[:graph:]': '\\P{Z}\\P{C}', '[:punct:]': '\\p{P}', '[:space:]': '\\p{Z}\\t\\r\\n\\v\\f', '[:upper:]': '\\p{Lu}', '[:word:]': '\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}', '[:xdigit:]': 'A-Fa-f0-9',
};
const escapeRegExp = (c) => c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&');
/** The set at `[`: its source and where it ends, or undefined where that is no set. */
function readSet(seg, at) {
  let only; // the character, where the set has but one
  const quote = (c) => c.replace(/[[\]\\^-]/g, '\\$&');
  let i = at + 1, out = '', start = '', literal = false;
  const not = seg[i] === '!' || seg[i] === '^';
  if (not) i++;
  for (let any = false; i < seg.length; any = true) {
    let c = seg[i];
    if (c === ']' && any) return [out === '' ? '(?!)' : only !== undefined && !not ? escapeRegExp(only) : `[${not ? '^' : ''}${out}]`, i];
    if (c === '\\' && i + 1 < seg.length) { c = seg[++i]; literal = true; }
    const name = c === '[' && !literal ? /^\[:[a-z]+:\]/.exec(seg.slice(i, i + 12))?.[0] : undefined;
    literal = false;
    if (name !== undefined && classes[name] !== undefined) {
      if (start !== '') return ['(?!)', seg.length - 1]; // a range that ends in a class matches nothing
      out += classes[name];
      only = undefined;
      i += name.length;
      continue;
    }
    if (start !== '') { only = undefined; if (c >= start) out += `${quote(start)}-${quote(c)}`; start = ''; i++; continue; }
    if (seg[i + 1] === '-' && seg[i + 2] !== ']') { start = c; i += 2; continue; }
    only = out === '' ? c : undefined;
    out += quote(c);
    i++;
  }
}
const notHidden = (dot) => (dot ? '(?!\\.\\.?$)' : '(?!\\.)');
/** One path segment, or a part of one, as a regular expression source. At the `start` of a segment, wildcards leave out hidden names. */
function segmentSource(seg, start, dot) {
  const source = sourceOf(seg, start, dot);
  return start && source[0] === '[' ? notHidden(dot) + source : source;
}
function sourceOf(seg, start, dot) {
  let out = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if ('?*+@!'.includes(c) && seg[i + 1] === '(') {
      let depth = 0, j = i + 1;
      for (; j < seg.length; j++) { if (seg[j] === '(') depth++; else if (seg[j] === ')' && --depth === 0) break; }
      if (j < seg.length) {
        const alts = [];
        let d = 0, from = i + 2;
        for (let k = i + 2; k < j; k++) { if (seg[k] === '(') d++; else if (seg[k] === ')') d--; else if (seg[k] === '|' && d === 0) { alts.push(seg.slice(from, k)); from = k + 1; } }
        alts.push(seg.slice(from, j));
        const first = start && i === 0, read = (from) => alts.map((a) => segmentSource(a, from, dot)).join('|');
        const group = read(first), later = first && (c === '*' || c === '+') ? read(false) : group;
        if (c === '!') out += (first ? notHidden(dot) : '') + (group === '' ? '[^/]+?' : `(?:(?!(?:${read(false)})${segmentSource(seg.slice(j + 1), false, dot)}$)[^/]*?)`);
        else if (later !== group) out += `(?:(?:${group})(?:${later})*?)${c === '*' ? '?' : ''}`; // only the first must not begin with a dot
        else out += `(?:${group})${c === '@' ? '' : c}`;
        i = j;
        continue;
      }
    }
    if (c === '*') { while (seg[i + 1] === '*' && seg[i + 2] !== '(') i++; out += '[^/]*?'; } else if (c === '?') out += '[^/]';
    else if (c === '[') {
      const set = readSet(seg, i);
      if (set === undefined) { out += '\\['; continue; }
      out += set[0];
      i = set[1];
    } else if (c === '\\' && i + 1 < seg.length) out += escapeRegExp(seg[++i]);
    else out += escapeRegExp(c);
  }
  return out;
}
const isMagic = (seg) => /[*?[\]{}()!+@\\]/.test(seg);
function compileSegment(seg, dot) {
  if (seg === '**') return '**';
  if (!isMagic(seg)) return seg;
  const source = segmentSource(seg, true, dot);
  return new RegExp(`^(?=[^])${source}$`, /\\[pP]\{/.test(source) ? 'u' : '');
}
const matchSegment = (m, name) => (typeof m === 'string' ? m === name : m.test(name));
/** The alternatives of a pattern, each a list of parts; a trailing slash is kept as `directories`. */
const compile = (pattern, dot = false) => expandBraces(pattern.replaceAll('\\', '/')).map((p) => {
  const parts = p.split('/').filter((s, i) => s !== '' || i === 0).map((s) => compileSegment(s, dot));
  parts.directories = parts.length > 1 && p.endsWith('/');
  return parts;
});

const isHidden = (name, dot) => (dot ? name === '.' || name === '..' : name?.[0] === '.');
function matchParts(parts, names, i = 0, j = 0, dot = false, failed = new Set()) {
  for (; i < parts.length; i++, j++) {
    if (parts[i] === '**') {
      if (i === parts.length - 1) return names.slice(j).every((n) => !isHidden(n, dot));
      for (let k = j; k <= names.length; k++) {
        const place = i * (names.length + 1) + k;
        if (failed.has(place)) return false; // from there on all has been tried
        if (matchParts(parts, names, i + 1, k, dot, failed)) return true;
        failed.add(place);
        if (isHidden(names[k], dot)) return false;
      }
      return false;
    }
    if (j >= names.length || !matchSegment(parts[i], names[j])) return false;
  }
  return j === names.length;
}
/** The parts of a path or a pattern, without those that change nothing; an empty one at the end stands for a slash there. */
function partsOf(text, windows, isPattern) {
  const all = text.split(/\/+/), out = [];
  if (windows && /^\/\/[^/]/.test(text)) all.unshift('');
  all.forEach((part, i) => {
    if (i > 0 && i < all.length - 1 && (part === '.' || (part === '' && !(i === 1 && all[0] === '')))) return;
    const before = out.at(-1);
    if (part === '..' && before && before !== '.' && before !== '..' && before !== '**' && !(!isPattern && windows && /^[a-z]:$/i.test(before))) {
      out.pop();
      if (isPattern && out.length === 0 && all[i + 1] === '**') out.push('.');
    } else out.push(part);
  });
  if (out.length === 2 && out[0] === '.' && (out[1] === '.' || out[1] === '')) out.pop();
  return out.length === 0 ? [''] : out;
}
/** Whether paths match a pattern; with `dot` its wildcards take a leading dot too. A backslash in a pattern is a slash, as in Node. */
function createMatcher(pattern, dot = false, windows = false) {
  if (pattern === '') return (p) => p === '';
  const alternatives = [...new Set(expandBraces(pattern.replaceAll('\\', '/')))].map((p) => partsOf(p, windows, true).map((s) => compileSegment(s, dot)));
  return (p) => {
    const names = partsOf(windows ? p.replaceAll('\\', '/') : p, windows, false), n = names.length;
    return alternatives.some((parts) => {
      const failed = new Set(); // where a `**` was tried already
      const from = (i, j) => {
        for (; i < parts.length; i++, j++) {
          if (parts[i] === '**') {
            if (i === parts.length - 1) return j < n && names.slice(j).every((name) => !isHidden(name, dot));
            for (let k = j; k < n; k++) {
              const place = i * n + k;
              if (failed.has(place)) return false;
              if (from(i + 1, k)) return true;
              failed.add(place);
              if (isHidden(names[k], dot)) return false;
            }
            return false;
          }
          if (j >= n || !matchSegment(parts[i], names[j])) return false;
        }
        return j === n || (j === n - 1 && names[j] === '');
      };
      return from(0, 0);
    });
  };
}
const matchers = new Map();
function matchGlobPattern(p, pattern, windows) {
  validateString(p, 'path');
  validateString(pattern, 'pattern');
  const key = `${windows ? 'w' : 'p'}${pattern}`;
  let matcher = matchers.get(key);
  if (matcher === undefined) {
    matchers.set(key, matcher = createMatcher(pattern, false, windows));
    if (matchers.size > 100) matchers.delete(matchers.keys().next().value);
  }
  return matcher(p);
}

/** What a search finds out about paths, once each. Paths that cannot be read are taken for missing or empty. */
const lookups = {
  list: ['readdir', { __proto__: null, withFileTypes: true }, []], lstat: ['lstat', undefined, null], stat: ['stat', undefined, null], realpath: ['realpath', undefined, null],
};
/**
 * The search itself: a generator that yields ['found', result] and questions [lookup, path], whose answers it is resumed
 * with, so that callers decide whether to wait for the file system. Like Node, it goes through the last directory first.
 */
function search(patterns, options) {
  const { DirentFromStats } = require('internal/fs_utils');
  if (options !== undefined) validateObject(options, 'options');
  const { cwd, exclude, followSymlinks, maxDepth, withFileTypes } = options ?? {};
  const base = require('internal/url').toPathIfFileURL(cwd) ?? '.', root = path.resolve(base);
  if (followSymlinks != null) validateBoolean(followSymlinks, 'options.followSymlinks');
  const limited = maxDepth != null && maxDepth !== Infinity;
  if (limited) validateInteger(maxDepth, 'options.maxDepth', 0);
  if (exclude != null) {
    if (Array.isArray(exclude)) exclude.forEach((e, i) => { if (typeof e !== 'string') throw new ERR_INVALID_ARG_TYPE(`options.exclude[${i}]`, 'string', e); });
    else if (typeof exclude !== 'function') throw new ERR_INVALID_ARG_TYPE('options.exclude', ['string[]', 'function'], exclude);
  }
  if (typeof patterns === 'object') validateStringArray(patterns, 'patterns'); else { validateString(patterns, 'patterns'); patterns = [patterns]; }

  const excluded = Array.isArray(exclude) ? exclude.flatMap((e) => compile(path.resolve(root, e))) : [];
  function isExcluded(full, dirent, rel) {
    if (typeof exclude === 'function') return exclude(withFileTypes ? dirent : rel ?? dirent.name);
    const names = full.split('/').filter((s, i) => s !== '' || i === 0);
    return excluded.some((parts) => matchParts(parts, names) || (parts.at(-1) === '**' && matchParts(parts.slice(0, -1), names)));
  }
  const depthOf = (full) => { const rel = path.relative(root, full); return rel === '' ? 0 : rel.split('/').length; };
  const holdsRoot = (dir) => root !== dir && root.startsWith(dir === '/' ? dir : `${dir}/`);
  const found = new Set(), known = new Map();
  const nameIn = (dir, name) => (dir === '' || dir === '.' ? name : dir === '/' ? `/${name}` : `${dir}/${name}`);
  function* ask(what, of) {
    const key = `${what}\0${of}`;
    let answer = known.get(key);
    if (answer === undefined) known.set(key, answer = yield [what, of]);
    return answer;
  }
  function* direntOf(full, shown = full) { const st = yield* ask('lstat', full); return st && new DirentFromStats(path.basename(shown), st, path.dirname(shown)); }
  function* isDir(full, dirent) { return dirent.isDirectory() || (dirent.isSymbolicLink() && ((yield* ask('stat', full))?.isDirectory() ?? false)); }
  function* add(rel, full, dirent) {
    if (rel === '') rel = '.';
    if (found.has(rel) || (limited && depthOf(full) > maxDepth)) return;
    found.add(rel);
    if (withFileTypes && (dirent === undefined || base !== root)) dirent = yield* direntOf(full, path.isAbsolute(rel) ? rel : path.join(base, rel));
    yield ['found', withFileTypes ? dirent : rel];
  }
  /** Matches what follows from part `i` on in one directory; `later` gets the directories to go on with. */
  function* visit({ parts, i, dir, rel, dirent, reals }, seen, later) {
    const key = `${i}\0${dir}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (i === parts.length) { if ((yield* ask('lstat', dir)) !== null) yield* add(rel, dir, dirent); return; }
    const part = parts[i], last = i === parts.length - 1;
    if (part === '**') yield* visit({ parts, i: i + 1, dir, rel, dirent, reals }, seen, later);
    if (limited && depthOf(dir) >= maxDepth && !(last && typeof part === 'string' && part !== '**') && !(parts.absolute && holdsRoot(dir))) return;
    if (followSymlinks) {
      const real = yield* ask('realpath', dir);
      if (real !== null) { if (reals.includes(real)) return; reals = [...reals, real]; }
    }
    if (part === '**') {
      for (const d of yield* ask('list', dir)) {
        if (d.name[0] === '.') continue;
        const full = path.join(dir, d.name), name = nameIn(rel, d.name);
        if (isExcluded(full, d)) continue;
        if (d.isDirectory() || (followSymlinks && (yield* isDir(full, d)))) later.push({ parts, i, dir: full, rel: name, dirent: d, reals });
        else if (last) { if (!parts.directories) yield* add(name, full, d); } else if (d.isSymbolicLink() && matchSegment(parts[i + 1], d.name) && (yield* isDir(full, d))) later.push({ parts, i: i + 2, dir: full, rel: name, dirent: d, reals });
      }
      return;
    }
    if (typeof part === 'string') {
      const full = path.join(dir, part), name = part === '..' || part === '.' ? path.join(rel, part) : nameIn(rel, part);
      if ((yield* ask('lstat', full)) === null || ((!last || parts.directories) && !(yield* ask('stat', full))?.isDirectory())) return;
      if (isExcluded(full, withFileTypes ? yield* direntOf(full) : undefined, name)) return;
      later.push({ parts, i: i + 1, dir: full, rel: name, reals });
      return;
    }
    for (const d of yield* ask('list', dir)) {
      if (!matchSegment(part, d.name)) continue;
      const full = path.join(dir, d.name);
      if (isExcluded(full, d)) continue;
      if (last && !parts.directories) { yield* add(nameIn(rel, d.name), full, d); continue; }
      if (!(yield* isDir(full, d))) continue;
      if (last) yield* add(nameIn(rel, d.name), full, d); else later.push({ parts, i: i + 1, dir: full, rel: nameIn(rel, d.name), dirent: d, reals });
    }
  }
  return (function* () {
    for (const p of patterns) for (const parts of compile(p)) {
      const absolute = parts[0] === '', seen = new Set();
      const queue = [{ parts: Object.assign(absolute ? parts.slice(1) : parts, { absolute, directories: parts.directories }), i: 0, dir: absolute ? '/' : root, rel: absolute ? '/' : '', reals: [] }];
      while (queue.length > 0) yield* visit(queue.pop(), seen, queue);
    }
  })();
}

function globSync(patterns, options) {
  const fs = require('fs'), found = [], steps = search(patterns, options);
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
  const fs = require('fs/promises'), steps = search(patterns, options);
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
