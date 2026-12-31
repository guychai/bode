// What functions of modules say of arguments that are of the wrong kind, and which of them they take all the same.
const util = require('util'), fs = require('fs'), tls = require('tls'), stream = require('stream'), hooks = require('async_hooks'), channels = require('diagnostics_channel');
const told = (what, f) => {
  let r;
  try { r = f(); r = typeof r === 'object' && r !== null ? r.constructor.name : typeof r === 'function' ? `function ${r.name}, ${r.length}` : String(r); } catch (e) { r = `${e.name} ${e.code} ${e.message}`; }
  console.log(`${what}: ${r}`);
};
for (const x of [undefined, null, 1, {}, 'a/b']) {
  const s = String(x);
  told(`deprecate(${s})`, () => util.deprecate(x, 'old'));
  told(`statfs(${s}, null)`, () => fs.statfs(x, null));
  told(`MIMEType(${s})`, () => new util.MIMEType(x));
  told(`MIMEType('a/b', ${s})`, () => new util.MIMEType('a/b', x));
  told(`checkServerIdentity('a', ${s})`, () => tls.checkServerIdentity('a', x));
  told(`addAbortSignal(${s})`, () => stream.addAbortSignal(x));
  told(`createHook(${s})`, () => hooks.createHook(x));
  told(`tracingChannel(${s})`, () => channels.tracingChannel(x));
}
told('createHook({ init: 1 })', () => hooks.createHook({ init: 1 }));
told('what is no function, called', () => util.deprecate({}, 'old', 'DEP_X')());
