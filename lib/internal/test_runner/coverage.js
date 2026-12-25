'use strict';
// --experimental-test-coverage: what the tests ran, as lines, branches and functions of each file.
//
// All processes of the run write their counts into a directory of its own, as NODE_V8_COVERAGE makes
// them do; they are merged here. If the user gave a directory too, the files are moved there.
const fs = require('fs');
const path = require('path');
const { fileURLToPath, pathToFileURL, URL } = require('internal/url');
const { createMatcher, globSync } = require('internal/glob');
const { codes: { ERR_OPERATION_FAILED, ERR_SOURCE_MAP_CORRUPT, ERR_SOURCE_MAP_MISSING_SOURCE } } = require('internal/errors');
const collector = require('internal/coverage');

const isReport = /^coverage-\d+-\d{13}-\d+\.json$/;
const sourceFiles = '**/*.{cjs,cts,js,mjs,mts,ts}';
const splitLines = (text) => text.split(/(?<=\r?\n)/);
const isBlank = (line) => line.trim() === '';
const percent = (covered, total) => (total === 0 ? 100 : (covered / total) * 100);

function newLine(line, startOffset, length) {
  return { __proto__: null, line, startOffset, endOffset: startOffset + length, ignore: false, count: length === 0 ? 1 : 0 };
}
/** The lines of a source; comments tell which of them do not count. */
function parseLines(source) {
  let offset = 0, skip = 0, enabled = true;
  return splitLines(source).map((text, i) => {
    const line = newLine(i + 1, offset, text.replace(/\r?\n$/, '').length);
    offset += text.length;
    line.ignore = skip > 0 || !enabled;
    if (skip > 0) skip--;
    const next = !line.ignore && /\/\* node:coverage ignore next (\d+ )?\*\//.exec(text);
    if (next) skip = Number(next[1] ?? 1);
    const toggle = /\/\* node:coverage (enable|disable) \*\//.exec(text);
    if (toggle) { skip = 0; enabled = toggle[1] === 'enable'; }
    return line;
  });
}

/** The lines a range touches. Those it has all of get its count. */
function markLines({ startOffset, endOffset, count }, lines) {
  const touched = [];
  let low = 0, high = lines.length - 1, at = -1;
  while (low <= high) {
    const mid = (low + high) >> 1, line = lines[mid];
    if (startOffset < line.startOffset) high = mid - 1; else if (startOffset > line.endOffset) low = mid + 1; else { at = mid; break; }
  }
  if (at === -1) return touched;
  for (; at < lines.length && lines[at].startOffset < endOffset; at++) {
    const line = lines[at];
    if (startOffset <= line.startOffset && endOffset >= line.endOffset) line.count = count;
    touched.push(line);
  }
  return touched;
}

// ---- several processes

const contains = (a, b) => a.startOffset <= b.startOffset && a.endOffset >= b.endOffset;
const isSame = (a, b) => a.startOffset === b.startOffset && a.endOffset === b.endOffset;
/** Adds counts up; of what neither ran, only the common part stays. */
function mergeRanges(before, now) {
  const merged = new Set(before.filter((r) => r.count > 0));
  for (const range of now) {
    const same = before.find((r) => isSame(r, range));
    for (const old of before) {
      if (old === same) break;
      if (old.count === 0 && range.count === 0) { if (contains(old, range)) merged.add(range); else if (contains(range, old)) merged.add(old); }
    }
    if (same) { same.count += range.count; merged.add(same); } else if (range.count > 0) merged.add(range);
  }
  return [...merged];
}
function mergeFunctions(before, now) {
  const byKey = new Map(), key = ({ functionName, ranges: [r] }) => `${r?.startOffset}-${r?.endOffset} ${functionName}`;
  for (const f of before) if (!byKey.has(key(f))) byKey.set(key(f), f);
  for (const f of now) {
    const old = byKey.get(key(f));
    if (old === undefined) { before.push(f); byKey.set(key(f), f); continue; }
    if (!f.isBlockCoverage) continue; // it did not run
    old.ranges = old.isBlockCoverage ? mergeRanges(old.ranges, f.ranges) : f.ranges;
    old.isBlockCoverage = true;
  }
}

class TestCoverage {
  #config;
  #directory;
  #original; // the user's directory
  #lines = new Map(); // by URL
  #skipped = new Map();
  #typed = new Set();
  #exclude;
  #include;
  constructor(config) {
    this.#config = config;
    const original = process.env.NODE_V8_COVERAGE;
    this.#original = original && path.resolve(config.cwd, original);
    this.#directory = fs.mkdtempSync(path.join(require('os').tmpdir(), 'node-coverage-'));
    // a process that only starts others has nothing of its own to tell
    if (config.isTestRunner && config.isolation !== 'none') process.env.NODE_V8_COVERAGE = this.#directory; else collector.reportTo(this.#directory);
    // files with a leading dot count within the project, but not above it, where they can be anything
    const matchers = (globs = []) => globs.map((g) => { const near = createMatcher(g, true), any = createMatcher(g); return (relative, absolute) => near(relative) || any(absolute); });
    this.#exclude = matchers(config.coverageExcludeGlobs);
    this.#include = matchers(config.coverageIncludeGlobs);
  }

  #isSkipped(url) {
    if (!this.#skipped.has(url)) this.#skipped.set(url, this.#shouldSkip(url));
    return this.#skipped.get(url);
  }
  #shouldSkip(url) {
    if (!url.startsWith('file:')) return true;
    const file = fileURLToPath(url), relative = path.relative(this.#config.cwd, file), matches = (m) => m(relative, file);
    if (this.#exclude.some(matches)) return true;
    if (this.#include.length > 0) return !this.#include.some(matches);
    return !!new URL(url).searchParams.get('node-test-mock') || url.includes('/node_modules/');
  }

  #linesOf(url, source) {
    if (!this.#lines.has(url)) {
      let lines = null; // of a file that is gone
      try { lines = parseLines(source ?? fs.readFileSync(fileURLToPath(url), 'utf8')); } catch { /* it is left out */ }
      this.#lines.set(url, lines);
    }
    return this.#lines.get(url);
  }
  /** Lines with nothing but types never run. */
  #ignoreTypes(url, source) {
    if (this.#typed.has(url) || !/\.[cm]?ts$/.test(url)) return;
    this.#typed.add(url);
    const lines = this.#linesOf(url, source);
    if (lines === null) return;
    const text = source ?? fs.readFileSync(fileURLToPath(url), 'utf8'), stripped = sys.stripTypes(text);
    const left = typeof stripped === 'string' ? splitLines(stripped) : [];
    splitLines(text).forEach((line, i) => {
      if (!isBlank(line) && (left[i] !== undefined ? isBlank(left[i]) : /^\s*import\s+type\b/.test(line))) lines[i].ignore = true;
    });
  }

  /** Moves the ranges of scripts with a source map to their sources. */
  #applyMaps({ result, 'source-map-cache': maps }) {
    if (!this.#config.sourceMaps || !maps) return result;
    const { SourceMap, firstEntry } = require('internal/source_map');
    const scripts = new Map();
    for (const script of result) {
      const { url } = script;
      if (this.#isSkipped(url) || maps[url] == null) { scripts.set(url, script); continue; }
      const { data, lineLengths } = maps[url];
      if (!data) throw new ERR_SOURCE_MAP_CORRUPT(url);
      let offset = 0;
      const generated = lineLengths.map((length, i) => { const line = newLine(i + 1, offset, length + 1); offset += length + 1; return line; });
      data.sources.forEach((source, i) => {
        const text = data.sourcesContent?.[i] ?? undefined;
        if (text !== undefined) this.#linesOf(source, text);
        this.#ignoreTypes(source, text);
      });
      const map = new SourceMap(data, { __proto__: null, lineLengths });
      for (const { functionName, isBlockCoverage, ranges } of script.functions) {
        const found = [];
        let target;
        for (const range of ranges) {
          const touched = markLines(range, generated);
          if (touched.length === 0) continue;
          const first = touched[0], last = touched.at(-1);
          let from = map.findEntry(first.line - 1, Math.max(0, range.startOffset - first.startOffset));
          const to = map.findEntry(last.line - 1, range.endOffset - last.startOffset - 1);
          if (!from.originalSource && range.startOffset === 0) from = firstEntry(map); // a script may start with lines that no source has
          if (!to.originalSource || from.originalSource !== to.originalSource) continue;
          target ??= from.originalSource;
          const lines = this.#linesOf(target);
          if (lines === null) throw new ERR_SOURCE_MAP_MISSING_SOURCE(target, url);
          const offsetOf = ({ originalLine, originalColumn }) => { const line = lines[Math.max(originalLine, 0)]; return line ? Math.min(line.startOffset + originalColumn, line.endOffset) : -1; };
          const startOffset = offsetOf(from), endOffset = offsetOf(to) + 1;
          if (startOffset < 0 || endOffset < 1) continue;
          for (let i = from.originalLine; i <= to.originalLine; i++) lines[i].count = range.count;
          found.push({ __proto__: null, startOffset, endOffset, count: range.count });
        }
        if (target === undefined) continue;
        if (!scripts.has(target)) scripts.set(target, { __proto__: null, url: target, functions: [] });
        scripts.get(target).functions.push({ __proto__: null, functionName, ranges: found, isBlockCoverage });
      }
    }
    return [...scripts.values()];
  }

  /** What all processes counted: URL -> functions. */
  #collect() {
    const all = new Map();
    for (const name of fs.readdirSync(this.#directory)) {
      if (!isReport.test(name)) continue;
      const file = path.join(this.#directory, name), text = fs.readFileSync(file, 'utf8');
      if (text === '') throw new ERR_OPERATION_FAILED(`coverage file is empty: ${file}`);
      let report;
      try { report = JSON.parse(text); } catch (cause) {
        const err = new ERR_OPERATION_FAILED(`failed to parse coverage file ${file}: ${cause.message}`);
        err.cause = cause;
        throw err;
      }
      for (const { url, functions } of this.#applyMaps(report)) {
        if (this.#isSkipped(url)) continue;
        if (all.has(url)) mergeFunctions(all.get(url), functions); else all.set(url, functions);
      }
    }
    if (this.#config.coverageIncludeAll) this.#addUntested(all);
    return all;
  }
  #addUntested(all) {
    const { cwd } = this.#config;
    for (const name of globSync(sourceFiles, { cwd, exclude: (p) => path.basename(p) === 'node_modules' })) {
      const url = pathToFileURL(path.resolve(cwd, name)).href;
      if (all.has(url) || this.#isSkipped(url)) continue;
      this.#ignoreTypes(url);
      const lines = this.#linesOf(url);
      if (lines !== null) all.set(url, [{ functionName: '', isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: lines.at(-1).endOffset + 2, count: 0 }] }]);
    }
  }

  #describe(url, scriptFunctions, lines) {
    const branches = [], functions = [];
    let coveredBranchCount = 0, coveredFunctionCount = 0;
    scriptFunctions.forEach(({ functionName, isBlockCoverage, ranges }, i) => {
      ranges.forEach((range, k) => {
        const touched = markLines(range, lines), line = touched[0]?.line, isCovered = range.count !== 0 || touched.every((l) => l.ignore);
        if (isBlockCoverage) {
          branches.push({ __proto__: null, line, count: range.count });
          if (isCovered) coveredBranchCount++;
        }
        if (i === 0 || k > 0) return; // the first one is the script
        functions.push({ __proto__: null, name: functionName, count: Math.max(...ranges.map((r) => r.count)), line });
        if (isCovered) coveredFunctionCount++;
      });
    });
    const coveredLineCount = lines.filter((l) => l.count > 0 || l.ignore).length;
    return {
      __proto__: null, path: fileURLToPath(url),
      totalLineCount: lines.length, totalBranchCount: branches.length, totalFunctionCount: functions.length,
      coveredLineCount, coveredBranchCount, coveredFunctionCount,
      coveredLinePercent: percent(coveredLineCount, lines.length), coveredBranchPercent: percent(coveredBranchCount, branches.length),
      coveredFunctionPercent: percent(coveredFunctionCount, functions.length),
      functions, branches, lines: lines.filter((l) => !l.ignore).map(({ line, count }) => ({ __proto__: null, line, count })),
    };
  }

  summary() {
    collector.write();
    const files = [], totals = { __proto__: null };
    for (const [url, functions] of this.#collect()) {
      const lines = this.#linesOf(url);
      if (lines !== null) files.push(this.#describe(url, functions, lines));
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    for (const kind of ['Line', 'Branch', 'Function']) for (const which of ['total', 'covered']) totals[`${which}${kind}Count`] = files.reduce((sum, f) => sum + f[`${which}${kind}Count`], 0);
    for (const kind of ['Line', 'Branch', 'Function']) totals[`covered${kind}Percent`] = percent(totals[`covered${kind}Count`], totals[`total${kind}Count`]);
    const { cwd, lineCoverage, branchCoverage, functionCoverage } = this.#config;
    return { __proto__: null, workingDirectory: cwd, files, totals, thresholds: { __proto__: null, line: lineCoverage, branch: branchCoverage, function: functionCoverage } };
  }

  cleanup() {
    collector.stop();
    try {
      if (this.#original === undefined) delete process.env.NODE_V8_COVERAGE;
      else {
        process.env.NODE_V8_COVERAGE = this.#original;
        fs.mkdirSync(this.#original, { recursive: true });
        for (const name of fs.readdirSync(this.#directory)) fs.copyFileSync(path.join(this.#directory, name), path.join(this.#original, name));
      }
    } finally { try { fs.rmSync(this.#directory, { recursive: true }); } catch { /* it is in the directory for temporary files */ } }
  }
}

module.exports = { setup: (config) => new TestCoverage(config), TestCoverage };
