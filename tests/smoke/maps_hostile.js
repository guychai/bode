// Source maps that are damaged, foreign or hostile, and errors whose places they name.
const fs = require('fs'), path = require('path'), { SourceMap, findSourceMap } = require('module'), util = require('util');
require('module').setSourceMapsSupport(true, { nodeModules: true, generatedCode: true });
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sm-')); process.on('exit', () => fs.rmSync(dir, { recursive: true }));
const tidy = (s) => String(s).replaceAll(dir, 'DIR').split('\n').slice(0, 5).join(' / ').slice(0, 260);
let n = 0;
const T = (what, map, how = 'data') => {
  const text = typeof map === 'string' ? map : JSON.stringify(map), file = path.join(dir, `f${n++}.js`);
  let url = how === 'data' ? 'data:application/json;base64,' + Buffer.from(text).toString('base64') : how;
  fs.writeFileSync(file, `exports.f = function named() { return new Error('x'); };\nexports.g = () => { throw new Error('y'); };\n//# sourceMappingURL=${url}\n`);
  let out; try { const m = require(file); const s = m.f().stack; out = tidy(s.split('\n').slice(0, 2).join('\n')); } catch (e) { out = 'THREW ' + e?.name + ' ' + tidy(e?.message); }
  let i; try { i = tidy(util.inspect(require(file).f()).split('\n').slice(0, 2).join('\n')); } catch (e) { i = 'THREW ' + e?.name; }
  let f; try { const m = findSourceMap(file); f = m && JSON.stringify(m.findEntry(0, 40)); } catch (e) { f = 'THREW ' + e?.name + ' ' + e.message; }
  console.log(what, '|', out, i === out ? '' : '| ' + i, '|', tidy(f));
};
const M = 'AAAA,8BAAU;ACAV', good = { version: 3, sources: ['a.ts', 'b.ts'], names: ['orig'], mappings: M };
T('good', good);
for (const s of [['file://host/a.ts', 'b'], ['file:///a%2Fb.ts', 'b'], ['http://x/y.ts', 'b'], ['', ''], [null, null], [5, {}], [[], []], ['\0', '\n'], ['data:,x', 'b'], ['//x/y', 'b'], ['file:///a%zz', 'b'], ['file:///%ff', 'b'], ['a b?c#d', 'b'], ['../'.repeat(40) + 'x', 'b'], ['http://[', 'b'], ['webpack:///./src/a.ts', 'b'], ['webpack://a/b c', 'b']]) T('sources ' + JSON.stringify(s), { ...good, sources: s });
for (const s of [undefined, null, 5, 'ab', {}, { length: 2 }, []]) T('sources whole ' + JSON.stringify(s), { ...good, sources: s });
for (const m of [undefined, null, [], '', ';', ';;;;', '????', 'AAAA' + 'g'.repeat(100), 'ggggggggggggggB', '//////D,//////D', 'DDDD', 'AADD', 'AAAAAAAAAA', 'AA,AAA', '\u00e9\u{1f600}', 'AAAAD', 'AAAAC', '+/+/AAAA', 'A'.repeat(1000)]) T('mappings ' + (typeof m === 'string' ? m.slice(0, 20) : JSON.stringify(m)), { ...good, mappings: m });
for (const x of [undefined, null, 5, 'xyz', {}, [null], [{}], [5], ['toString'], ['a\nb'], ['']]) T('names ' + JSON.stringify(x), { ...good, names: x, mappings: 'AAAAA' });
for (const x of [undefined, null, 5, 'xyz', {}, [null, 5], [{}], ['one\ntwo'], [''], { 0: 'abc' }]) T('content ' + JSON.stringify(x), { ...good, sourcesContent: x });
for (const x of [null, 5, 'src', '/', 'http://h/', {}, 'file://h/', '\0']) T('root ' + JSON.stringify(x), { ...good, sourceRoot: x });
for (const x of [null, [], [null], [{}], [{ offset: { line: 0, column: 0 }, map: good }], [{ offset: { line: -1, column: 0 }, map: good }], [{ offset: { line: 0, column: 0 } }], [{ offset: { line: 0, column: 0 }, map: { sections: [] } }], [{ offset: { line: 1e9, column: 5 }, map: good }, { offset: { line: 0, column: 0 }, map: good }]]) T('sections ' + JSON.stringify(x)?.slice(0, 60), { ...good, sections: x });
for (const x of ['', 'null', '5', '[]', '"a"', '{', ")]}'\n{}", '\ufeff{}']) T('text ' + JSON.stringify(x), x);
for (const u of ['', ' ', 'nothere.map', '.', dir, 'f0.js', 'http://localhost:1/x', 'file://host/x', 'data:', 'data:,', 'data:application/json,{}', 'data:application/json;base64,!!!!', 'data:text/plain,{}', 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(good)), 'a%2Fb', '%zz', '//x', 'node:fs', 'blob:x', '\u{1f600}']) T('url ' + u.replaceAll(dir, 'DIR').slice(0, 30), good, u);
T('proto', '{"__proto__":{"version":3},"version":3,"sources":["a"],"names":[],"mappings":"AAAA","constructor":5}');
// the class
const C = (what, ...a) => { try { const m = new SourceMap(...a); console.log(what, '|', util.inspect([m.payload, m.findEntry(0, 5), m.findOrigin(1, 5), m.lineLengths], { depth: 3, breakLength: Infinity }).slice(0, 300)); } catch (e) { console.log(what, '! ', e.name, e.code, e.message.split('\n')[0]); } };
C('good', good); C('none'); C('null', null); C('5', 5); C('fn', () => {}); C('arr', []); C('proxy', new Proxy(good, {})); C('len', good, { lineLengths: [1, 2] }); C('len 5', good, { lineLengths: 5 }); C('opt null', good, null); C('opt 5', good, 5); C('len empty', good, { lineLengths: [] });
C('getter', { ...good, get sources() { throw new Error('g'); } }); C('sources str', { ...good, sources: 'qr' });
C('mappings String', { ...good, mappings: new String(M) });
{ const m = new SourceMap(good); for (const a of [[], [NaN, NaN], [-1, -1], [1e99, 0], ['0', '5'], [{}, {}], [0.5, 0.5], [undefined, 3], [0, Infinity]]) { try { console.log('entry', util.inspect(a), util.inspect(m.findEntry(...a), { breakLength: Infinity }), util.inspect(m.findOrigin(...a), { breakLength: Infinity })); } catch (e) { console.log('entry', a, e.name, e.message); } }
  try { m.findEntry(0n, 1n); } catch (e) { console.log(e.name, e.message); } try { console.log(SourceMap.prototype.findEntry.call({}, 1, 1)); } catch (e) { console.log(e.name); }
  m.payload.sources.push('zz'); m.payload.mappings = ''; console.log(m.payload.sources.length); }
for (const a of [undefined, null, 5, {}, Symbol('x'), '', '\0', 'data:', 'file://h/x', 'node:fs', 'x'.repeat(1e5), { toString() { throw 1; } }]) try { console.log('find', typeof a, findSourceMap(a)); } catch (e) { console.log('find', typeof a, e?.name, tidy(e?.message)); }
// generated code
for (const u of ['gen.js', 'http://a/b', '\0', 'file://h/x']) try { const f = new Function(`return new Error('gen');\n//# sourceURL=${u}\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(good)).toString('base64')}`); console.log('gen', JSON.stringify(u), tidy(f().stack.split('\n').slice(0, 2).join('\n')).replaceAll(process.cwd(), 'CWD')); } catch (e) { console.log('gen', u, 'THREW', e?.name, tidy(e?.message)); }
// the map changes the program while it is read
{ const was = JSON.parse; let once = 0; JSON.parse = function (t) { once++; throw new Error('parse'); }; T('JSON.parse replaced', good); JSON.parse = was; console.log(once); }
{ const was = String.prototype.split; String.prototype.split = () => { throw new Error('split'); }; let s; try { s = new Error('q').stack.length > 5; } catch (e) { s = 'THREW ' + e.message; } String.prototype.split = was; console.log('split replaced', s); }
{ Error.prepareStackTrace = (e, t) => 'hook ' + t.length; console.log(require(path.join(dir, 'f0.js')).f().stack.slice(0, 5)); Error.prepareStackTrace = undefined; }
{ const f = require(path.join(dir, 'f0.js')); const deep = () => { try { return deep(); } catch (e) { return typeof e.stack; } }; console.log('deep', deep()); }
