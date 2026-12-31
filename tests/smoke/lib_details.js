'use strict';
// Details of several modules that no test of Node looks at. lib_details.txt is what Node prints.
const assert = require('assert'), dns = require('dns'), http = require('http'), net = require('net'), util = require('util'), zlib = require('zlib');
const { Console } = require('console'), { getDiffieHellman } = require('crypto'), { postMessageToThread } = require('worker_threads'), { Duplex, Readable, Writable } = require('stream');
const lines = [], waiting = [];
const show = (v) => (v instanceof Error ? `${v.name} [${v.code}] ${v.message}` : util.inspect(v, { breakLength: Infinity }));
const now = (name, f) => { let r; try { r = show(f()); } catch (e) { r = `throws ${show(e)}`; } lines.push(`${name}: ${r}`); };
const later = (name, f) => { const i = lines.push('') - 1; waiting.push((async () => { try { lines[i] = `${name}: ${show(await f())}`; } catch (e) { lines[i] = `${name}: rejects ${show(e)} ${show(e?.cause)}`; } })()); };

// EventTarget: arguments that are none
const target = new EventTarget(), nothing = () => {};
for (const v of [1, 'x', true, null, undefined]) {
  now(`add, options ${v}`, () => target.addEventListener('a', nothing, v));
  now(`remove, options ${v}`, () => target.removeEventListener('a', nothing, v));
  now(`remove, listener ${v}`, () => target.removeEventListener('a', v));
}
now('add, no listener and an aborted signal', () => target.addEventListener('a', 1, { signal: AbortSignal.abort() }));
{ let calls = 0; const f = () => { calls++; }; target.addEventListener('b', f, true); target.removeEventListener('b', f, { capture: 1 }); target.dispatchEvent(new Event('b')); now('capture has to be true', () => calls); }

// what is printed
const mix = (Base) => class extends Base {};
class Plain extends Map {}
class Mixed extends mix(Map) {}
class Commented /* ( */ extends Map {}
now('classes', () => [Plain, Mixed, Commented]);
now('iterators of URLSearchParams', () => [new URLSearchParams('a=1&b=2').entries(), new URLSearchParams(`${'a'.repeat(50)}=${'b'.repeat(50)}&c=d`).entries()].map((i) => util.inspect(i)));
now('parseArgs(null)', () => util.parseArgs(null));
now('parseArgs(1)', () => Object.keys(util.parseArgs(1)));
now('parseArgs, a number', () => util.parseArgs({ args: [1] }));

// styleText asks the stream how many colours it has
delete process.env.FORCE_COLOR; delete process.env.NO_COLOR; delete process.env.NODE_DISABLE_COLORS;
const terminal = (depth) => Object.assign(new Writable(), { isTTY: true, getColorDepth: () => depth });
for (const depth of [1, 4]) now(`styleText, depth ${depth}`, () => util.styleText('red', 'x', { stream: terminal(depth) }));
now('styleText, no stream', () => util.styleText('red', 'x', { stream: { isTTY: true, write() {} } }));
now('styleText, null', () => util.styleText('red', 'x', { validateStream: null, stream: null }).includes('x'));

// assert
const failure = (f) => { try { f(); } catch (e) { return e; } return undefined; };
{ const e = new Error('a'), f = failure(() => assert.equal(e, new Error('b'))); now('assert.equal of errors keeps copies', () => [f.actual === e, f.actual.message, f.actual.stack]); }
for (const v of [undefined, null, 0, 'x']) now(`assert.fail(${v})`, () => failure(() => assert.fail(v)).generatedMessage);

// console
let out = '';
const console2 = new Console({ stdout: new Writable({ write(c, e, done) { out += c; done(); } }) });
now('table, properties are looked at first', () => console2.table('a', 'x'));
process.removeAllListeners('warning').on('warning', (w) => { if (/^(?:Count|sys) /.test(w.message)) lines.push(w.message); });
console2.count(null); console2.countReset(null); console2.count('q'); console2.countReset('q');

require('sys');

// Buffer, crypto, http, net
now('write, offset', () => Buffer.alloc(2).write(1, -1));
now('write, encoding', () => Buffer.alloc(2).write(1, 'x'));
now('write, text', () => Buffer.alloc(2).write(1, 0));
now('getDiffieHellman(1)', () => getDiffieHellman(1));
now('options of an agent', () => new http.Agent({ timeout: 5 }).options);
later('address of a server that could not listen', () => new Promise((resolve) => { const s = net.createServer(); s.on('error', () => resolve(s.address())); s.listen('./no/such/folder'); }));

const message = () => new http.OutgoingMessage();
now('appendHeader, the name first', () => message().appendHeader('a b', undefined));
now('setHeaders, a list of no cookies', () => message().setHeaders(new Map([['set-cookie', []]])).getHeaders());
now('isValidHeaderValue, reads the option once', () => { let n = 0; http.isValidHeaderValue('a', { get httpValidation() { n++; return 'relaxed'; } }); return n; });
later('options for a connection of ones own', () => new Promise((resolve) => {
  http.get({ host: 'a', createConnection(o) { resolve(['path' in o, o.host, o.port]); return new net.Socket(); } }).on('error', () => {}).destroy();
}));

later('blob.stream(), a chunk for each part', async () => { const sizes = []; for await (const chunk of new Blob(['a', 'b'.repeat(70_000)]).stream()) sizes.push(chunk.length); return sizes; });
now('a blob of a symbol', () => new Blob(['a', Symbol('b')]));

// streams, events, timers
for (const v of ['utf-8', 'UTF-8', '', 0, null]) {
  now(`Writable, defaultEncoding ${show(v)}`, () => { let seen; const w = new Writable({ defaultEncoding: v, decodeStrings: false, write(c, e, done) { seen = e; done(); } }); w.write('a'); return [seen, w._writableState.defaultEncoding]; });
  now(`Readable, defaultEncoding ${show(v)}`, () => new Readable({ defaultEncoding: v })._readableState.defaultEncoding);
}
now('setDefaultEncoding', () => new Writable().setDefaultEncoding('utf-8')._writableState.defaultEncoding);
later('destroy, a stream of the old kind', async () => { const s = new (require('events'))(), seen = []; s.pipe = () => {}; s.on('error', () => seen.push('error')).on('close', () => seen.push('close')); require('stream').destroy(s, new Error('a')); await new Promise(setImmediate); return seen; });
later('next(), a listener throws', async () => { const r = Readable.from(['a']); const all = r[Symbol.asyncIterator](); r.on('data', () => { throw new Error('in the listener'); }); r.pause(); await new Promise(setImmediate); let how = 'at once'; try { const p = all.next(); how = 'later'; await p; } catch (err) { return [how, err.message]; } });
later('once(), another listener stops the event', () => { const { once } = require('events'), t = new EventTarget(); t.addEventListener('x', (e) => e.stopImmediatePropagation()); const told = once(t, 'x').then(() => 'told'); t.dispatchEvent(new Event('x')); return Promise.race([told, new Promise((r) => setTimeout(r, 50, 'not told'))]); });
now('on(), without pause()', () => { const e = new (require('events'))(); require('events').on(e, 'x', { highWaterMark: 1 }); e.emit('x'); e.emit('x'); });
now('on(), the last listener goes first', () => { const e = new (require('events'))(), seen = []; const all = require('events').on(e, 'x', { close: ['c'] }); e.on('removeListener', (n) => seen.push(n)); all.return(); return seen; });
now('a pair the wrong way round', () => { const d = Duplex.from({ readable: new Writable() }); return [d.readable, d.writable]; });
later('clearTimeout by a text', async () => { const ran = []; for (const f of [(n) => `${n}`, (n) => `${n}.0`, (n) => ` ${n}`]) { const t = setTimeout(() => ran.push(f(1)), 1); clearTimeout(f(+t)); } await new Promise((r) => setTimeout(r, 30)); return ran; });

process.env.NODE_DEBUG = 'mine';
now('NODE_DEBUG set by the program', () => util.debuglog('mine').enabled);
now('_extend, the last key first', () => util._extend({ z: 1 }, { a: 1, b: 2 }));

// process, os
now('userInfo, any encoding', () => Buffer.from(require('os').userInfo({ encoding: 'hex' }).username, 'hex').toString() === require('os').userInfo().username);
for (const o of [{ ref: 1 }, { [Symbol.for('nodejs.ref')]: 5, ref: () => {} }, { [Symbol.for('nodejs.ref')]: 0, ref() { this.seen = true; } }]) now('process.ref', () => { process.ref(o); return o.seen; });
now('setgroups, all are looked at first', () => process.setgroups(['no such group', {}]));
{ const flags = process.allowedNodeEnvironmentFlags; now('allowedNodeEnvironmentFlags', () => [flags.keys === flags.values, flags[Symbol.iterator] === flags.values, flags.has('_r'), show(flags.values()).slice(0, 14)]); }

now('dgram, connect to null', () => { const s = require('dgram').createSocket('udp4'); try { s.connect(1, null); } finally { s.close(); } });

// zlib
for (const f of ['createZstdCompress', 'createZstdDecompress']) {
  for (const v of ['x', null, 1.5, -1, 0]) now(`${f}, pledgedSrcSize ${v}`, () => typeof zlib[f]({ pledgedSrcSize: v }));
  now(`${f}, the size before the parameters`, () => typeof zlib[f]({ params: { 101: 99 }, pledgedSrcSize: 'x' }));
}

// streams, dns, threads, locks
for (const f of ['take', 'drop']) later(`${f}, aborted`, () => Readable.from([1])[f](1, { signal: AbortSignal.abort('why') }).toArray());
later('toArray, aborted', () => Readable.from([1]).toArray({ signal: AbortSignal.abort('why') }));
later('reverse, whatever the server says', () => { const r = new dns.promises.Resolver({ timeout: 100, tries: 1 }); r.setServers(['127.0.0.1:1']); return r.reverse('192.0.2.1'); });
for (const v of ['x', undefined]) later(`postMessageToThread(${v})`, () => postMessageToThread(v, 1));
for (const o of [1, null, { mode: 'x' }, { signal: 1 }, { signal: {} }]) later(`locks.request, ${show(o)}`, () => navigator.locks.request('a', o, () => 'got it'));
later('locks.request, a symbol', () => navigator.locks.request(Symbol('a'), () => 1));

setImmediate(async () => { await Promise.all(waiting); console.log(lines.join('\n')); console.log(JSON.stringify(out)); });
