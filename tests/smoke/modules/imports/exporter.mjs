// Of imported_names.js: bindings that others read in loops.
import { early, late } from './importer.mjs';
export var Kind; (function (Kind) { Kind[Kind.A = 1] = 'A'; Kind[Kind.B = 2] = 'B'; })(Kind || (Kind = {}));
export const table = { A: 1, B: 2 };
export let count = 0;
export function next() { return ++count; }
export function put(v) { count = v; }
export let work = (x) => x + 1;
export function replace(f) { work = f; }
export function named(x) { return x * 2; }
export function rename(f) { named = f; } // eslint-disable-line no-func-assign
export default class { static made = 0; constructor() { this.n = ++this.constructor.made; } }
// `last` has no value yet, though the function that reads it is hot already
export const before = early(300);
export let last = 5;
export const after = late(300);
export { a as a1, b as b1, c as c1, d as d1, e as e1, f as f1, g as g1 };
let a = 1, b = 2, c = 3, d = 4, e = 5, f = 6, g = 7;
export const shift = () => { [a, b, c, d, e, f, g] = [b, c, d, e, f, g, a]; };
