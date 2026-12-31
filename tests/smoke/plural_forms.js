// Which form of a noun goes with a number: in some languages zeros after the decimal point make a difference (1 litro, 1,00 litros), and long numbers end like short ones. Compared with Node.
const { createHash } = require('node:crypto');
const languages = 'af am ar az be bg bn br bs ca cs cy da de el en es et eu fa fi fil fr ga gd gl gu gv he hi hr hsb hu hy id is it ja ka kk km kn ko kw ky lag lt lv mk ml mn mr ms mt nb ne nl or pa pl ps pt pt-PT ro ru se sh shi si sk sl sq sr sv sw ta te th tk tr tzm uk ur uz vi zh zu'.split(' ');
const numbers = [...Array(121).keys(), 200, 1000, 1001, 2000, 21000, 1e5, 1e6, 1000001, 3e6, 1e14, 1e15, 1e15 + 1, 2e15, 1e15 + 12, 0.1, 0.2, 0.5, 0.11, 0.01, 1.1, 1.5, 1.21, 2.1, 5.6, 10.1, 11.1, 100.3];
const all = createHash('sha256');
for (const l of languages) {
  for (const type of ['cardinal', 'ordinal']) {
    for (const minimumFractionDigits of [0, 1, 2, 3]) { const r = new Intl.PluralRules(l, { type, minimumFractionDigits }); all.update(`${l} ${numbers.map((n) => r.select(n))}`); }
  }
}
console.log(all.digest('hex').slice(0, 16));
const litres = (l, n) => new Intl.NumberFormat(l, { style: 'unit', unit: 'liter', unitDisplay: 'long', minimumFractionDigits: n }).format(1);
console.log(litres('es', 0), litres('es', 2), litres('pt-PT', 0), litres('pt-PT', 2), litres('fr', 2));
