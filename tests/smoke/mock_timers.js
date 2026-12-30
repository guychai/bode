// The rules of node:test's clock: what is due at once, in which order, and that nothing is said about it.
'use strict';
const assert = require('assert'), { mock } = require('node:test');
process.on('warning', (w) => { throw w; });
const log = [], taken = () => log.splice(0).join(), say = (x) => () => log.push(x);
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'setImmediate', 'Date'], now: 1000 });
setTimeout(say('zero'), 0); setTimeout(say('below'), -100); setImmediate(say('immediate')); setTimeout(say('far'), 2 ** 40);
mock.timers.tick(0);
assert.strictEqual(taken(), 'below,immediate,zero');
setTimeout(say('late'), 0); mock.timers.tick(1); assert.strictEqual(taken(), 'late,far');
setTimeout(say('none'));
mock.timers.tick(0);
assert.strictEqual(taken(), 'none');
const often = setInterval(say('i'), 10); // (it keeps its place among those of the same time)
setTimeout(say('t20'), 20); setTimeout(say('t30'), 30);
mock.timers.tick(30);
assert.strictEqual(taken(), 'i,i,t20,i,t30');
clearInterval(often);
const kept = setTimeout(say('kept'), 10);
mock.timers.tick(5); kept.refresh(); mock.timers.tick(5);
assert.strictEqual(taken(), 'kept');
mock.timers.reset();
