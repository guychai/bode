'use strict';
// Glob patterns: *, ?, [sets], {a,b}, ** and extglobs, as path.matchesGlob and fs.glob use them.
const path = require('path');
const { validateObject, validateString, validateStringArray, validateFunction } = require('internal/validators');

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
const compile = (pattern, sep = '/', dot = false) => expandBraces(sep === '\\' ? pattern.replaceAll('\\', '/') : pattern).map((p) => p.split('/').filter((s, i) => s !== '' || i === 0).map((s) => compileSegment(s, dot)));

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

function globSync(patterns, options = {}) {
  if (options != null) validateObject(options, 'options');
  if (typeof patterns === 'string') patterns = [patterns]; else validateStringArray(patterns, 'patterns');
  const { cwd = process.cwd(), withFileTypes = false, exclude, followSymlinks = false } = options ?? {};
  if (exclude != null && !Array.isArray(exclude)) validateFunction(exclude, 'options.exclude'); else if (exclude) validateStringArray(exclude, 'options.exclude');
  const fs = require('fs');
  const root = require('internal/url').toPathIfFileURL(cwd);
  const found = new Map();
  const excluded = Array.isArray(exclude) ? exclude.flatMap((e) => compile(path.isAbsolute(e) ? e : path.join(root, e))) : [];
  const isExcluded = (full, dirent) => {
    if (typeof exclude === 'function') return exclude(withFileTypes ? dirent : typeof dirent === 'string' ? dirent : dirent.name);
    const names = full.split('/').filter((s, i) => s !== '' || i === 0);
    return excluded.some((parts) => matchParts(parts, names) || (parts.at(-1) === '**' && matchParts(parts.slice(0, -1), names)));
  };
  const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const isDir = (full, d) => d.isDirectory() || (d.isSymbolicLink() && fs.statSync(full, { throwIfNoEntry: false })?.isDirectory());
  const add = (rel, full, dirent) => { const key = rel === '' ? '.' : rel; if (!found.has(key)) found.set(key, withFileTypes ? dirent ?? entryFor(full) : key); };
  const entryFor = (full) => { const st = fs.lstatSync(full); const { DirentFromStats } = require('internal/fs_utils'); return new DirentFromStats(path.basename(full), st, path.dirname(full)); };
  const seen = new Set();
  function walk(parts, i, dir, rel, dirent) {
    const key = `${i}\0${dir}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (i === parts.length) { if (typeof fs.lstatSync(dir, { throwIfNoEntry: false }) === 'object') add(rel, dir, dirent); return; }
    const part = parts[i];
    const joinRel = (name) => (rel === '' ? name : rel === '/' ? `/${name}` : `${rel}/${name}`);
    if (part === '**') {
      walk(parts, i + 1, dir, rel, dirent);
      for (const d of list(dir)) {
        if (d.name[0] === '.') continue;
        const full = path.join(dir, d.name);
        if (isExcluded(full, d)) continue;
        if (d.isDirectory() || (followSymlinks && isDir(full, d))) walk(parts, i, full, joinRel(d.name), d);
        else if (i === parts.length - 1) add(joinRel(d.name), full, d);
        else if (d.isSymbolicLink() && isDir(full, d)) { if (parts[i + 1] !== undefined && matchSegment(parts[i + 1], d.name)) walk(parts, i + 2, full, joinRel(d.name), d); }
      }
      return;
    }
    if (typeof part === 'string') {
      const full = path.join(dir, part);
      const st = fs.lstatSync(full, { throwIfNoEntry: false });
      if (!st || (i < parts.length - 1 && !fs.statSync(full, { throwIfNoEntry: false })?.isDirectory())) return;
      if (isExcluded(full, withFileTypes ? entryFor(full) : joinRel(part))) return;
      walk(parts, i + 1, full, part === '..' || part === '.' ? path.join(rel, part) : joinRel(part));
      return;
    }
    for (const d of list(dir)) {
      if (!matchSegment(part, d.name)) continue;
      const full = path.join(dir, d.name);
      if (isExcluded(full, d)) continue;
      if (i === parts.length - 1) add(joinRel(d.name), full, d);
      else if (isDir(full, d)) walk(parts, i + 1, full, joinRel(d.name), d);
    }
  }
  for (const p of patterns) for (const parts of compile(p)) {
    seen.clear();
    if (parts[0] === '') walk(parts.slice(1), 0, '/', '/'); else walk(parts, 0, root, '');
  }
  return [...found.values()];
}
module.exports = { createMatcher, matchGlobPattern, globSync };
