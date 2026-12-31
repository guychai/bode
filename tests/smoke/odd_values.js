// What programs give without meaning to: numbers as parts of a URL, a decoder that gives nothing, fractions as places in a buffer.
const assert = require('assert'), https = require('https'), path = require('path'), qs = require('querystring'), url = require('url'), v8 = require('v8'), vm = require('vm');
Error.stackTraceLimit = 0;
const now = (name, fn) => { let r; try { r = fn(); } catch (e) { r = [e.name, e.code, e.message, e.generatedMessage]; } console.log(name, JSON.stringify(r)); };

for (const part of ['protocol', 'hostname', 'pathname', 'search', 'hash']) for (const v of [5, true, 12n, new String('a')]) now(`url.format, ${part} ${typeof v}`, () => url.format({ protocol: 'http', hostname: 'h', pathname: 'p', [part]: v }));
now('url.format, a symbol', () => url.format({ pathname: Symbol('s') }));
now('parseHost() of a subclass', () => { class U extends url.Url { parseHost() { this.hostname = 'other'; } } const u = new U(); u.parse('http://a:1/b'); return u.href; });
now('a decoder that gives nothing', () => { const r = qs.parse('a=1&b=2&&c', null, null, { decodeURIComponent: () => undefined }); return [Object.keys(r), r.undefined]; });
now('unescapeBuffer, a list', () => [...qs.unescapeBuffer(['a', 'b'])]);
now('unescapeBuffer, a number', () => qs.unescapeBuffer(5));
now('win32.basename, all of it a suffix', () => [path.win32.basename('C:.', 'C:.'), path.win32.basename('C:a', 'a'), path.basename('a', 'a')]);

now('compileFunction, the last extension counts', () => vm.compileFunction('return [x, y]', [], { contextExtensions: [{ x: 1, y: 1 }, { x: 2 }] })());
now('GCProfiler, twice', () => { const p = new v8.GCProfiler(), out = []; for (let i = 0; i < 2; i++) { p.start(); const r = p.stop(); out.push(r.version, r.statistics.length, p.stop() === undefined); } return out; });
now('a serializer with errors of its own', () => { const s = new v8.DefaultSerializer(); s._getDataCloneError = RangeError; s._writeHostObject({ a: 1 }); });
now('maxCachedSessions null', () => new https.Agent({ maxCachedSessions: null }).maxCachedSessions);

const far = vm.runInNewContext('new TypeError("far")'), fails = () => { throw new RangeError('mine'); };
now('assert.fail, an error of another realm', () => assert.fail(far));
for (const e of [/z/, TypeError, () => false]) now(`assert.throws, ${typeof e}, an error as the message`, () => assert.throws(fails, e, new Error('told')));

now('Buffer.concat looks at all', () => Buffer.concat([Buffer.from('ab'), 5], 1));
for (const at of [-0.5, 0.5, 2 ** 53, 1e300, NaN]) { now(`copy to ${at}`, () => Buffer.from('abcd').copy(Buffer.alloc(4), at)); now(`copy from ${at}`, () => Buffer.from('abcd').copy(Buffer.alloc(4), 0, at)); }
now('stringLength', () => Buffer.stringLength(5));
now('toJSON, a length that is not so', () => { const b = Buffer.from('ab'); Object.defineProperty(b, 'length', { value: 5 }); return b.toJSON(); });
now('toString of something else', () => Buffer.prototype.toString.call(5));

// how a value is written without running its code: in errors about cloning and about rejected promises
const kinds = { inherited: Object.create(new Error('i')), named: Object.assign(Object.create(Error.prototype), { name: 5 }), getter: Object.defineProperty(new Error('q'), 'message', { get() { console.log('ran'); } }), text: { toString() { return 'T'; } }, list: [1], date: new Date(0), args: (function() { return arguments; })() };
for (const [k, v] of Object.entries(kinds)) { v.f = () => {}; now(`a function in: ${k}`, () => v8.serialize(v)); }
console.log([new TextDecoder('latin1'), new (class Own extends TextDecoder {})()]);
const child = (args, code) => require('child_process').spawnSync(process.execPath, [...args, '-e', `Error.stackTraceLimit = 0; ${code}`], { encoding: 'utf8' }).stderr;
for (const r of ['Object.create(new Error("i"))', '({ toString() { return 1; } })', 'new Date(0)', '(() => { const e = new Error("n"); delete e.stack; return e; })()']) console.log(r, /the reason (.*)\]/.exec(child([], `Promise.reject(${r})`))?.[1]);
console.log(child(['--unhandled-rejections=warn'], 'Promise.reject({ get stack() { throw 1; } })').replace(/\(node:\d+\)/g, '(PID)').split('\n')[0]);
{
  let shown = ''; const timer = setTimeout(() => {}, 1); for (const key in timer) if (!key.startsWith('_')) shown += key; clearTimeout(timer); console.log(shown);
  try { process._linkedBinding('none'); } catch (err) { console.log(err.code, err.message); }
}
