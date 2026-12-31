'use strict';
// What Promise.withResolvers gives, and promises with none, one and many that wait for them, in hot code too.
const show = (o) => JSON.stringify(Object.entries(Object.getOwnPropertyDescriptors(o)).map(([k, d]) => [k, typeof d.value, d.writable, d.enumerable, d.configurable]));
const one = Promise.withResolvers();
console.log(show(one), Object.getPrototypeOf(one) === Object.prototype, one.resolve.length, one.reject.length, one.resolve.name === '', one.promise instanceof Promise);
one.more = 1; delete one.reject; console.log(Object.keys(one));
class Sub extends Promise {}
const sub = Sub.withResolvers(); console.log(show(sub), sub.promise instanceof Sub);
for (const c of [undefined, 1, {}, () => 1]) { try { Promise.withResolvers.call(c); } catch (e) { console.log(e.name, e.message); } }
// a program that has setters of these names on Object.prototype does not see them
for (const name of ['promise', 'resolve', 'reject']) Object.defineProperty(Object.prototype, name, { set() { console.log('set', name); }, get() { return 'theirs'; }, configurable: true });
console.log(show(Promise.withResolvers()));
for (const name of ['promise', 'resolve', 'reject']) delete Object.prototype[name];
console.log(show(Promise.withResolvers()));

const said = [], say = (t) => (v) => { said.push(`${t}:${v}`); return v; };
async function main() {
  for (const waiting of [0, 1, 2, 3, 9]) {
    for (const ends of ['resolve', 'reject']) {
      const w = Promise.withResolvers();
      for (let i = 0; i < waiting; i++) {
        if (i % 3 === 0) w.promise.then(say(`then${i}`), say(`failed${i}`));
        else if (i % 3 === 1) w.promise.finally(say(`finally${i}`)).catch(say(`after finally${i}`));
        else (async () => { try { say(`await${i}`)(await w.promise); } catch (e) { say(`caught${i}`)(e); } })();
      }
      const all = [Promise.all([w.promise, 1]), Promise.allSettled([w.promise]), Promise.race([w.promise])].map((p) => p.then(say('all'), say('not all')));
      w[ends](`${ends} ${waiting}`); w.resolve('too late'); w.reject('too late');
      await Promise.all(all);
    }
  }
  console.log(said.join('\n'));
  let sum = 0;
  for (let round = 0; round < 30; round++) {
    const waits = [];
    for (let i = 0; i < 200; i++) {
      const { promise, resolve, reject } = Promise.withResolvers();
      promise.then((v) => { sum += v; }, (v) => { sum -= v; });
      if (i % 4 === 0) promise.then((v) => { sum += v; }, () => {});
      let ok; const p = new Promise((r) => { ok = r; }); waits.push(p.then((v) => { sum += v; }));
      if (i % 5 === 0) reject(3); else resolve(i);
      ok(1);
    }
    await Promise.all(waits);
  }
  console.log(sum);
}
main();
