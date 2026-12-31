// Headers made of other Headers, by the short way and by the iterators of programs.
const assert = require('node:assert');
const from = new Headers([['B', '2'], ['a', '1'], ['Set-Cookie', 'x=1'], ['set-cookie', 'y=2'], ['A', '3']]);
const want = [['a', '1, 3'], ['b', '2'], ['set-cookie', 'x=1'], ['set-cookie', 'y=2']];
for (let i = 0; i < 300; i++) {
  const to = new Headers(from);
  assert.deepStrictEqual([...to], want); assert.deepStrictEqual(to.getSetCookie(), ['x=1', 'y=2']);
  to.set('b', 'other'); to.append('c', `${i}`);
  assert.deepStrictEqual([...from], want); assert.strictEqual(from.get('b'), '2');
}
assert.deepStrictEqual([...new Headers(new Headers())], []);
assert.deepStrictEqual([...new Request('http://a.b/', { headers: from }).headers], want);
assert.deepStrictEqual([...new Response(null, { headers: from }).headers], want);
// an iterator of its own counts
class Own extends Headers { *[Symbol.iterator]() { yield ['own', '1']; } }
assert.deepStrictEqual([...Headers.prototype.entries.call(new Headers(new Own(from)))], [['own', '1']]);
const one = new Headers(from); one[Symbol.iterator] = function* () { yield ['mine', '2']; };
assert.deepStrictEqual([...new Headers(one)], [['mine', '2']]);
class Entries extends Headers { entries() { throw new Error('nobody asks'); } }
assert.deepStrictEqual([...new Headers(new Entries(from))], want);
assert.deepStrictEqual([...new Headers(new Map([['q', 'r']]))], [['q', 'r']]);
assert.throws(() => new Headers(new Proxy(from, {})), TypeError);
assert.throws(() => new Headers(Object.create(from)), TypeError);
assert.throws(() => new Headers({ [Symbol.iterator]: 5 }), TypeError);
console.log('ok');
