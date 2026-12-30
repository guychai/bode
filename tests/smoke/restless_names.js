'use strict';
// A name that prototypes get and lose all the time, as the context of a suite in mocha does with `currentTest`: whoever reads it through them sees what is there now, and
// machine code of others stays.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');

function Context() {}
Context.prototype.runnable = function() { return this._runnable; };
const root = new Context();
root._runnable = 7;
const kid = Object.create(root), other = Object.create(kid);
kid.own = 1;
const list = Object.create(root);
Object.setPrototypeOf(list, root);

const read = (o) => o.current;
const has = (o) => 'current' in o;
const any = (o, k) => o[k];
const call = (o) => o.current?.();
const of = (o) => { const { current = 'none' } = o; return current; };
const put = (o, v) => { o.current = v; };
const work = (o, n) => { let s = 0; for (let i = 0; i < n; i++) s += o.runnable(); return s; };

/** What everyone says who can read the name of `o`. */
function all(o, value, n) {
  for (let i = 0; i < n; i++) {
    assert.strictEqual(read(o), value);
    assert.strictEqual(any(o, 'current'), value);
    assert.strictEqual(has(o), value !== undefined);
    assert.strictEqual(of(o), value === undefined ? 'none' : value);
    if (typeof value === 'function') assert.strictEqual(call(o), value());
  }
}

if (process.argv[2] === 'child') {
  let s = 0;
  for (let i = 0; i < 200; i++) {
    root.current = i;
    s += read(kid) + work(kid, 1000);
    delete root.current;
    s += read(kid) === undefined ? 1 : 0;
  }
  console.log(s);
} else {
  for (let turn = 0; turn < 40; turn++) {
    const n = turn % 8 === 7 ? 400 : 5;
    for (const o of [root, kid, other, list]) all(o, undefined, n);
    const f = () => turn;
    root.current = f;
    for (const o of [root, kid, other, list]) all(o, f, n);
    root.current = turn;
    for (const o of [root, kid, other, list]) all(o, turn, n);
    // nearer ones hide it
    kid.current = 'kid';
    all(kid, 'kid', n); all(other, 'kid', n); all(root, turn, n); all(list, turn, n);
    delete root.current;
    all(other, 'kid', n); all(list, undefined, n);
    delete kid.current;
    all(other, undefined, n);
  }
  // a setter or something read-only on the way counts at once, for a name that comes and goes too
  for (let i = 0; i < 300; i++) { const o = Object.create(root); put(o, i); assert.strictEqual(Object.hasOwn(o, 'current'), true); }
  for (let turn = 0; turn < 10; turn++) {
    let got;
    Object.defineProperty(root, 'current', { configurable: true, get: () => 'got', set: (v) => { got = v; } });
    all(kid, 'got', 20);
    const o = Object.create(root);
    put(o, turn);
    assert.strictEqual(got, turn);
    assert.strictEqual(Object.hasOwn(o, 'current'), false);
    delete root.current;
    Object.defineProperty(root, 'current', { configurable: true, value: 1 });
    assert.throws(() => put(Object.create(root), 2), TypeError);
    all(kid, 1, 20);
    delete root.current;
    const p = Object.create(root);
    put(p, turn);
    assert.strictEqual(p.current, turn);
    all(kid, undefined, 20);
  }
  // the prototypes of primitive values and of arrays
  const length2 = (v) => v.later;
  for (let turn = 0; turn < 30; turn++) {
    for (const [proto, v] of [[String.prototype, 'a'], [Number.prototype, 1], [Array.prototype, [1]], [Object.prototype, 'b'], [Object.prototype, {}]]) {
      for (let i = 0; i < 40; i++) assert.strictEqual(length2(v), undefined);
      proto.later = turn;
      for (let i = 0; i < 40; i++) assert.strictEqual(length2(v), turn);
      delete proto.later;
    }
  }
  // machine code is not made again each time
  const r = spawnSync(process.execPath, [__filename, 'child'], { encoding: 'utf8', env: { ...process.env, BODE_JIT: 'log' } });
  assert.strictEqual(r.stdout, `${200 * 199 / 2 + 200 * 7000 + 200}\n`);
  const changes = / (\d+) changes, /.exec(r.stderr);
  if (changes) assert(Number(changes[1]) < 20, `${changes[1]} times all was outdated`);
}
