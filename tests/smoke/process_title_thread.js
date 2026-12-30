// process.title is also what the system calls the thread (`ps -A`, top), cut to 15 bytes; in a worker it is for the worker only.
'use strict';
const { readFileSync } = require('node:fs'), { Worker } = require('node:worker_threads');
const show = () => console.log(JSON.stringify([readFileSync('/proc/self/comm', 'utf8'), process.title.slice(0, 24)]));
for (const title of ['node )\n(worker', 'a much longer title than sixteen', '', 'x', 'été']) { process.title = title; show(); }
new Worker('process.title = "from a worker"; console.log(process.title)', { eval: true }).on('exit', show);
