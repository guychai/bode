// The methods of one context's DisposableStack work with the stacks of another, as those of all built-in classes do, and what
// toLocaleString() of Temporal's classes throws in a context is an error of the context.
const vm = require('node:vm');
const made = [0, 1].map(() => vm.runInContext('globalThis', vm.createContext({})));
const worlds = { main: globalThis, first: made[0], second: made[1] };
const whose = (v) => Object.keys(worlds).find((k) => v instanceof worlds[k].Object) ?? typeof v;
const tell = (name, work) => { try { console.log(name, work()); } catch (e) { console.log(name, 'throws', whose(e), e.name, e.message); } };

(async () => {
  for (const of of Object.keys(worlds)) for (const by of Object.keys(worlds)) {
    const log = [], make = () => new worlds[of].DisposableStack(), P = worlds[by].DisposableStack.prototype;
    const disposed = Object.getOwnPropertyDescriptor(P, 'disposed').get, one = make();
    P.defer.call(one, () => log.push('deferred'));
    P.adopt.call(one, 5, (v) => log.push(v));
    P.use.call(one, { [Symbol.dispose]() { log.push('used'); } });
    const moved = P.move.call(one);
    tell(`${by} with a stack of ${of}:`, () => [whose(moved), moved instanceof worlds[by].DisposableStack, disposed.call(one), disposed.call(moved), one.disposed].join());
    P.dispose.call(moved);
    tell('  after', () => [log, moved.disposed].join());
    tell('  used again', () => P.defer.call(moved, () => {}));
    tell('  a stack of the other kind', () => P.use.call(new worlds[of].AsyncDisposableStack(), null));

    const A = worlds[by].AsyncDisposableStack.prototype, other = new worlds[of].AsyncDisposableStack();
    A.defer.call(other, async () => log.push('async'));
    const next = A.move.call(other), done = A.disposeAsync.call(next);
    await done;
    tell('  async', () => [whose(next), whose(done), log.at(-1), next.disposed, other.disposed].join());
    await A.disposeAsync.call(make()).catch((e) => console.log('  not async:', whose(e), e.message));
  }
  // (nothing to see of how it is kept)
  console.log(Reflect.ownKeys(new made[0].DisposableStack()).length, Object.getPrototypeOf(made[0].DisposableStack) === made[0].Function.prototype);
  class Mine extends made[0].DisposableStack {}
  tell('derived', () => { using s = new Mine(); DisposableStack.prototype.defer.call(s, () => console.log('left')); return whose(s); });
  tell('a proxy', () => DisposableStack.prototype.dispose.call(new Proxy(new DisposableStack(), {})));

  for (const text of ['new Temporal.PlainDate(2020, 1, 1)', 'new Temporal.Duration(1)', 'new Temporal.Instant(0n)', 'new Temporal.PlainTime(1)', 'new Temporal.PlainYearMonth(2020, 1)'])
    for (const k of Object.keys(worlds)) tell(`${k} ${text}`, () => worlds[k].eval(text).toLocaleString('x-'));
  console.log(made[0].eval('new Temporal.PlainDate(2020, 1, 2).toLocaleString("en-US")'), made[1].eval('new Temporal.Duration(1, 2).toLocaleString("en-US")'));
})();
