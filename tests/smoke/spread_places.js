'use strict';
// Where an error comes from that a getter throws while an object is spread or its rest is taken.
const o = { get a() { throw new Error('x'); } }, x = { o, f() { return o; }, p: { o } };
const at = (f) => { try { f(); } catch (e) { console.log(String(f).slice(6), '|', e.stack.split('\n')[2].match(/:(\d+:\d+)\)?$/)[1]); } };
at(() => ({ b: 1, ...o }));
at(() => ({ ...x.o }));
at(() => ({ ...x.p.o }));
at(() => ({ ...x['o'] }));
at(() => ({ ...x.f() }));
at(() => ({ c: x.o, ...o, d: x.o }));
at(() => { const { b, ...r } = x.o; return r; });
at(() => { const { ...r } = o; return r; });
