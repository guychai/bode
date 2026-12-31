'use strict';
// Numbers with a fraction as texts in hot code: the shortest digits that mean the number, near all borders of the ways that make them, and back.
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const beside = (x, d) => { f64[0] = x; u64[0] += BigInt(d); return f64[0]; };
const xs = [0, -0, 0.1, 0.2, 0.3, 0.1 + 0.2, 0.5, 0.25, 0.75, 1.5, 2.5, 4.35, 1.005, 1 / 3, 2 / 3, 10 / 3, 1e5 / 3, 123.456, 99.99, 0.000001, 0.0000015, 0.00001, 0.001, 1.1, 1e21, 1.5e21, 123456789.125, 4503599627370495.5, 4503599627370496.5, 9007199254740991,
  9007199254740992, 9007199254740993, 1e16, 1e17, 1.7976931348623157e308, 5e-324, 2.2250738585072014e-308, 2.225073858507201e-308, NaN, Infinity, -Infinity, 5e-7, 1e-7, 1.234e-7, 1e23, 9.5367431640625e-7, 100.5, 1000.25, 65535.0625, 0.30000000000000004, 1.0000000000000002, 0.9999999999999999];
for (let e = -24; e < 56; e++) for (const d of [-2, -1, 0, 1, 2]) { xs.push(beside(2 ** e, d)); if (e > -20 && e < 22) xs.push(beside(10 ** e, d)); }
for (let i = 0; i < 40; i++) xs.push(i / 8, i / 10, i / 100, i * 1.1, (i * 977 % 1000) / 7, 2 ** (i - 10) / 3);
xs.push(...xs.map((x) => -x));

const ways = {
  string: (x) => String(x), method: (x) => x.toString(), ten: (x) => x.toString(10), template: (x) => `${x}`, before: (x) => (x + ':').slice(0, -1), behind: (x) => (':' + x).slice(1),
  both: (x) => { const t = x + 'px' + x; return t.slice(0, t.indexOf('p')); }, key: (x) => Object.keys({ [x]: 1 })[0], list: (x) => [x].join(), json: (x) => (Number.isFinite(x) ? JSON.stringify([x]).slice(1, -1) : String(x)), text: (x) => { let s = ''; s += x; return s; },
};
const all = (f) => { const r = []; for (const x of xs) r.push(f(x)); return r; };
const first = xs.map(String);
for (const [name, f] of Object.entries(ways)) {
  let r; for (let k = 0; k < 12; k++) r = all(f);
  const bad = r.map((t, i) => (t === first[i] || (t === '0' && first[i] === '-0') ? '' : `${first[i]} ${t}`)).filter(Boolean);
  console.log(name, bad.length, bad.slice(0, 5).join());
}
console.log(first.join(' '));

// every text means its number, and no shorter one does
let wrong = 0;
const back = (t, x) => Object.is(Number(t), x) && parseFloat(t) === x && JSON.parse(t) === x && +` ${t}\n` === x;
for (let k = 0; k < 4; k++) for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]) && xs[i] !== 0 && !back(first[i], xs[i])) wrong++;
console.log('back', wrong);

// digits that are asked for: halves, what rounds up to one digit more, and many
const rounded = (x) => [0, 1, 2, 3, 6, 10, 17, 20, 25].map((n) => x.toFixed(n)).concat([1, 2, 3, 6, 15, 17, 18, 19, 21, 30].map((n) => x.toPrecision(n)), [0, 1, 2, 5, 16, 17, 18, 20].map((n) => x.toExponential(n)), x.toExponential());
for (const x of [0.5, 1.5, 2.5, 1.25, 1.45, 1.005, 10.235, 9.5, 99.5, 999.5, 9.995, 0.05, 0.000051, 25, 125, 1234.5678, 0.1, 1e20, 123456789012345680000, 999999999999999900000, 1e21, 5e-324, 1e-10, 1.7976931348623157e308, 2 ** 63, 2 ** 64, 0, -0, -1.5, -0.0000001, 4.5e15, 8.345e-8]) console.log(rounded(x).join(' '));

// texts with more digits than decide, just between two numbers, and at the ends
for (const t of ['9007199254740993', '9007199254740993.0000000000000000000000001', '9007199254740992.9999999999999999999', '9007199254740995', '0.500000000000000166533453693773481063544750213623046875', '1.00000000000000011102230246251565404236316680908203125', '1.00000000000000011102230246251565404236316680908203124',
  '1.00000000000000011102230246251565404236316680908203126', '2.4703282292062327e-324', '2.4703282292062328e-324', '4.9e-324', '1e-400', '1e400', '1.7976931348623158e308', '1.7976931348623159e308', '179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880',
  '2.2250738585072011e-308', '2.2250738585072012e-308', '0.' + '0'.repeat(400) + '1e401', '1' + '0'.repeat(400) + 'e-400', '123456789012345678901234567890e-20', '1e', '1e+', '.', '.5', '5.', '+.5e1', '-.5e-1', '1e5.5', '1_0', '0x', '1e99999999999', '1e-99999999999', '0e99999999999', '-0', '-0.0e5', '00012', '8.5e+0002', ' 12 ', '12 3'])
  console.log(t.length > 40 ? `${t.slice(0, 37)}...` : t, [Number(t), parseFloat(t)].map((x) => (Object.is(x, -0) ? '-0' : x)).join(' '));

// the same in hot code, for each number of digits that is constant there
let digest = 0;
const add = (s) => { for (let i = 0; i < s.length; i++) digest = Math.imul(digest, 31) + s.charCodeAt(i) | 0; };
const halves = xs.slice(); for (let n = 1; n < 16; n++) for (let i = 1; i < 12; i++) halves.push((i * 2 + 1) / 2 ** (n + 1), (i + 0.5) / 10 ** n, 9.5 / 10 ** n, 99999.95, i * 1e15 + 0.5, 2 ** 52 / i, i / 2 ** (n * 8));
for (let n = 0; n < 18; n++) {
  const f = new Function('x', `return x.toFixed(${n});`), g = (x) => x.toFixed(n);
  let bad = 0; for (let k = 0; k < 8; k++) for (const x of halves) { const s = f(x); if (s !== g(x)) bad++; if (k > 6) add(s); }
  console.log('fixed', n, bad, digest, f(1.005), f(-0.04), f(-0), f(2.5), f(1e21), f(NaN));
}
console.log(((x) => { const r = []; for (let i = 0; i < 300; i++) r.push((i % 60 === 59 ? { toFixed: () => 'own' } : i % 7 ? i / x : i).toFixed(2)); return r.join(' '); })(8));
// integers around every power of ten, and what they are beside other texts
{ const whole = []; for (let e = 0; e < 16; e++) for (let d = -3; d < 4; d++) whole.push(10 ** e + d, -(10 ** e) - d, 7 * 10 ** e + d);
  for (let i = 0; i < 3000; i++) whole.push(i * 33333 % 100000007);
  let bad = 0; const text = (x) => `${x}`, sum = (x) => x + ';', right = whole.map((x) => BigInt(x).toString());
  for (let k = 0; k < 30; k++) for (let i = 0; i < whole.length; i++) if (text(whole[i]) !== right[i] || sum(whole[i]) !== right[i] + ';') bad++;
  console.log(whole.length, bad); }
