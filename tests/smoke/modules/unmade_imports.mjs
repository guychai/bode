// Small objects that are taken apart at once, made of what imported functions and variables give: one of these changes, and one has no value yet.
import { rotr as rot, add as sum2, turns as told, turn as tell, late as last } from './unmade_imports.mjs';
export const rotr = (h, l, s) => (h >>> s) | (l << (32 - s)), add = (a, b) => (a >>> 0) + (b >>> 0);
export let turns = 0;
export function turn(v) { turns++; return v; }

function mixed(a, b) { const low = sum2(a, b); return { h: (a + b + told + ((low / 2 ** 32) | 0)) | 0, l: low | 0 }; }
function round(n) {
  let h = 0x6a09e667 | 0, l = 0xbb67ae85 | 0;
  for (let i = 0; i < n; i++) {
    ({ h, l } = mixed(h, l));
    ({ h, l } = { h: rot(h, l, 24), l: rot(l, h, 24) });
    if (i % 1000 === 7) ({ h, l } = { h: tell(l), l: h ^ told });
  }
  return [h, l];
}
for (let k = 0; k < 5; k++) console.log(round(4000).join(), told);

const early = (i) => { let h = 0, l = 0; ({ h, l } = { h: tell(i), l: i > 1e6 ? last : i }); return h + l; };
let sum = 0;
for (let i = 0; i < 5000; i++) sum += early(i);
try { early(2e6); } catch (e) { console.log(e.name, sum, told); }
export const late = 5;
console.log(early(2e6), told);
