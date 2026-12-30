// Texts that grow at their front, over and over: no collection for each step.
const n = 100000, t = performance.now();
let s = '', u = '';
for (let i = 0; i < n; i++) { s = 'abcdefghijklmnopqrstuvwxyz' + s; u = 'abcdefghijklmnopqrstuvwxyz' + u; }
console.log(s.length, s === u, s.charCodeAt(27), s.endsWith('xyz'), s.indexOf('zab'));
console.log(performance.now() - t < 3000); // (13 s before)
