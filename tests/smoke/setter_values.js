'use strict';
// Assignments whose value is used, by name and by a computed one, where the property is a setter: the value is what was assigned, whatever the setter gives or does.
const assert = require('assert');

function delegate(proto, target, name) {
  Object.defineProperty(proto, name, {
    configurable: true,
    get() { return this[target][name]; },
    set(v) { return this[target][name] = v; },
  });
}

class Answer {
  constructor() { this.kept = {}; this.calls = 0; }
  get body() { return this.kept.body; }
  set body(v) { this.calls++; this.kept.body = v; return 'not this'; }
  set status(v) { this.calls++; this.kept.status = v; }
  get status() { return this.kept.status; }
}
const context = {};
for (const name of ['body', 'status', 'plain']) delegate(context, 'answer', name);

const byKey = (o, k, v) => o[k] = v;
const byName = (o, v) => o.body = v;
function twice(o, p, k, v) { return o[k] = p[k] = v; }
function chain(o, v) { o.a = o.body = o.b = v; return o; }
function nothing(o, k) { return o[k] = undefined; }
function constant(o, k) { return o[k] = 'constant'; }
function drops(o, k, v) { o[k] = v; }

function round(i) {
  const c = Object.create(context);
  c.answer = new Answer();
  assert.strictEqual(c.body = i, i);
  assert.strictEqual(byKey(c, 'body', i + 1), i + 1);
  assert.strictEqual(byKey(c, 'status', 'x' + i), 'x' + i);
  assert.strictEqual(byKey(c, 'plain', null), null);
  assert.strictEqual(c.body, i + 1);
  assert.strictEqual(c.answer.calls, 3);
  assert.strictEqual(byKey(c.answer, 'body', c), c);
  assert.strictEqual(byName(c.answer, -i), -i);
  const other = new Answer();
  assert.strictEqual(twice(c.answer, other, i & 1 ? 'body' : 'status', i / 2), i / 2);
  assert.strictEqual(other.calls, 1);
  assert.strictEqual(chain(other, i).b, i);
  assert.strictEqual(other.a, i);
  assert.strictEqual(other.body, i);
  assert.strictEqual(nothing(other, 'body'), undefined);
  assert.strictEqual(other.body, undefined);
  assert.strictEqual(constant(other, 'body'), 'constant');
  assert.strictEqual(other.body, 'constant');
  drops(other, 'status', i);
  assert.strictEqual(other.status, i);
  return c;
}
for (let i = 0; i < 600; i++) round(i);

// a variable that the setter changes
function seen(o, v) { o.change = () => { v = 'changed'; }; const given = o.x = v; return [given, v]; }
const changer = { set x(v) { this.change(); } };
for (let i = 0; i < 300; i++) assert.deepStrictEqual(seen(changer, i), [i, 'changed']);
const sloppy = new Function('o', 'v', 'o.args = arguments; return o.x = v;');
const throughArguments = { set x(v) { this.args[1] = 'changed'; } };
for (let i = 0; i < 300; i++) assert.strictEqual(sloppy(throughArguments, i), i);

// setters that throw, that are not there, and elements
const fails = { set x(v) { if (v === 250) throw new RangeError('no ' + v); }, get only() { return 1; } };
let thrown = 0;
for (let i = 0; i < 300; i++) {
  try { assert.strictEqual(byKey(fails, 'x', i), i); } catch (e) { thrown++; assert.strictEqual(e.message, 'no 250'); }
  assert.throws(() => byKey(fails, 'only', i), TypeError);
}
assert.strictEqual(thrown, 1);
const list = [];
Object.defineProperty(list, 3, { set(v) { list.got = v; }, get() { return 'three'; }, configurable: true });
const holds = { set 7(v) { this.got = v; } };
for (let i = 0; i < 300; i++) {
  assert.strictEqual(byKey(list, 3, i), i);
  assert.strictEqual(byKey(list, i % 3, i), i);
  assert.strictEqual(byKey(holds, 7, i), i);
  assert.strictEqual(byKey(holds, '7', -i), -i);
  assert.strictEqual(list.got + holds.got, 0);
}
// after a setter, one that is not there: what an earlier look noted must not be called
const plain = {};
for (let i = 0; i < 300; i++) {
  byKey(holds, 7, i);
  byKey(plain, 'n' + (i % 40), i);
  byKey(plain, i % 50, i);
  assert.strictEqual(holds.got, i);
}
// __proto__ has a native one
for (let i = 0; i < 300; i++) {
  const o = {}, p = { i };
  assert.strictEqual(byKey(o, '__proto__', p), p);
  assert.strictEqual(o.i, i);
}
// a proxy of an object with a setter: that gets the proxy
const receivers = new Set();
const behind = { set x(v) { receivers.add(this); } };
const proxy = new Proxy(behind, {});
for (let i = 0; i < 300; i++) assert.strictEqual(byKey(i & 1 ? proxy : behind, 'x', i), i);
assert.deepStrictEqual([receivers.size, receivers.has(proxy), receivers.has(behind)], [2, true, true]);
