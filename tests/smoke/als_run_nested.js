'use strict';
// AsyncLocalStorage: what a function that run() calls does to the same store or to others stays or goes as in Node
const { AsyncLocalStorage, AsyncResource } = require('node:async_hooks');
const a = new AsyncLocalStorage(), b = new AsyncLocalStorage(), d = new AsyncLocalStorage({ defaultValue: 'usual' });
const see = (what) => console.log(what, a.getStore(), b.getStore(), d.getStore());
const later = [];
see('start');
for (let i = 0; i < 300; i++) if (a.run(i, () => b.run(-i, () => a.getStore() + b.getStore())) !== 0) console.log('wrong', i);
a.run(1, () => { see('in a'); b.run(2, () => { see('in both'); d.run(3, () => see('in all')); see('after d'); }); see('after b'); });
see('after a');
a.run(1, () => { b.enterWith('entered'); see('entered b'); });
see('b stays');
a.run(2, () => { a.enterWith('other'); see('entered a'); });
see('a goes');
a.run(3, () => { b.disable(); see('b disabled'); });
see('b is gone');
b.enterWith('again');
a.run(4, () => { a.disable(); see('a disabled'); });
see('a after that');
b.run('again', () => see('the same value'));
try { a.run(5, () => { b.enterWith(6); throw new Error('thrown'); }); } catch (e) { see(e.message); }
a.run(6, () => a.exit(() => { see('exit'); later.push(AsyncResource.bind(() => see('bound in exit'))); }));
d.run('x', () => { d.disable(); see('d disabled'); });
see('d after that');
a.run(7, () => { setTimeout(() => see('timer'), 1); Promise.resolve().then(() => see('reaction')); (async () => { await null; see('await'); a.enterWith(8); await null; see('await, entered'); })(); process.nextTick(() => see('tick')); });
see('end');
for (const f of later) f();
