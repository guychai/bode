'use strict';
// Source maps: module.SourceMap, module.findSourceMap(), and stack traces with original positions
// (--enable-source-maps, module.setSourceMapsSupport()).
const { validateBoolean, validateInt32, validateObject } = require('internal/validators');
const { getOption, setOption } = require('internal/options');
const { isUnderNodeModules, kEmptyObject } = require('internal/util');
const { URL, fileURLToPath, pathToFileURL } = require('internal/url');

// ---- reading a map

const digits = new Uint8Array(128).fill(255);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].forEach((c, i) => { digits[c.charCodeAt(0)] = i; });
const COMMA = 44, SEMICOLON = 59;
function clone(payload) {
  validateObject(payload, 'payload');
  payload = { ...payload };
  for (const key of Object.keys(payload)) if (Array.isArray(payload[key])) payload[key] = [...payload[key]];
  return payload;
}

let firstEntry;
class SourceMap {
  static { firstEntry = (map) => map.#entries[0] ?? {}; }
  #payload;
  #entries = []; // sorted by generated position
  #lineLengths;
  constructor(payload, { lineLengths } = kEmptyObject) {
    this.#payload = clone(payload);
    const { sections } = this.#payload;
    if (sections) {
      for (const { offset, map } of sections) {
        validateInt32(offset.line, 'section.offset.line', 0);
        validateInt32(offset.column, 'section.offset.column', 0);
        this.#parse(map, offset.line, offset.column);
      }
    } else this.#parse(this.#payload, 0, 0);
    this.#entries.sort((a, b) => a.generatedLine - b.generatedLine || a.generatedColumn - b.generatedColumn);
    if (Array.isArray(lineLengths) && lineLengths.length > 0) this.#lineLengths = lineLengths;
  }
  /** As Node reads them: a number that is missing, damaged or too large counts as 0, and what follows the fifth begins a new segment. */
  #parse({ mappings, sources, names }, generatedLine, generatedColumn) {
    let at = 0, source = 0, line = 0, column = 0, name = 0;
    sources = [...sources];
    const n = mappings.length;
    const ended = () => at >= n || mappings.charCodeAt(at) === COMMA || mappings.charCodeAt(at) === SEMICOLON;
    const number = () => {
      let value = 0, shift = 0, d;
      do {
        d = at < n ? digits[mappings.charCodeAt(at)] ?? 255 : 255;
        at++;
        if (d === 255 || shift >= 30 && (shift > 30 || (d & 31) > 3)) return 0;
        value |= (d & 31) << shift;
        shift += 5;
      } while (d & 32);
      const negative = value & 1;
      value >>>= 1;
      return negative ? value === 0 ? -0x80000000 : -value : value;
    };
    for (;;) {
      if (at < n && mappings.charCodeAt(at) === COMMA) at++;
      else {
        while (at < n && mappings.charCodeAt(at) === SEMICOLON) { generatedLine++; generatedColumn = 0; at++; }
        if (at >= n) break;
      }
      generatedColumn += number();
      if (ended()) { this.#entries.push({ generatedLine, generatedColumn: generatedColumn | 0, originalSource: undefined, originalLine: undefined, originalColumn: undefined, name: undefined }); continue; }
      source += number(); line += number(); column += number();
      let called;
      if (!ended()) { name += number(); called = names?.[name]; }
      this.#entries.push({ generatedLine, generatedColumn: generatedColumn | 0, originalSource: sources[source], originalLine: line | 0, originalColumn: column | 0, name: called });
    }
  }
  get payload() { return clone(this.#payload); }
  get lineLengths() { return this.#lineLengths && [...this.#lineLengths]; }
  /** The last entry at or before a position; both count from 0. */
  findEntry(line, column) {
    const entries = this.#entries;
    let lo = 0, hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, e = entries[mid];
      if (line < e.generatedLine || (line === e.generatedLine && column < e.generatedColumn)) hi = mid; else lo = mid + 1;
    }
    return lo === 0 ? {} : { ...entries[lo - 1] };
  }
  /** The original position of a call site; both count from 1. */
  findOrigin(lineNumber, columnNumber) {
    const e = this.findEntry(lineNumber - 1, columnNumber - 1);
    if (e.originalSource === undefined || e.originalLine === undefined || e.originalColumn === undefined) return {};
    return { name: e.name, fileName: e.originalSource, lineNumber: e.originalLine + lineNumber - e.generatedLine, columnNumber: e.originalColumn + columnNumber - e.generatedColumn };
  }
}

// ---- maps of what has been loaded

let support;
function readOptions() { const enabled = !!getOption('--enable-source-maps'); support = Object.freeze({ __proto__: null, enabled, nodeModules: enabled, generatedCode: enabled }); }
readOptions();
const getSourceMapsSupport = () => support;
function setSourceMapsSupport(enabled, options = kEmptyObject) {
  validateBoolean(enabled, 'enabled');
  validateObject(options, 'options');
  const { nodeModules = false, generatedCode = false } = options;
  validateBoolean(nodeModules, 'options.nodeModules');
  validateBoolean(generatedCode, 'options.generatedCode');
  support = Object.freeze({ __proto__: null, enabled, nodeModules, generatedCode });
  setOption('--enable-source-maps', enabled);
  sys.mapStacks(enabled);
}

const known = new Map(); // URL -> { content, url, mapURL, data, map }
const asURL = (name) => (/^\w+:\/\//.test(name) || name.startsWith('data:') ? name : name[0] === '/' ? pathToFileURL(name).href : undefined);
/** Remembers that a file being loaded names a source map; for as long as its CommonJS `module` exists. */
function note(filename, content, module) {
  const url = asURL(filename);
  if (!(support.enabled || process.env.NODE_V8_COVERAGE) || url === undefined || typeof content !== 'string' || !content.includes('sourceMappingURL=') || (!support.nodeModules && isUnderNodeModules(url))) return;
  const [mapURL, own] = sys.magicComments(content, module === undefined);
  if (!mapURL) return;
  const entry = { content, url, mapURL, data: undefined, map: undefined, module: module && !process.env.NODE_V8_COVERAGE ? new WeakRef(module) : undefined };
  known.set(url, entry);
  if (own && asURL(own)) known.set(asURL(own), entry);
}
/** The JSON of an entry's map with absolute sources, or null. */
function read({ url, mapURL }) {
  try {
    let text, base = url;
    if (mapURL.startsWith('data:')) {
      const [, format, data] = /^data:([^,]*),([^]*)$/.exec(mapURL);
      if (format.split(';')[0] !== 'application/json') return null;
      text = format.endsWith(';base64') ? Buffer.from(data, 'base64').toString() : data;
    } else {
      base = new URL(mapURL, url);
      text = require('fs').readFileSync(fileURLToPath(base), 'utf8');
    }
    const data = JSON.parse(text);
    data.sources = data.sources.map((s) => { s = (data.sourceRoot || '') + s; return s[0] === '/' ? pathToFileURL(s).href : new URL(s, base).href; });
    data.sourceRoot = '';
    return data;
  } catch { return null; }
}
/** All maps, for the reports of NODE_V8_COVERAGE. */
function cached() {
  if (known.size === 0) return undefined;
  const maps = { __proto__: null };
  for (const [url, entry] of known) {
    if (entry.data === undefined) entry.data = read(entry);
    maps[url] = { lineLengths: lineLengths(entry.content), data: entry.data, url: entry.data ? null : entry.mapURL };
  }
  return maps;
}
const lineLengths = (text) => text.split(/\n|\u2028|\u2029/).map((l) => l.length);
function findSourceMap(name) {
  for (const source of sys.generatedSources()) {
    const [mapURL, own] = sys.magicComments(source, false);
    if (!mapURL || !own) continue;
    const url = asURL(own) ?? pathToFileURL(own).href;
    known.set(url, { content: source, url, mapURL, data: undefined, map: undefined, module: undefined });
  }
  if (typeof name !== 'string' || name.startsWith('node:') || (!support.nodeModules && isUnderNodeModules(name))) return undefined;
  try {
    const entry = known.get(asURL(name) ?? pathToFileURL(name).href);
    if (entry === undefined) return undefined;
    if (entry.module && entry.module.deref() === undefined) { known.delete(entry.url); return undefined; }
    if (entry.data === undefined) entry.data = read(entry);
    if (entry.data === null) return undefined;
    entry.map ??= new SourceMap(entry.data, { lineLengths: lineLengths(entry.content) });
    return entry.map;
  } catch { return undefined; }
}

// ---- stack traces

const shownPath = (url) => (url.startsWith('file://') ? fileURLToPath(url) : url);
/** The text of a trace, with original positions where a map knows them. */
function prepare(head, sites) {
  let text = head;
  sites.forEach((site, i) => {
    let at;
    // (a map may name what is no path here: the place is shown as it is then)
    try { at = mapSite(site, sites[i + 1]); } catch { at = site; }
    text += `\n    at ${at}`;
  });
  return text;
}
/** The name by which the map of its script is found. */
const placeOf = (site) => site.getFileName() ?? site.getEvalOrigin();
function mapSite(site, caller) {
  const file = placeOf(site), map = file && findSourceMap(file);
  if (!map) return `${site}`;
  const { originalSource, originalLine, originalColumn } = map.findEntry(site.getLineNumber() - 1, site.getColumnNumber() - 1);
  if (originalSource === undefined || originalLine === undefined) return `${site}`;
  // the name of the function's own place, else the one used where it was called, is the original one
  const own = map.findEntry(site.getEnclosingLineNumber() - 1, site.getEnclosingColumnNumber() - 1).name;
  const called = own ? own : caller && placeOf(caller) === file ? map.findEntry(caller.getLineNumber() - 1, caller.getColumnNumber() - 1).name : undefined;
  const type = site.getTypeName();
  const name = `${type !== null && type !== 'global' ? `${type}.` : ''}${called || site.getFunctionName() || site.getMethodName() || '<anonymous>'}`;
  return `${site.isAsync() ? 'async ' : site.isConstructor() ? 'new ' : ''}${name} (${shownPath(originalSource)}:${originalLine + 1}:${originalColumn + 1})`;
}
/** The original text of `source`, from the map's own copy or the file, or undefined. */
function originalText(map, source) {
  const { sources, sourcesContent } = map.payload, text = sourcesContent?.[sources.indexOf(source)];
  if (text) return text;
  if (!source.startsWith('file://')) return undefined;
  try { return require('fs').readFileSync(fileURLToPath(source), 'utf8'); } catch { return undefined; }
}
/** The text of an original source that a map used so far has with it, or undefined. */
function knownText(path) {
  const url = asURL(path);
  for (const { data } of known.values()) {
    const text = data?.sourcesContent?.[data.sources.indexOf(url)];
    if (text) return text;
  }
  return undefined;
}
/** The original of a place counted from 1, as [path, line number, text of the line, column], or undefined. */
function originalPlace(file, line, column) {
  const map = findSourceMap(file);
  if (!map) return undefined;
  const { originalSource, originalLine, originalColumn } = map.findEntry(line - 1, column);
  if (originalSource === undefined) return undefined;
  try {
    const text = originalText(map, originalSource)?.split(/\r?\n|[\u2028\u2029]/)[originalLine];
    return text ? [shownPath(originalSource), originalLine + 1, text, originalColumn + 1] : undefined;
  } catch { return undefined; }
}

require('internal/moment').holds({ renew: readOptions });
module.exports = { SourceMap, cached, firstEntry, findSourceMap, getSourceMapsSupport, setSourceMapsSupport, note, prepare, originalPlace, knownText };
