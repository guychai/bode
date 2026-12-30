'use strict';
// Glob patterns: *, ?, [sets], {a,b}, ** and extglobs, as path.matchesGlob and fs.glob use them.
const path = require('path');
const { validateBoolean, validateInteger, validateObject, validateString, validateStringArray } = require('internal/validators');
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');

function expandBraces(p) {
  let depth = 0, start = -1;
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '\\') { i++; continue; }
    if (p[i] === '{') { if (depth++ === 0) start = i; } else if (p[i] === '}' && depth > 0 && --depth === 0) {
      const body = p.slice(start + 1, i), parts = [];
      let d = 0, from = 0;
      for (let j = 0; j < body.length; j++) { if (body[j] === '{') d++; else if (body[j] === '}') d--; else if (body[j] === ',' && d === 0) { parts.push(body.slice(from, j)); from = j + 1; } }
      parts.push(body.slice(from));
      const range = /^(-?\d+|[a-zA-Z])\.\.(-?\d+|[a-zA-Z])$/.exec(body);
      let options = parts;
      if (parts.length === 1) {
        if (!range) continue;
        const num = /\d/.test(range[1]);
        const a = num ? +range[1] : range[1].charCodeAt(0), b = num ? +range[2] : range[2].charCodeAt(0);
        options = [];
        for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? 1 : -1) options.push(num ? `${v}` : String.fromCharCode(v));
      }
      const out = [];
      for (const o of options) for (const rest of expandBraces(p.slice(i + 1))) for (const mid of expandBraces(o)) out.push(p.slice(0, start) + mid + rest);
      return out;
    }
  }
  return [p];
}
/** One path segment as a regular expression source. */
function segmentSource(seg) {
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
        const group = alts.map(segmentSource).join('|');
        out += c === '!' ? `(?:(?!(?:${group})${segmentSource(seg.slice(j + 1))}$)[^/]*?)` : `(?:${group})${c === '@' ? '' : c}`;
        i = j;
        continue;
      }
    }
    if (c === '*') { while (seg[i + 1] === '*') i++; out += '[^/]*?'; } else if (c === '?') out += '[^/]';
    else if (c === '[') {
      let j = i + 1;
      if (seg[j] === '!' || seg[j] === '^') j++;
      if (seg[j] === ']') j++;
      while (j < seg.length && seg[j] !== ']') { if (seg[j] === '[' && seg[j + 1] === ':') { const e = seg.indexOf(':]', j); if (e !== -1) j = e + 1; } j++; }
      if (j >= seg.length) { out += '\\['; continue; }
      let body = seg.slice(i + 1, j);
      const neg = body[0] === '!' || body[0] === '^';
      if (neg) body = body.slice(1);
      const classes = { alpha: '\\p{L}', digit: '0-9', alnum: '\\p{L}0-9', upper: '\\p{Lu}', lower: '\\p{Ll}', space: '\\s', punct: '\\p{P}', word: '\\w', xdigit: 'A-Fa-f0-9' };
      body = body.replace(/\[:(\w+):\]|[\\\][&]|-(?=$)/g, (m, name) => (name ? classes[name] ?? '' : `\\${m}`));
      out += `[${neg ? '^/' : ''}${body}]`;
      i = j;
    } else if (c === '\\' && i + 1 < seg.length) out += seg[++i].replace(/[.*+?^${}()|[\]\\/-]/u, '\\$&');
    else out += c.replace(/[.*+?^${}()|[\]\\/-]/u, (m) => (m === '-' ? '-' : `\\${m}`));
  }
  return out;
}
const isMagic = (seg) => /[*?[\]{}()!+@\\]/.test(seg);
function compileSegment(seg, dot) {
  if (seg === '**') return '**';
  if (!isMagic(seg)) return seg;
  const named = seg[0] === '.' || seg[0] === '[' || (seg[0] === '\\' && seg[1] === '.');
  return new RegExp(`^${named || !/^[*?!+@]/.test(seg) ? '' : dot ? '(?!\\.\\.?$)' : '(?!\\.)'}(?=.)${segmentSource(seg)}$`, 'u');
}
const matchSegment = (m, name) => (typeof m === 'string' ? m === name : m.test(name));
/** The alternatives of a pattern, each a list of parts; a trailing slash is kept as `directories`. */
const compile = (pattern, sep = '/', dot = false) => expandBraces(sep === '\\' ? pattern.replaceAll('\\', '/') : pattern).map((p) => {
  const parts = p.split('/').filter((s, i) => s !== '' || i === 0).map((s) => compileSegment(s, dot));
  parts.directories = parts.length > 1 && p.endsWith('/');
  parts.nowhere = isNowhere(p);
  return parts;
});

/** Whether a pattern comes down to nothing, the folder where the search starts or just the one above it: Node finds none of these. */
function isNowhere(pattern) {
  if (/^\.\.$|^(?:\.(?:\/+|$))*$/.test(pattern)) return true;
  const names = pattern.split('/').filter((s) => s !== '' && s !== '.');
  return names.length > 1 && !names.includes('**') && names[0] !== '..' && path.posix.join(...names) === '.';
}
const isHidden = (name, dot) => (dot ? name === '.' || name === '..' : name?.[0] === '.');
function matchParts(parts, names, i = 0, j = 0, dot = false) {
  for (; i < parts.length; i++, j++) {
    if (parts[i] === '**') {
      if (i === parts.length - 1) return names.slice(j).every((n) => !isHidden(n, dot));
      for (let k = j; k <= names.length; k++) { if (matchParts(parts, names, i + 1, k, dot)) return true; if (isHidden(names[k], dot)) return false; }
      return false;
    }
    if (j >= names.length || !matchSegment(parts[i], names[j])) return false;
  }
  return j === names.length;
}
/** Whether paths match a pattern; with `dot` its wildcards take a leading dot too. */
function createMatcher(pattern, dot = false) {
  const alternatives = compile(pattern, '/', dot);
  return (p) => { const names = path.posix.normalize(p).split('/').filter((s, i) => s !== '' || i === 0); return alternatives.some((parts) => matchParts(parts, names, 0, 0, dot)); };
}
function matchGlobPattern(p, pattern, windows) {
  validateString(p, 'path');
  validateString(pattern, 'pattern');
  const norm = windows ? path.win32.normalize(p).replaceAll('\\', '/') : path.posix.normalize(p);
  const names = norm.split('/').filter((s, i) => s !== '' || i === 0);
  return compile(pattern, windows ? '\\' : '/').some((parts) => matchParts(parts.map((x) => (windows && typeof x === 'string' && x !== '**' ? new RegExp(`^${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : x)), names));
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
    if (withFileTypes && (dirent === undefined || rel === '.' || (!whole && base !== root))) dirent = yield* direntOf(full, whole ? full : path.isAbsolute(rel) ? rel : path.join(base, rel));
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
      if (parts.nowhere) continue;
      const absolute = parts[0] === '', seen = new Set();
      const queue = [{ parts: Object.assign(absolute ? parts.slice(1) : parts, { absolute, directories: parts.directories }), i: 0, dir: absolute ? '/' : root, rel: absolute ? '/' : '', reals: [] }];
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
