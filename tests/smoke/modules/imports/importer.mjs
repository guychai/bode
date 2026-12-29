import Made, * as all from './exporter.mjs';
import { Kind, table, count, next, put, work, replace, named, rename, last, a1, b1, c1, d1, e1, f1, g1, shift } from './exporter.mjs';

export function early(n) {
  let failed = 0;
  for (let i = 0; i < n; i++) { try { if (last) failed = -1; } catch (e) { if (e instanceof ReferenceError) failed++; } }
  return failed;
}
export function late(n) { let sum = 0; for (let i = 0; i < n; i++) sum += last; return sum; }

const pick = (k) => { switch (k) { case Kind.A: return 'a'; case table.B: return 'b'; default: return 'none'; } };
function picks(n) { const seen = { a: 0, b: 0, none: 0 }; for (let i = 0; i < n; i++) seen[pick(i % 3)]++; return seen; }
/** Reads `count` before and after the other module changed it, in one expression too. */
function counted(n) { let wrong = 0; for (let i = 0; i < n; i++) { const was = count, both = [count, next(), count]; if (both[0] !== was || both[1] !== was + 1 || both[2] !== was + 1 || count + next() !== was + 1 + was + 2) wrong++; } return wrong; }
function told(n) { let s = ''; for (let i = 0; i < n; i++) s = `${count}`; return s; }
const worked = (n) => { let r = 0; for (let i = 0; i < n; i++) r = work(i) + named(i); return r; };
const seven = (n) => { let r = 0; for (let i = 0; i < n; i++) { r = r * 3 % 1000003 + a1 + 2 * b1 + 3 * c1 + 5 * d1 + 7 * e1 + 11 * f1 + 13 * g1; if (i % 50 === 0) shift(); } return r; };
const through = (n) => { let r = 0; for (let i = 0; i < n; i++) r += all.table.A + all.count; return r; };

export function run(n) {
  const out = [all.before, all.after, picks(n), counted(n), count];
  for (const v of ['text', 1.5, undefined, 12n, null, -0, 7]) { put(v); out.push(told(n)); }
  out.push(worked(n));
  replace((x) => x - 1); out.push(worked(n));
  rename((x) => -x); out.push(worked(n));
  replace(Math.abs); out.push(worked(n));
  let refused = 0;
  for (let i = 0; i < n; i++) { try { new Function('return 1')(); all.count = 1; } catch (e) { if (e instanceof TypeError) refused++; } }
  out.push(refused, seven(n), through(n));
  for (let i = 0; i < n; i++) new Made();
  out.push(Made.made);
  return out;
}
