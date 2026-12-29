// Bindings of each kind, with what changes them.
export const fixed = 10, big = 7n, sym = Symbol('s'), nothing = undefined, text = 'abc';
export let count = 0, quiet = 5, kind = 1;
export var old = 1;
export class Kept { get() { return 'kept'; } }
export class Swapped { get() { return 'first'; } }
export function same(x) { return x + 1; }
export function other() { return 'first'; }
export function change(i) {
  count++; kind = [i, 'text', null, undefined, { v: i }][i % 5]; old += 2;
}
export function swap() { other = () => 'second'; Swapped = class { get() { return 'second'; } }; }
export default (x) => x * 2;
// more than an object keeps near
export let a0 = 0, a1 = 1, a2 = 2, a3 = 3, a4 = 4, a5 = 5, a6 = 6, a7 = 7, a8 = 8, a9 = 9;
export const setFar = (v) => { a0 = v; a9 = v; };
