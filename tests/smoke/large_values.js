// Large values that nobody has any more are gone after the next collection, not one round later: memory holds the one in use, the one that is made, and
// a few that are dead (the collector may still find their numbers on the native stack).
'use strict';
const PIECE = 32;
const bytes = PIECE << 20;
const text = 'ab'.repeat(bytes >> 2);
const ways = {
  buffers: (i) => Buffer.alloc(bytes, i),
  'typed arrays': (i) => new Float64Array(bytes >> 3).fill(i),
  strings: (i) => [text, i].join(''),
};
const name = process.argv[2];
if (name) {
  const start = process.memoryUsage.rss();
  let kept, n = 0;
  for (let i = 0; i < 40; i++) {
    kept = ways[name](i);
    n += kept.length;
    for (let j = 0, o; j < 1000; j++) o = { j };
  }
  console.log(Math.round((process.resourceUsage().maxRSS * 1024 - start) / 1048576 / PIECE * 10) / 10);
} else {
  const { execFileSync } = require('node:child_process');
  const most = Object.keys(ways).map((way) => [way, Number(execFileSync(process.execPath, [__filename, way], { encoding: 'utf8' }))]);
  const over = most.filter(([, pieces]) => pieces > 6.5);
  console.log(over.length ? `too much memory: ${over.map(([way, pieces]) => `${way} ${pieces} pieces`).join(', ')}` : 'ok');
  process.exitCode = over.length ? 1 : 0;
}
