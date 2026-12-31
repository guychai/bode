// How the lines of a head become headers: names in any case, several of a kind, those that objects have anyway; and what emitters take over for captured rejections.
const { IncomingMessage, OutgoingMessage } = require('http');
const fields = ['Set-Cookie','set-cookie','Cookie','COOKIE','Host','host','X-A','x-a','X-a','Content-Type','content-type','constructor','__proto__','toString','Age','AGE','1','a'.repeat(70)];
for (const joinDup of [false, true]) for (let i = 0; i < 3; i++) {
  const m = new IncomingMessage(null); m.joinDuplicateHeaders = joinDup;
  const raw = []; for (const f of [...fields, ...fields.toReversed(), ...fields]) raw.push(f, `v${raw.length}`);
  m._addHeaderLines(raw, raw.length); console.log(JSON.stringify(m.headers), JSON.stringify(m.headersDistinct));
  m.complete = true; m._addHeaderLines(raw.slice(0, 20), 20); console.log(JSON.stringify(m.trailers), JSON.stringify(m.trailersDistinct));
}
for (const bad of [undefined, null, 5]) try { new IncomingMessage(null)._addHeaderLine(bad, 'x', {}); } catch (e) { console.log(e.name, e.message); }
class Mine extends IncomingMessage { _addHeaderLine(a, b, c) { c['my-' + a] = b; } }
{ const m = new Mine(null); m._addHeaderLines(['A', '1', 'B', '2'], 4); console.log(m.headers); }
const o = new OutgoingMessage(); for (let i = 0; i < 260; i++) o.setHeader(`X-Name-${i}`, i); o.setHeader('Content-Type', 'a'); console.log(o.getHeader('CONTENT-type'), o.getHeader('content-Type'), o.hasHeader('X-NAME-3'), o.hasHeader('x-name-259'), o.getHeader('nope'));
o.removeHeader('X-name-3'); console.log(o.hasHeader('X-Name-3'), o.getHeaderNames().length); for (const bad of [undefined, 3, 'a b', '']) { for (const f of ['getHeader', 'hasHeader']) try { console.log(o[f](bad)); } catch (e) { console.log(e.code, e.message); } }
const EE = require('events'); console.log(new EE()[Object.getOwnPropertySymbols(new EE()).find((s) => /Capture/.test(String(s)))]); EE.captureRejections = true;
{ const e = new EE(); console.log(EE.captureRejections); e.on('x', async () => { throw new Error('caught'); }); e.on('error', (er) => { console.log(er.message); EE.captureRejections = false; const f = new EE(); f.on('y', () => ({ then() { console.log('never'); } })); f.emit('y'); }); e.emit('x'); }
