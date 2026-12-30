// What `for…in` asks of a proxy and when: the keys and the prototype at first, and for each key whether the proxy has it and shows it when its turn comes; `has` never.
'use strict';
const show = (name, target, own = {}) => { const log = []; const h = new Proxy(own, { get(t, trap) { return (...a) => { log.push(trap + (typeof a[1] === 'string' || typeof a[1] === 'symbol' ? ':' + String(a[1]) : '')); return (t[trap] ?? Reflect[trap])(...a); }; } });
  const p = new Proxy(target, h); const run = (n, o) => { log.length = 0; const seen = []; try { for (const k in o) { seen.push(k); if (k === 'a') { log.push('|'); } } } catch (e) { seen.push(String(e)); } console.log(name, n, seen.join(), '<', log.join(' ')); };
  run('itself', p); run('inherited', Object.create(p)); run('inherited+own', Object.assign(Object.create(p), { x: 1, a: 2 })); };
show('plain', { a: 1, b: 2 }); show('has false', { a: 1, b: 2 }, { has: () => false });
show('not enumerable', Object.defineProperty({ a: 1, c: 3 }, 'b', { value: 1, configurable: true }));
show('undefined descriptor', { a: 1, b: 2 }, { getOwnPropertyDescriptor: (t, k) => k === 'b' ? undefined : Reflect.getOwnPropertyDescriptor(t, k) });
show('ownKeys more', { a: 1 }, { ownKeys: () => ['a', 'z', Symbol.iterator], });
show('with prototype', Object.setPrototypeOf({ a: 1 }, { p: 1, a: 2 })); show('has throws', { a: 1 }, { has() { throw new Error('no'); } });
{ const t = { a: 1, b: 2, c: 3 }; const p = new Proxy(t, {}); const s = []; for (const k in p) { s.push(k); delete t.b; } console.log('deleted meanwhile', s.join()); }
{ const t = { a: 1, b: 2, c: 3 }; const s = []; const p = Object.create(new Proxy(t, {})); for (const k in p) { s.push(k); delete t.b; } console.log('deleted, inherited', s.join()); }
{ const t = { a: 1, b: 2 }; const p = new Proxy(new Proxy(t, { has: () => false }), {}); const s = []; for (const k in p) s.push(k); console.log('two', s.join()); }
{ const log = []; const tr = (n, t) => new Proxy(t, new Proxy({}, { get: (_, trap) => (...a) => { log.push(n + '.' + trap + (typeof a[1] === 'string' ? ':' + a[1] : '')); return Reflect[trap](...a); } }));
  const run = (n, o, f) => { log.length = 0; const s = []; try { for (const k in o) { s.push(k); f?.(k); } } catch (e) { s.push(String(e)); } console.log(n, s.join(), '<', log.join(' ')); };
  const low = tr('low', Object.create({ deep: 1 }, { l: { value: 1, enumerable: true }, hid: { value: 1 }, a: { value: 1, enumerable: true } }));
  run('proxy above proxy', tr('top', Object.create(low, { a: { value: 1 }, t: { value: 2, enumerable: true }, hid: { value: 1, enumerable: true, configurable: true } })));
  run('plain above proxy', Object.create(tr('top', Object.create(low, { t: { value: 2, enumerable: true } })), { a: { value: 1 }, own: { value: 1, enumerable: true } }));
  const t = { a: 1, b: 2, c: 3 }; run('b hidden meanwhile', tr('p', t), () => Object.defineProperty(t, 'b', { enumerable: false }));
  const u = Object.setPrototypeOf({ a: 1, b: 2 }, { b: 3 }); run('b moves up', tr('p', u), () => { delete u.b; });
  const v = { a: 1, b: 2 }; run('proxy comes above', v, () => { delete v.b; Object.setPrototypeOf(v, tr('late', { b: 1 })); });
  run('array', tr('arr', ['x', 'y'])); run('null prototype', tr('n', Object.assign(Object.create(null), { q: 1 }))); run('throws', new Proxy({ a: 1, b: 2 }, { getOwnPropertyDescriptor(t, k) { if (k === 'b') throw new RangeError('b'); return Reflect.getOwnPropertyDescriptor(t, k); } }));
  const r = Proxy.revocable({ a: 1, b: 2 }, {}); run('revoked', r.proxy, () => r.revoke()); run('string', new Proxy(new String('hi'), {})); run('function', new Proxy(function f() {}, {})); run('typed', new Proxy(new Uint8Array(2), {})); }
