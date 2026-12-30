'use strict';
// Marks below a letter, those above it, and the letters whose dot goes when a mark is put above them.
const ranges = (text) => {
  let at = 0;
  return `[${text.split(' ').map((r) => { const [skip, more = '0'] = r.split('.'), from = at + parseInt(skip, 16); at = from + parseInt(more, 16); return `\\u{${from.toString(16)}}-\\u{${at.toString(16)}}`; }).join('')}]`;
};
const below = ranges('315.27 9 2.2 4.1 5.3 2.2 2.6 22f 5 4.1 7.5 3 3.1 2.d 2 2.1 3 2 51.2 31.7 3.1 6 3 11 73 7 3 24 20 3 3.2 2.1 2 4 2 2 2 aa b 5c.2 3e.2 34.4 10 3 3 4.5 4 3.1 42 11 5 6a 11 6f 11 6f 11 6f 11 80 6f 11 8.1 66 11 6e.1 11 7d 6e.2 e.3 6d.2 e.3 4d.1 1c 2 2 38.1 2 6.3 3 4 42 71 2.1 53 687.1 1f 9e d7 90 2 dd 48 1f 36.5 3 2.1 3.1 6 6a 10 28 3e.1 3b c.1 44 9d.5 3.3 3.6 5 d5 8 3.3 26.4 2.1 2 2d3.1 5.2 b.1 2 2.5 c90 2ab.5 6a.1 776c 26 98 67.2 26 60 d f4 42 f7 4f31 309.6 3d0 e3 72d 2c.1 5 a7 417.2 47.1 4 2.3 33 2 c1 2a f 3a.1 79.1 3f 4d a 6b.1 b3.1 51.1 11 81.2 72 4 7c.1 fc.1 7f 77.1 74 10e.1 103.1 5 9d 54 13 52 1a6 103 2.1 52 1aa.1 41ed 9c1.4 4fc.1 4cad 14c7.4 4.5 9.7 8.1 1361.2 101 2e1.6 74');
const above = ranges('300.14 29.7 2 4.2 4.2 5 4 8.c 114.4 10b.3 2.2 3.5 7.1 2.1 3 15 4c.7 3c.1 3.4 2.1 78.6 3.3 2 3.1 3.1 44 2.1 2.1 4 3 2.2 2 2 2 2.1 a1.6 2 23.3 2.8 2.2 2.4 6a.1 4.3 2b.4 6.d 3.1 2.1 2.2 7.2 2.1 3.4 52 2.1 aa 584.1 3.1 3d6.2 47e 15d dd 5e.7 34.4 7.1 5.1 3.4 2.3 9d 2.6 15d.2 8.1 5 14 4.1 c7.1 2.6 2.1 5.24 6 3 2d2.1 3.3 4.1 5 6 2 7 bff.2 ef.1f 7870 5.9 21.1 51.1 1ef.11 1bf 2.1 4.1 6.1 2 535f.6 8.1 547.4 695 29 ad 23f.3 42.4 13e.1 9c.2 2 36 2 17c.2 264.6 4.4 ea 56d2.6 664f.4 21.3 95.2 dbc.6 2.10 3.6 2.1 2.4 65 a1.6 178 3e.3 200 ff 356.5');
const softDotted = new RegExp(`((?:[ij\\u012f\\u0249\\u0268\\u029d\\u02b2\\u03f3\\u0456\\u0458\\u1d62\\u1d96\\u1da4\\u1da8\\u1e2d\\u1ecb\\u2071\\u2148\\u2149\\u2c7c]|[\\u{1d422}\\u{1d423}\\u{1d456}\\u{1d457}\\u{1d48a}\\u{1d48b}\\u{1d4be}\\u{1d4bf}\\u{1d4f2}\\u{1d4f3}\\u{1d526}\\u{1d527}\\u{1d55a}\\u{1d55b}\\u{1d58e}\\u{1d58f}\\u{1d5c2}\\u{1d5c3}\\u{1d5f6}\\u{1d5f7}\\u{1d62a}\\u{1d62b}\\u{1d65e}\\u{1d65f}\\u{1d692}\\u{1d693}])${below}*)\\u0307`, 'gu');

module.exports = { below, above, softDotted };
