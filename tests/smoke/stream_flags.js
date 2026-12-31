// What streams say of themselves, at each step of their life, and with a state that somebody else made
const { Readable, Writable, Duplex, Transform, PassThrough } = require('stream');
const asked = ['readable', 'writable', 'destroyed', 'closed', 'errored', 'writableEnded', 'writableFinished', 'writableNeedDrain', 'writableAborted', 'readableEnded', 'readableAborted', 'writableLength'];
const say = (s) => asked.map((k) => { let v; try { v = s[k]; } catch (e) { v = e.name; } return v === undefined ? 'u' : v === null ? 'n' : v === true ? 't' : v === false ? 'f' : v instanceof Error ? 'E' : v; }).join('');
const kinds = { Readable: () => new Readable({ read() {} }), Writable: () => new Writable({ highWaterMark: 3, write(c, e, cb) { setImmediate(cb); } }), Duplex: () => new Duplex({ highWaterMark: 3, read() {}, write(c, e, cb) { setImmediate(cb); } }), half: () => new Duplex({ allowHalfOpen: false, readable: false, write(c, e, cb) { cb(); } }),
  noWrite: () => new Duplex({ writable: false, read() {} }), Transform: () => new Transform({ transform(c, e, cb) { cb(null, c); } }), PassThrough: () => new PassThrough(), keeps: () => new Duplex({ autoDestroy: false, emitClose: false, read() {}, write(c, e, cb) { cb(); } }) };
const steps = { push: (s) => s.push?.('abc'), write: (s) => s.write?.('abcd'), read: (s) => s.read?.(), end: (s) => s.end?.(), finish: (s) => s.push?.(null), resume: (s) => s.resume?.(), destroy: (s) => s.destroy(), fail: (s) => s.destroy(new Error('x')) };
const turn = () => new Promise((r) => setImmediate(r));
(async () => {
  for (const name in kinds) for (const plan of ['write end', 'push resume finish', 'write end finish resume', 'destroy', 'fail', 'write fail', 'end destroy', 'push finish end read']) {
    const s = kinds[name](), out = [say(s)]; s.on('error', () => {});
    for (const step of plan.split(' ')) { try { steps[step](s); } catch (e) { out.push(e.code); } out.push(say(s)); await turn(); out.push(say(s)); }
    await turn(); await turn(); out.push(say(s)); console.log(name, plan, out.filter((v, i) => v !== out[i - 1]).join(' '));
  }
  // set from outside
  for (const name of ['Readable', 'Writable', 'Duplex']) { const s = kinds[name](); const r = []; for (const v of [true, false, true]) { s.destroyed = v; r.push(s.destroyed); } if (s._writableState) { s._writableState.destroyed = false; s._writableState.ending = true; r.push(s.writable, s.writableEnded, s.destroyed); s._writableState.ending = false; s._writableState.errored = new Error('y'); s.writable = false; r.push(s.writable); } console.log(name, r.join()); }
  // states of others
  const states = [undefined, null, {}, { destroyed: true }, { destroyed: false, ending: true, needDrain: true }, { writable: false }, { errored: new Error('z') }, { ended: true }, { needDrain: true }];
  for (const w of states) for (const r of [undefined, {}, { destroyed: true }]) {
    const row = []; for (const C of [Writable, Duplex, Readable]) { const s = Object.create(C.prototype); s._writableState = w; s._readableState = r; for (const k of ['writable', 'destroyed', 'writableEnded', 'writableNeedDrain']) { let v; try { v = s[k]; } catch (e) { v = e.name; } row.push(String(v)); } }
    console.log(row.join(' '));
  }
})();
