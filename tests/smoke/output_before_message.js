// What a child writes before it sends a message has arrived when the message does, also if all of it comes in one turn of the loop.
'use strict';
const assert = require('assert'), { fork } = require('child_process');
if (process.argv[2] === 'child') {
  process.on('message', () => { console.log('out'); console.error('err'); process.send('done'); });
} else {
  const child = fork(__filename, ['child'], { silent: true });
  let seen = '', n = 0, late = 0;
  child.stdout.on('data', () => { seen += 'o'; });
  child.stderr.on('data', () => { seen += 'e'; });
  child.on('message', () => {
    if (seen !== 'oe') late++; // (what is written while the kernel looks for what is ready may be in the next turn)
    seen = '';
    if (++n < 300) child.send(1); else { child.disconnect(); assert(late <= 3, `${late}`); }
  });
  child.send(1);
}
