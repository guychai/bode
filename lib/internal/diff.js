'use strict';
// Myers' O(ND) difference algorithm. Edits are [op, value]: 1 only in the first input,
// -1 only in the second, 0 in both; listed from the end of the inputs to the start.
// With `commas`, lines that differ by a comma at the end are the same.
function myersDiff(actual, expected, commas = false) {
  const equal = commas ? (a, b) => a === b || `${a},` === b || a === `${b},` : (a, b) => a === b;
  const n = actual.length, m = expected.length, max = n + m;
  if (max === 0) return [];
  const v = new Int32Array(2 * max + 2);
  const trace = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(max - d, max + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1 + max] < v[k + 1 + max]) ? v[k + 1 + max] : v[k - 1 + max] + 1;
      let y = x - k;
      while (x < n && y < m && equal(actual[x], expected[y])) { x++; y++; }
      v[k + max] = x;
      if (x >= n && y >= m) return backtrack(trace, actual, expected, commas);
    }
  }
  return [];
}
function backtrack(trace, actual, expected, commas) {
  const out = [];
  let x = actual.length, y = expected.length;
  for (let d = trace.length - 1; d >= 0; d--) {
    const row = trace[d];
    const at = (k) => row[k + d];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY && x > 0 && y > 0) { x--; y--; out.push([0, commas && !actual[x].endsWith(',') ? expected[y] : actual[x]]); }
    if (d > 0) {
      if (x > prevX) out.push([1, actual[--x]]); else out.push([-1, expected[--y]]);
    }
  }
  return out;
}
module.exports = { myersDiff };
