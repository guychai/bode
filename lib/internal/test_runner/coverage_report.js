'use strict';
// The table of code coverage that the spec, tap and dot reporters show.
const path = require('path');
const keys = ['coveredLinePercent', 'coveredBranchPercent', 'coveredFunctionPercent'], titles = ['line %', 'branch %', 'funcs %'];
const columnsWidth = titles.reduce((sum, t) => sum + t.length + 3, 0);

/** Line numbers with neighbours joined: "1-3 7". */
function ranges(lines) {
  const out = [];
  for (const { line, count } of lines) {
    if (count !== 0) continue;
    const last = out.at(-1);
    if (last && line === last[1] + 1) last[1] = line; else out.push([line, line]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(' ');
}
const cutStart = (s, width) => (s.length > width ? `\u2026${s.slice(s.length - width + 1)}` : s);
const cutEnd = (s, width) => (s.length > width ? `${s.slice(0, width - 1)}\u2026` : s);

module.exports = function coverageReport(indent, summary, symbol, color) {
  const prefix = `${indent}${symbol}`, { columns } = process.stdout;
  // files as a tree of directories
  const tree = new Map();
  let depths = 1, longest = 0, uncoveredWidth = 'uncovered lines'.length;
  for (const file of summary.files) {
    const parts = path.relative(summary.workingDirectory, file.path).split(path.sep);
    let at = tree;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) { at.set(part, file); return; }
      if (!at.has(part)) at.set(part, new Map());
      at = at.get(part);
    });
    depths = Math.max(depths, parts.length);
    longest = Math.max(longest, ...parts.map((p) => p.length));
    uncoveredWidth = Math.max(uncoveredWidth, ranges(file.lines).length);
  }
  let fileWidth = Math.max(longest + depths - 1 + (color ? 2 : 0), 'all files'.length);
  if (fileWidth > columns / 2) fileWidth = Math.floor(columns / 2);
  let width = fileWidth + 2 + columnsWidth + uncoveredWidth + 2;
  const available = (columns || Infinity) - prefix.length;
  if (width > available) {
    fileWidth = Math.min(available * 0.5, fileWidth);
    uncoveredWidth = Math.max(available - columnsWidth - (fileWidth + 2) - 2, 1);
    width = available;
  } else uncoveredWidth = Infinity;

  const tint = (text, percent) => (!color || percent === undefined ? text : `\u001b[${percent > 90 ? 32 : percent > 50 ? 33 : 31}m${text}${color}`);
  const line = (name, cells, uncovered = '', depth = 0, percent = undefined) => {
    const file = `${' '.repeat(depth)}${tint(cutStart(name.padEnd(fileWidth - depth), fileWidth - depth), percent)}`;
    const middle = cells.map((c, i) => (typeof c === 'number' ? tint(c.toFixed(2).padStart(titles[i].length), c) : tint(c.padStart(titles[i].length), 0))).join(' | '); // (titles and empty cells are red in Node too)
    return `${prefix}${file} | ${middle} | ${cutEnd(uncovered, uncoveredWidth)}\n`;
  };
  const rule = `${prefix}${'-'.repeat(width)}\n`;
  let out = `${color}${prefix}start of coverage report\n${rule}${line('file', titles, 'uncovered lines')}${rule}`;
  const body = (map, depth) => {
    for (const [name, entry] of map) {
      if (entry instanceof Map) { out += line(name, titles.map(() => ''), '', depth); body(entry, depth + 1); continue; }
      const cells = keys.map((k) => entry[k]);
      out += line(name, cells, ranges(entry.lines), depth, cells.reduce((a, b) => a + b) / cells.length);
    }
  };
  body(tree, 0);
  out += `${rule}${line('all files', keys.map((k) => summary.totals[k]))}${rule}${prefix}end of coverage report\n`;
  return color ? `${out}\u001b[39m` : out;
};
