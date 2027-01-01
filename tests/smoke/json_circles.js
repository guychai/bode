// What the error says of a value that contains itself: an index for arrays, and for other objects the name, numbers too
'use strict';
const t = (n, mk) => { const all = new Map(); for (const ind of [undefined, 2]) for (const rep of [undefined, (k, v) => v]) ['plain', 'in an object', 'in an array', 'at 7', 'in a proxy'].forEach((how, i) => { let m = 'fine'; try { JSON.stringify([(x) => x, (x) => ({ q: x }), (x) => [x], (x) => ({ 7: x }), (x) => new Proxy({ 7: x }, {})][i](mk()), rep, ind); } catch (e) { m = e.message; } all.set(m, [...all.get(m) ?? [], `${how}${rep ? ', replaced' : ''}${ind ? ', spaced' : ''}`]); }); for (const [m, where] of all) console.log(n, `(${where.length === 20 ? 'everywhere' : where.join('; ')}):`, m); };
t('object 5', () => { const o = {}; o[5] = o; return o; });
t('object 5 deep', () => { const o = {}; o[5] = { 6: { x: o } }; return o; });
t('object x then 5', () => { const o = { x: 1 }; o[5] = o; return o; });
t('array', () => { const o = [1, 2]; o[2] = o; return o; });
t('sparse array', () => { const o = [1, 2]; o[2000] = 1; o[5] = o; return o; });
t('dictionary array', () => { const o = [1, 2]; Object.defineProperty(o, 1, { enumerable: true, configurable: true, get() { return o; } }); return o; });
t('array in array', () => { const o = [1, [3]]; o[1][0] = { a: o }; return o; });
t('array with names', () => { const o = [1, 2]; o.x = 5; o[1] = { 3: o }; return o; });
t('big index', () => { const o = {}; o[4294967294] = o; return o; });
t('bigger', () => { const o = {}; o[4294967296] = o; return o; });
t('smi limit', () => { const o = {}; o[2147483647] = o; return o; });
t('typed class', () => { class A { constructor() { this[5] = this; } } return new A(); });
t('getter', () => ({ get 5() { return this; } }));
t('dictionary', () => { const o = {}; for (let i = 0; i < 2000; i++) o['k' + i] = undefined; o[5] = o; delete o.k3; return o; });
t('arguments', () => (function () { arguments[1] = arguments; return arguments; })(1, 2));
t('proxy', () => { const o = {}, p = new Proxy(o, {}); o[5] = p; return p; });
t('proxy array', () => { const o = [1], p = new Proxy(o, {}); o[1] = p; return p; });
t('frozen', () => { const o = {}; o[5] = o; return Object.freeze(o); });
t('toJSON', () => { const o = {}; o[5] = { toJSON() { return o; } }; return o; });
t('String', () => { const o = new Map(); o[5] = o; return o; });
t('odd name', () => { const o = {}; o['a b'] = { "it's": o }; return o; });
t('a long one', () => { const o = {}; let p = o; for (let i = 0; i < 9; i++) p = i % 3 ? p[i] = {} : p['n' + i] = [] ; p[3] = o; return o; });
t('arrays in objects at numbers', () => { const o = []; o[3] = { 4: [[{ 1: o }]] }; return o; });
t('proxies of proxies', () => { const o = [1], p = new Proxy(new Proxy(o, {}), {}); o[1] = { 2: p }; return p; });
{ const o = {}, { proxy, revoke } = Proxy.revocable(o, {}); o[0] = { 1: proxy }; try { JSON.stringify(proxy, (k, v) => { if (k === '1') revoke(); return v; }); } catch (e) { console.log('revoked', e.message); } }
