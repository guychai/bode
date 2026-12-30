// A call through a proxy goes straight to the code of the function behind it. Then another proxy with the same handler has a native function behind it: the call takes
// a detour, and what comes after it has to go on in the right place (found by tools/proxyfuzz.mjs, with BODE_JIT=always,check).
const assert = require('assert');
const targets = [], handlers = [], proxies = [], said = [], errors = [];
let turn = 0;
const say = (what, ...v) => { }
const wrong = (e) => { errors.push(e.name); }
targets.push(String);
targets.push(function near(x, y) { 'use strict'; });
targets.push(((x) => x + 1));
handlers.push({  });
handlers.push({ apply: function (t, self, l) { say( self, l); } });
{ const { proxy, revoke } = Proxy.revocable(targets[1], handlers[1]); proxies.push(proxy); }
{ const { proxy, revoke } = Proxy.revocable(targets[2], handlers[0]); proxies.push(proxy); }
proxies.push(new Proxy(targets[0], handlers[0]));
function f1(p, q, i, key, v) { let n = 0; say('c', p.apply(q, [i, 1])); try { n = p(i); } catch (e) { wrong(e); } return n; }
const go1 = (...all) => f1(...all);
async function f3(p, key, v) { let n = 0; try { say('c', p(i, 1)); } catch (e) {; } say("aw", await p.a); return n; }
const go3 = (...all) => f3((n) => say('then', n), wrong);
(function next() {
  if (turn++ >= 60) {
    const want = []; for (let t = 1; t <= 60; t++) if (t % 5 < 3) for (let j = 0; j < 4; j++) want.push([undefined, j + 1, String(j)][t % 5]);
    assert.deepStrictEqual(said, want); assert.deepStrictEqual(errors, []); console.log('ok'); return;
  }
  for (let j = 0; j < 4; j++) try { said.push(go1(proxies[turn % 5], 'a', j)); } catch (e) {; }
  for (let j = 0; j < 4; j++) try { say('f3', go3(proxies[4], targets[1], turn * 4 + j, 'a', j)); } catch (e) {; }
  setImmediate(next);
})();
