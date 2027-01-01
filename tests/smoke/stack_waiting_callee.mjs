// Error.captureStackTrace(e, f) leaves out what is above f, also when f does not run but waits for what does: then the functions stay that wait for f.
const names = (e) => (e.stack ?? 'none').split('\n').slice(1).map((l) => l.trim().replace(/ \(.*\)|(file|node):.*/, '').trim()).join(' | ') || 'nothing';
const tick = () => new Promise((r) => setTimeout(r, 1));
const above = (f) => { const e = {}; Error.captureStackTrace(e, f); return names(e); };
async function inner(f) { await tick(); return above(f); }
const user = async (f) => { async function caller() { return await f(); } return await caller(); };

async function mid() { return await inner(mid); }
console.log('waits for it', await user(mid));
async function far() { return await near(); } async function near() { return await inner(far); }
console.log('two further', await user(far));
const arrow = async () => { const r = await inner(arrow); return r; };
console.log('an arrow function', await user(arrow));
const o = { async m() { return await inner(o.m); } };
console.log('a method', await user(() => o.m()));
async function* gen() { yield await inner(gen); }
console.log('a generator', await user(async () => { for await (const x of gen()) return x; }));
async function all() { return (await Promise.all([1, inner(all)]))[1]; }
console.log('through Promise.all', await user(all));
console.log('Promise.all itself', await user(async function lists() { return (await Promise.all([inner(Promise.all)]))[0]; }));
async function times(n) { return n === 0 ? await inner(times) : await times(n - 1); }
console.log('several times there', await user(() => times(3)));
function sync() { return above(sync); }
console.log('runs', await user(async function late() { await tick(); return sync(); }));

async function gone() { return inner(gone); }
console.log('has not waited', await user(gone));
console.log('is nowhere', await user(() => inner(function nowhere() {})));
let ring = (async () => { await tick(); return await Promise.race([inner(tick), ring]); })();
console.log('is not in a circle', await ring);

async function a() { return await inner(c); } async function b() { return await a(); } async function c() { return await b(); }
async function d() { return await c(); } async function e() { return await d(); } async function g() { return await e(); }
for (const n of [0, 1, 2, 10]) { Error.stackTraceLimit = n; console.log('limit', n, await g()); }
Error.stackTraceLimit = 10;

class Fault extends Error { constructor(f) { super('x'); Error.captureStackTrace(this, f); } }
async function lib() { await tick(); throw new Fault(api); }
async function api() { return await lib(); }
console.log('an error of a library', await user(async function program() { try { await api(); } catch (x) { return names(x); } }));
