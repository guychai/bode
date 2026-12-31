// Lower and upper case of the same texts over and over, which are remembered between collections.
const names = ['Content-Type', 'content-type', 'X-By', 'ETag', '', 'A', 'z', 'Straße', 'İ', 'ÀÉ', 'Set-Cookie', 'x'.repeat(32) + 'Y', 'x'.repeat(31) + 'Y', 'K-' + 'é'];
const headers = { 'content-type': 1, 'x-by': 2, etag: 3, 'set-cookie': 4 };
let sum = 0, bad = 0;
for (let i = 0; i < 60000; i++) {
  const n = names[i % names.length], low = n.toLowerCase(), up = n.toUpperCase();
  if (low.toUpperCase() !== up && n !== 'İ') bad++;
  if (up.toLowerCase() !== low && n !== 'Straße' && n !== 'İ') bad++;
  sum = (sum + (headers[low] ?? 0) * 3 + (headers[up.toLowerCase()] ?? 5) + low.length + up.length) | 0;
  const made = `Name-${i % 700}`, m = made.toLowerCase();
  if (m !== 'name-' + i % 700 || made !== `Name-${i % 700}` || m.toUpperCase() !== `NAME-${i % 700}`) bad++;
  if (i % 9000 === 0) globalThis.gc?.();
}
console.log(sum, bad);
