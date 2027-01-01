// Edges of the mocks and fake timers of node:test.
const { mock } = require('node:test');
const { inspect } = require('node:util');
const say = (label, f) => { let r; try { r = inspect(f(), { breakLength: Infinity }); } catch (e) { r = `throws ${e.name} ${e.code} ${e.message}`; } console.log(label, r); mock.restoreAll(); mock.timers.reset(); };
const { timers } = mock;

say('members', () => [Object.getOwnPropertyNames(mock.constructor.prototype), Object.getOwnPropertyNames(timers.constructor.prototype)]);
say('twice', () => { const o = { f: () => 1 }; mock.method(o, 'f', () => 2); mock.method(o, 'f', () => 3); mock.restoreAll(); return o.f(); });
say('kept', () => { const o = { f: () => 1 }, f = mock.method(o, 'f', () => 2, { times: 1 }); return [f(), f(), o.f()]; });
say('function', () => mock.property(() => {}, 'name', 1));
say('getter', () => mock.getter({ get x() { return 1; } }, 'x', () => 2, { getter: 5 }));
for (const time of [null, 'x', true, -1, 5n]) say(`tick ${String(time)}`, () => { timers.enable(); return timers.tick(time); });
for (const o of [{ now: null }, { apis: 0 }, { now: -1 }, { now: NaN }, { now: 'x' }, { apis: ['x'] }, { apis: 'Date' }]) say(`enable ${inspect(o)}`, () => { timers.enable(o); return Date.now(); });
say('timer', () => { timers.enable({ apis: ['setTimeout', 'setInterval'], now: 100 }); const t = [setTimeout(Math.abs, 10, 1, 2), setInterval(Math.abs, 5)]; timers.tick(6); const seen = inspect(t); clearInterval(t[1].id); clearInterval(t[1]); timers.tick(50); return [seen, t]; });
say('order', () => {
  timers.enable();
  const seen = [], see = (x) => () => seen.push(x, Date.now());
  setTimeout(see('b'), 20); setTimeout(see('a'), 10); setImmediate(see('now')); const i = setInterval(see('i'), 8); setTimeout(() => clearInterval(i), 17);
  timers.tick(9); timers.tick(30);
  return seen;
});
say('signal', () => { timers.enable(); const s = AbortSignal.timeout(5); timers.tick(5); return [s.aborted, s.reason.name]; });
say('delay', () => { timers.enable(); return AbortSignal.timeout(-1); });
