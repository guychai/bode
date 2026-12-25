// ./bode tests/smoke/modules/main.mjs  (prints "ok" lines; any other output is a failure)
import def, { count, inc, later as L } from './dep.mjs';
import * as ns from './dep.mjs';
import data from './data.json' with { type: 'json' };
function check(name, cond) { console.log((cond ? 'ok ' : 'FAIL ') + name); }
check('this', this === undefined);
check('default', def() === 'def');
inc();
check('live binding', count === 1 && ns.count === 1);
check('json', data.a[1] === 2);
check('namespace keys', Object.keys(ns).join() === 'count,default,inc,later');
check('import.meta', import.meta.url.startsWith('file:///') && import.meta.url.endsWith('/main.mjs'));
let err; try { count = 5; } catch (e) { err = e; }
check('import is immutable', err instanceof TypeError);
check('top-level await', await Promise.resolve(7) === 7 && L === 'later');
check('dynamic import', await import('./dep.mjs') === ns);
err = await import('./missing.mjs').catch(e => e);
check('missing module', err.code === 'ERR_MODULE_NOT_FOUND');
const e1 = await import('./thrower.mjs').catch(e => e), e2 = await import('./thrower.mjs').catch(e => e);
check('evaluation error is cached', e1.message === 'boom' && e1 === e2);
