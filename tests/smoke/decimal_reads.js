'use strict';
// Texts of numbers read in hot code, by Number, a plus, parseFloat and parseInt: digits and a point of up to 19 characters are read without leaving it, others by the way for all.
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const texts = ['0', '-0', '0.0', '-0.0', '5.', '-5.', '.5', '-.5', '+5', '+0.5', '', ' ', '-', '.', '-.', '1.2.3', '1..2', '1.5e3', '1.e2', '1e', '1.5px', '15px', '1.px', '1.5.', '-12.75em', '1_000', '0x10', '0x1.8', '1x', 'Infinity', '-Infinity', 'Inf', 'NaN', 'nan', 'e5', ' 1.5', '1.5 ', '1,5', '1.5,2', '٣', '1٣', '1.٣',
  '0.1', '0.2', '0.30000000000000004', '1.0000000000000002', '-1.0000000000000002', '0.9999999999999999', '3.141592653589793', '2.718281828459045', '1234567.890123456', '12345678901234567', '1234567890123456789', '9223372036854775807', '9223372036854775808', '9999999999999999999', '12345678901234567890', '9007199254740993', '9007199254740992.5', '9007199254740993.5',
  '900719925474099.15', '4503599627370496.5', '4503599627370497.5', '4503599627370498.5', '0.000000000000000001', '0.00000000000000001', '0.12345678901234567', '0.012345678901234567', '000000000000000001.5', '1.500000000000000000', '1.50000000000000000', '-0.000000000000000', '18014398509481985', '1801439850948198.5', '180143985094819.85', '36028797018963970', '72057594037927945.0', '7205759403792794.5'];
// around every border: numbers just between two others, with one to four digits behind the point
for (let e = 49; e < 54; e++) for (let i = 0; i < 24; i++) { const n = 2 ** e + i * 3; for (const d of ['', '.5', '.25', '.75', '.125', '.0625', '.375', '.4999', '.5001']) texts.push(`${n}${d}`); }
for (let i = 0; i < 300; i++) { f64[0] = (i * 7919 % 1000 + 1) / 997 * 10 ** (i % 7 - 2); texts.push(String(f64[0]), `-${f64[0].toFixed(i % 12)}`, f64[0].toFixed(3), (i / 4).toFixed(2)); u64[0] += BigInt(i % 3); texts.push(`${f64[0]}`); }
const cut = (t) => ('<' + t + '>').slice(1, -1), linked = texts.map((t) => cut(t));

const ways = { Number: (t) => Number(t), plus: (t) => +t, minus: (t) => t - 0, float: (t) => parseFloat(t), int: (t) => parseInt(t), ten: (t) => parseInt(t, 10), method: (t) => Number.parseFloat(t), nan: (t) => isNaN(t), sum: (t) => parseFloat(t) + parseFloat(t) };
const told = (x) => { if (typeof x === 'boolean') return `${x}`; f64[0] = x === x ? x : NaN; return x === x ? u64[0].toString(16) : 'NaN'; };
const mix = (h, t) => { for (let i = 0; i < t.length; i++) h = Math.imul(h, 31) + t.charCodeAt(i) | 0; return h; };
for (const [name, f] of Object.entries(ways)) {
  const all = (l) => { const r = new Array(l.length); for (let i = 0; i < l.length; i++) r[i] = f(l[i]); return r; };
  let r; for (let k = 0; k < 20; k++) r = all(k & 1 ? texts : linked);
  console.log(name, r.slice(0, 76).map((x) => (Object.is(x, -0) ? '-0' : `${x}`)).join(' '), r.map(told).reduce(mix, 7));
}
// what a hot place then gets that is no text
const mixed = [1.5, -0, 7, true, null, undefined, NaN, Infinity, [2.5], { valueOf: () => 3, toString: () => '4.5x' }, '6.5', 12345.678];
const show = (f) => { const r = []; for (let k = 0; k < 40; k++) for (const x of mixed) { const v = f(x); if (k === 39) r.push(Object.is(v, -0) ? '-0' : v); } return r.join(' '); };
console.log(show((x) => parseFloat(x)), '|', show((x) => Number(x)), '|', show((x) => parseInt(x)));
const numbers = (l) => { let s = 0; for (let k = 0; k < 300; k++) for (const x of l) { const v = parseFloat(x); s += v; if (Object.is(v, -0)) s = NaN; } return s; };
console.log(numbers([1.5, 2, -0, 0.25, 1e-3]), numbers([1, 2, 3]));
// JSON has a grammar of its own: no zeros before, nothing without digits on both sides of the point
const json = [...texts, '0.0000000000000000001', '-0.0000000000000000001', '0.1234567890123456789', '0.12345678901234567890', '1.0000000000000000000', '00', '-00.5', '01.5', '0.5', '0.', '-0.5e1', '0e5', '1E-2', '1.5E+3', '1.5e', '-'];
const parsed = json.map((t) => { try { return told(JSON.parse(t)); } catch (e) { return `${e.name}: ${e.message}`; } });
console.log(parsed.reduce(mix, 7), parsed.slice(0, 24).join('|'), parsed.slice(-16).join('|'), JSON.stringify(JSON.parse(`{"a":[1.5,-0.25,0.0,12345678901234567.5 , -7],"b":0.1}`)));
// other bases: rounded once if the base is a power of two, however long the text, and like V8 for the others
let seed = 7; const below = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n), digits = '0123456789abcdefghijklmnopqrstuvwxyz';
for (const base of [2, 4, 8, 16, 32, 3, 7, 10, 20, 35, 36]) {
  let h = 7;
  for (let i = 0; i < 400; i++) {
    let t = ''; for (let k = 1 + below(i % 50 === 9 ? 1100 : 80); k > 0; k--) t += digits[below(5) ? below(base) : below(2) * (base - 1)];
    h = mix(h, `${parseInt(t, base)}`); const p = { 2: '0b', 8: '0o', 16: '0x' }[base];
    if (p) h = mix(h, `${Number(p + t)} ${(0, eval)(p + t)} ${base === 8 && t[0] !== '0' ? (0, eval)(`0${t}`) : ''}`);
  }
  console.log(base, h);
}
console.log(parseInt('0x20000000000001', 16), parseInt('100000000000000000000000000000000000000000000000000001', 2), 0x20000000000003, 0x20000000000001_8, 0x40000000000004000000, 0x20000000000001000001, parseInt('9007199254740993'), parseInt('-00012px'), parseInt('0b1'), parseInt('zz', 36), parseInt('9', 9), parseInt('-0'), parseInt('8'.repeat(400)), parseInt('f'.repeat(400), 16));
