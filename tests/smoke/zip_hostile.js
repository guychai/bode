'use strict';
// Archives that somebody made to do harm, or that are damaged: names that lead out, links, wrong sizes, sums and counts, members that share bytes, extra fields. What
// zlib's ZIP classes and a file system made of such an archive make of them. Node prints the same.
if (!process.execArgv.includes('--experimental-vfs')) {
  const { status } = require('node:child_process').spawnSync(process.execPath, ['--experimental-vfs', '--no-warnings', __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(status);
}
const zlib = require('zlib'), fs = require('fs'), vfs = require('node:vfs'), path = require('path'), os = require('os');
process.env.TZ = 'UTC'; // the dates in archives are local ones
process.removeAllListeners('warning');
// With an argument all is printed, else a sum of it for each archive.
const all = process.argv.length > 2;
const crc = (b) => zlib.crc32(b);
const u = (n, size) => { const b = Buffer.alloc(size); let v = BigInt(n); for (let i = 0; i < size; i++) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
// one member: fields may be overridden with l_* (local), c_* (central)
function make(members, o = {}) {
  const parts = [Buffer.from(o.prefix ?? '')], central = []; let at = parts[0].length; const zero = o.countPrefix ? 0 : at;
  members.forEach((m, i) => {
    const name = Buffer.isBuffer(m.name) ? m.name : Buffer.from(m.name), data = Buffer.from(m.data ?? '');
    const method = m.method ?? 0, packed = m.packed ?? (method === 8 ? zlib.deflateRawSync(data) : method === 93 ? zlib.zstdCompressSync(data) : data);
    const f = { flags: 0x800, method, time: 0, date: 33, crc: crc(data), csize: packed.length, size: data.length, extra: Buffer.alloc(0), ...m };
    const l = { ...f, name, ...Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith('l_')).map(([k, v]) => [k.slice(2), v])) };
    const c = { madeBy: 0x314, need: 20, disk: 0, internal: 0, external: ((m.mode ?? 0o100644) << 16) >>> 0, comment: Buffer.alloc(0), offset: at - zero, ...f, name, ...Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith('c_')).map(([k, v]) => [k.slice(2), v])) };
    const lh = Buffer.concat([u(0x04034b50, 4), u(20, 2), u(l.flags, 2), u(l.method, 2), u(l.time, 2), u(l.date, 2), u(l.crc, 4), u(l.csize, 4), u(l.size, 4), u(l.name.length, 2), u(l.xlen ?? l.extra.length, 2), Buffer.from(l.name), l.extra]);
    if (!m.nolocal) { parts.push(lh, packed, m.after ?? Buffer.alloc(0)); at += lh.length + packed.length + (m.after?.length ?? 0); }
    central.push(Buffer.concat([u(0x02014b50, 4), u(c.madeBy, 2), u(c.need, 2), u(c.flags, 2), u(c.method, 2), u(c.time, 2), u(c.date, 2), u(c.crc, 4), u(c.csize, 4), u(c.size, 4), u(c.nlen ?? c.name.length, 2), u(c.xlen ?? c.extra.length, 2), u(c.comment.length, 2), u(c.disk, 2), u(c.internal, 2), u(c.external, 4), u(c.offset, 4), Buffer.from(c.name), c.extra, c.comment]));
  });
  const dir = Buffer.concat(central), n = members.length; parts.push(dir);
  const e = { disk: 0, ddisk: 0, dcount: o.count ?? n, count: n, size: dir.length, offset: at - zero, comment: Buffer.alloc(0), ...o };
  if (o.z64) {
    const z = { count: n, dcount: o.z64.count ?? n, size: dir.length, offset: at - zero, disk: 0, ddisk: 0, len: 44, at: at + dir.length - zero, disks: 1, ...o.z64 };
    parts.push(Buffer.concat([u(0x06064b50, 4), u(z.len, 8), u(45, 2), u(45, 2), u(z.disk, 4), u(z.ddisk, 4), u(z.dcount, 8), u(z.count, 8), u(z.size, 8), u(z.offset, 8), z.more ?? Buffer.alloc(0)]), Buffer.concat([u(0x07064b50, 4), u(z.ldisk ?? 0, 4), u(z.at, 8), u(z.disks, 4)]));
  }
  parts.push(Buffer.concat([u(0x06054b50, 4), u(e.disk, 2), u(e.ddisk, 2), u(e.dcount, 2), u(e.count, 2), u(e.size, 4), u(e.offset, 4), u(e.clen ?? e.comment.length, 2), e.comment, Buffer.from(o.suffix ?? '')]));
  return Buffer.concat(parts);
}
const hash = (b) => b.length < 40 ? JSON.stringify(b.toString('latin1')) : `${b.length}:${crc(b)}`;
const t = (f) => { try { const v = f(); return Buffer.isBuffer(v) ? hash(v) : typeof v === 'string' ? JSON.stringify(v) : v; } catch (e) { return `${e.code ?? e.name}: ${String(e.message).replaceAll(tmp, 'T').slice(0, 150)}`; } };
const ta = async (f) => { try { const v = await f(); return Buffer.isBuffer(v) ? hash(v) : v; } catch (e) { return `${e.code ?? e.name}: ${String(e.message).replaceAll(tmp, 'T').slice(0, 150)}`; } };
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'z-'));
let nr = 0;
let lines = [];
const out = (l) => { for (const x of String(l).split('\n')) { if (all) console.log(`${label} ${x}`); lines.push(x); } };
const done = () => { if (label !== '' && !all) console.log(label, crc(lines.join('\n')), lines[0].slice(0, 100)); lines = []; };
let label = '';
const E = (e) => { const r = {}; for (const k of ['name', 'comment', 'method', 'size', 'compressedSize', 'crc32', 'mode', 'flags', 'isDirectory', 'isFile', 'isSymlink', 'isSymbolicLink']) r[k] = t(() => e[k]); r.mod = t(() => e.modified.getTime()); return JSON.stringify(r); };
async function show(what, bytes) {
  done();
  label = `${++nr} ${what}:`;
  const zb = t(() => new zlib.ZipBuffer(bytes)), file = path.join(tmp, `${nr}.zip`); fs.writeFileSync(file, bytes);
  if (typeof zb === 'string') out(`buffer ${zb}`);
  else {
    out(`keys ${JSON.stringify([...zb.keys()].slice(0, 20))} ${zb.size ?? ''} ${t(() => zb.comment)}`);
    for (const k of [...zb.keys()].slice(0, 12)) { const e = t(() => zb.get(k)); out(typeof e === 'string' ? e : `${E(e)} -> ${t(() => e.contentSync())} | ${t(() => e.contentSync({ maxSize: 5 }))} | ${await ta(async () => { const l = []; for await (const c of e.contentIterator()) l.push(c); return Buffer.concat(l); })} | raw ${t(() => e.rawContentSync())}`); }
    out(`again ${t(() => zb.toBufferSync())}`);
  }
  const zf = t(() => zlib.ZipFile.openSync(file));
  // of a size that cannot be read bode tells when the archive is opened, Node when the member is read
  if (/^extra .* size$/.test(what)) { if (typeof zf !== 'string') zf.closeSync(); } else if (typeof zf === 'string') out(`file ${zf}`);
  else { out(`file ${JSON.stringify([...zf.keys()].slice(0, 20))} ${[...zf.keys()].slice(0, 12).map((k) => t(() => zf.getSync(k).contentSync())).join(' | ')}`); zf.closeSync(); }
  if (typeof zb === 'string') return;
  const v = t(() => vfs.create(new vfs.ZipProvider(zb), { emitExperimentalWarning: false }));
  if (typeof v === 'string') return out(`vfs ${v}`);
  out(`dir ${JSON.stringify(t(() => v.readdirSync('/')))} rec ${JSON.stringify(t(() => v.readdirSync('/', { recursive: true })))}`);
  out(`types ${JSON.stringify(t(() => v.readdirSync('/', { withFileTypes: true }).map((d) => [d.name, d.isFile(), d.isDirectory(), d.isSymbolicLink(), d.parentPath])))}`);
  const names = new Set(['/', '/a', '/d', '/d/a', '/../a', '/a/', '/a/..', '//a', '/d/', '/evil', '/a/b', '/etc/passwd', '/\0', '/..']);
  for (const k of [...zb.keys()].slice(0, 8)) { names.add('/' + k); names.add(k); }
  for (const n of names) out(`${JSON.stringify(n)} ${t(() => { const s = v.statSync(n); return `${s.isFile()} ${s.isDirectory()} ${s.isSymbolicLink()} ${s.mode.toString(8)} ${s.size}`; })} | l ${t(() => v.lstatSync(n).isSymbolicLink())} | ${t(() => v.readFileSync(n))} | ${t(() => v.realpathSync(n))} | ${t(() => v.readlinkSync(n))} | ${v.existsSync(n)}`);
}
(async () => {
  const F = (name, data = 'x', o = {}) => ({ name, data, ...o }), x = 'x'.repeat(100000);
  const names = ['../a', '/a', '//a', './a', 'a/../b', 'a/./b', 'a//b', 'a\\b', '..\\a', 'C:\\a', 'C:/a', '\0', 'a\0b', '..', '.', '/', '//', '...', ' ', 'a/', 'a//', '../', './', '', '__proto__', 'constructor', '__proto__/a', 'd/__proto__', 'a\nb', '\ufeffa', 'é', 'e\u0301', 'a'.repeat(65535), 'a/'.repeat(300) + 'x', '\u202egpj.exe', 'node_modules/fs/index.js', '%2e%2e/a', '../../../../etc/passwd', '/etc/passwd', 'd/../../a'];
  for (const n of names) await show(`name ${JSON.stringify(n).slice(0, 40)}`, make([F(n), F('a', 'other')]));
  for (const n of [[0xff, 0xfe], [0xc0, 0xae, 0xc0, 0xae, 0x2f, 0x61], [0xed, 0xa0, 0x80], [0x2e, 0x2e, 0x5c], [0x80, 0x81]]) for (const flags of [0, 0x800]) await show(`bytes ${n} ${flags}`, make([F(Buffer.from(n), 'x', { flags })]));
  await show('same twice', make([F('a', '1'), F('a', '2')])); await show('file and folder', make([F('a', '1'), F('a/b', '2')])); await show('folder and file', make([F('a/b', '1'), F('a', '2')]));
  await show('dir entry and file', make([F('a/', '', { mode: 0o40755 }), F('a', '2')])); await show('dir with data', make([F('a/', 'data', { mode: 0o40755 })])); await show('dir mode without slash', make([F('a', 'data', { mode: 0o40755 }), F('a/b', 'z')])); await show('slash with file mode', make([F('a/', 'data', { mode: 0o100644 })]));
  await show('case', make([F('A', '1'), F('a', '2')])); await show('nfc', make([F('é', '1'), F('e\u0301', '2')]));
  for (const [w, to] of [['up', '../../../etc/passwd'], ['abs', '/etc/passwd'], ['self', 'l'], ['a', 'a'], ['empty', ''], ['nul', 'a\0b'], ['long', 'a'.repeat(70000)], ['dir', 'd']]) await show(`link ${w}`, make([F('l', to, { mode: 0o120777 }), F('l/x', 'under a link'), F('a', 'A'), F('d/a', 'DA')]));
  await show('links circle', make([F('l', 'm', { mode: 0o120777 }), F('m', 'l', { mode: 0o120777 })]));
  for (const mode of [0o104755, 0o10644, 0o20644, 0o60644, 0o140644, 0o0, 0o177777, 0o7777]) await show(`mode ${mode.toString(8)}`, make([F('a', 'x', { mode })]));
  for (const madeBy of [0, 0x14, 0xa14, 0x1314, 0xff14]) await show(`madeBy ${madeBy}`, make([F('a', 'x', { c_madeBy: madeBy, mode: 0o120777 })]));
  for (const method of [0, 8, 93]) {
    await show(`m${method} fine`, make([F('a', x, { method })])); await show(`m${method} smaller size`, make([F('a', x, { method, size: 10 })])); await show(`m${method} larger size`, make([F('a', x, { method, size: 200000 })]));
    await show(`m${method} huge size`, make([F('a', x, { method, size: 0xfffffffe })])); await show(`m${method} crc`, make([F('a', x, { method, crc: 1 })])); await show(`m${method} csize`, make([F('a', x, { method, csize: 5 })])); await show(`m${method} csize long`, make([F('a', x, { method, csize: 0xfffffff0 })]));
    await show(`m${method} garbage`, make([F('a', 'hello', { method, packed: Buffer.from('garbage!!') })])); await show(`m${method} empty packed`, make([F('a', 'hello', { method, packed: Buffer.alloc(0) })])); await show(`m${method} zero`, make([F('a', '', { method })])); await show(`m${method} zero size but content`, make([F('a', x, { method, size: 0, crc: 0 })]));
    await show(`m${method} trailing`, make([F('a', 'hello', { method, packed: Buffer.concat([method === 8 ? zlib.deflateRawSync('hello') : method === 93 ? zlib.zstdCompressSync('hello') : Buffer.from('hello'), Buffer.from('trail')]) })]));
    await show(`m${method} descriptor`, make([F('a', 'hello', { method, flags: 0x808, l_crc: 0, l_size: 0, l_csize: 0 })])); await show(`m${method} descriptor half`, make([F('a', 'hello', { method, flags: 0x808, l_crc: 0, l_size: 0 })])); await show(`m${method} zeros no flag`, make([F('a', 'hello', { method, l_crc: 0, l_size: 0, l_csize: 0 })]));
  }
  await show('zstd two frames', make([F('a', 'hellohello', { method: 93, packed: Buffer.concat([zlib.zstdCompressSync('hello'), zlib.zstdCompressSync('hello')]) })]));
  for (const method of [1, 9, 12, 14, 95, 99, 65535]) await show(`method ${method}`, make([F('a', 'x', { method })])); for (const flags of [1, 0x40, 0x2000, 0x801, 0xffff]) await show(`flags ${flags}`, make([F('a', 'x', { flags })]));
  for (const k of ['l_method', 'l_flags', 'l_crc', 'l_size', 'l_csize', 'c_disk', 'c_offset', 'c_nlen', 'c_xlen', 'l_xlen', 'c_need', 'c_internal', 'date', 'time']) for (const v of [1, 7, 0xfffe, 0xffff]) await show(`${k}=${v}`, make([F('a', 'x', { [k]: v }), F('b', 'y')]));
  await show('local name other', make([F('a', 'x', { l_name: Buffer.from('b') })])); await show('local name ../', make([F('abcd', 'x', { l_name: Buffer.from('../b') })]));
  await show('overlap same', make([F('a', x, { method: 8 }), F('b', x, { method: 8, nolocal: true, c_offset: 0 }), F('c', x, { method: 8, nolocal: true, c_offset: 0 })])); await show('nested', make([F('a', make([F('q', 'inner')]).subarray(0, 32)), F('q', 'inner', { nolocal: true, c_offset: 31 })]));
  await show('offset into directory', make([F('a', 'x', { nolocal: true, c_offset: 0 })])); await show('swapped', make([F('a', 'x', { c_offset: 32 }), F('b', 'y', { c_offset: 0 })])); await show('gap', make([F('a', 'x', { after: Buffer.alloc(100) }), F('b', 'y')]));
  for (const o of [{ count: 0 }, { count: 1 }, { count: 3 }, { count: 65535 }, { count: 65534 }, { dcount: 1 }, { disk: 1 }, { ddisk: 1 }, { size: 0 }, { size: 10 }, { size: 1000 }, { size: 0xffffffff }, { offset: 0 }, { offset: 5 }, { offset: 1000 }, { offset: 0xffffffff }, { clen: 5 }, { clen: 0xffff }, { suffix: 'trail' }, { suffix: 'x'.repeat(70000) }, { prefix: '#!/bin/sh\n' }, { prefix: '#!/bin/sh\n', countPrefix: true }, { comment: Buffer.from('comment') }, { comment: Buffer.alloc(65535, 'PK') }, { comment: make([F('evil', 'hidden')]) }, { comment: make([]) }, { comment: Buffer.from('PK\x05\x06') }]) await show(`end ${JSON.stringify(o).slice(0, 60)}`, make([F('a', 'x'), F('b', 'y')], o));
  for (const o of [{}, { count: 0 }, { count: 1 }, { count: 2 ** 40 }, { count: 2n ** 63n }, { size: 0 }, { size: 2 ** 50 }, { size: 2n ** 64n - 1n }, { offset: 0 }, { offset: 2 ** 52 }, { offset: 2n ** 63n }, { disk: 1 }, { dcount: 5 }, { len: 0 }, { len: 43 }, { len: 45 }, { len: 2n ** 63n }, { at: 0 }, { at: 2 ** 40 }, { at: 2n ** 64n - 1n }, { at: 5 }, { disks: 0 }, { disks: 2 }, { ldisk: 1 }, { len: 54, more: Buffer.alloc(10) }]) for (const e of [{}, { count: 0xffff, dcount: 0xffff, size: 0xffffffff, offset: 0xffffffff }]) await show(`z64 ${JSON.stringify(o, (k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 50)} ${e.count ?? ''}`, make([F('a', 'x'), F('b', 'y')], { ...e, z64: o }));
  const X = (id, ...b) => Buffer.concat([u(id, 2), u(Buffer.concat(b).length, 2), ...b]);
  const extras = { z64: [X(1, u(1, 8), u(1, 8))], z64big: [X(1, u(2n ** 63n, 8), u(1, 8))], z64safe: [X(1, u(2n ** 53n, 8), u(1, 8))], z64short: [X(1, u(1, 4))], z64twice: [X(1, u(1, 8), u(1, 8)), X(1, u(9, 8), u(9, 8))], z64empty: [X(1)], cut: [Buffer.from([1, 0, 200, 0, 1])], one: [Buffer.from([1])], three: [Buffer.from([1, 2, 3])], lenbeyond: [Buffer.from([0x55, 0x54, 0xff, 0xff, 1])], path: [X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4), Buffer.from('../evil'))], pathwrong: [X(0x7075, u(1, 1), u(5, 4), Buffer.from('evil'))], pathver: [X(0x7075, u(2, 1), u(crc(Buffer.from('a')), 4), Buffer.from('evil'))], pathempty: [X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4))], pathslash: [X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4), Buffer.from('evil/'))], pathbad: [X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4), Buffer.from([0xff, 0]))], pathtwice: [X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4), Buffer.from('p1')), X(0x7075, u(1, 1), u(crc(Buffer.from('a')), 4), Buffer.from('p2'))], time: [X(0x5455, u(1, 1), u(2 ** 31, 4))], timecut: [X(0x5455, u(1, 1), u(1, 2))], timenone: [X(0x5455, u(0, 1))], ntfs: [X(10, u(0, 4), u(1, 2), u(24, 2), u(2n ** 63n, 8), u(1, 8), u(1, 8))], ntfscut: [X(10, u(0, 4), u(1, 2), u(24, 2), u(5, 8))], ntfszero: [X(10, u(0, 4), u(1, 2), u(24, 2), u(0, 8), u(0, 8), u(0, 8))], old: [X(0x5855, u(1, 4), u(2, 4))], aes: [X(0x9901, u(2, 2), Buffer.from('AE'), u(3, 1), u(8, 2))], comment: [X(0x6375, u(1, 1), u(0, 4), Buffer.from('note'))] };
  for (const [k, v] of Object.entries(extras)) { const extra = Buffer.concat(v); await show(`extra ${k}`, make([F('a', 'x', { extra })])); if (k.startsWith('z64') || k === 'cut') for (const o of [{ size: 0xffffffff }, { size: 0xffffffff, csize: 0xffffffff }, { c_offset: 0xffffffff }]) await show(`extra ${k} ${Object.keys(o)}`, make([F('a', 'x', { extra, ...o })])); }
  await show('nothing', Buffer.alloc(0)); await show('22 zeros', Buffer.alloc(22)); await show('no members', make([])); await show('directory in the middle', Buffer.concat([make([F('a')]), make([F('b')])]));
  const good = make([F('a', 'hello'.repeat(20), { method: 8 }), F('d/b', 'zz')]); for (const cut of [1, 5, 21, 22, 23, 40, 70]) await show(`cut ${cut}`, good.subarray(0, good.length - cut));
  const seed = Number(1); let r = seed; const rnd = (n) => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 8) % n; };
  for (let i = 0; i < 150; i++) { const b = Buffer.from(good); for (let k = 0; k <= rnd(3); k++) b[rnd(b.length)] = rnd(2) ? rnd(256) : [0, 255, 1, 0x50][rnd(4)]; await show(`random ${seed}-${i}`, b); }
  done();
  changes();
  many();
  fs.rmSync(tmp, { recursive: true });
})();

/** Archives changed by their own methods and through the file system in turns: is what is a folder still told right? */
function changes() {
  let r = 7; const rnd = (n) => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 8) % n; };
  const names = ['a', 'a/b', 'a/b/c', 'a/', 'a-', 'a.', 'a0', 'd/x', 'd/', 'd', 'd/x/y', 'e\u0301/z', '\uffff/q', '\u{10000}/q', 'z'];
  const t = (f) => { try { return JSON.stringify(f()) ?? 'fine'; } catch (e) { return `${e.code} ${String(e.message).replaceAll(tmp, 'T').slice(0, 80)}`; } };
  for (const kind of ['buffer', 'file']) for (let k = 0; k < 25; k++) {
    const empty = Buffer.concat([...zlib.createZipArchiveSync([])]), file = path.join(tmp, 'x.zip'); fs.writeFileSync(file, empty);
    const zip = kind === 'buffer' ? new zlib.ZipBuffer(empty) : zlib.ZipFile.openSync(file, { writable: true }), v = vfs.create(new vfs.ZipProvider(zip), { emitExperimentalWarning: false }), l = [];
    for (let i = 0; i < 30; i++) {
      const n = names[rnd(names.length)], p = '/' + n, q = '/' + names[rnd(names.length)], w = rnd(kind === 'buffer' ? 10 : 9);
      l.push(`${w} ${n}: ` + t([() => { zip.addSync(n, 'x'); }, () => kind === 'buffer' ? zip.delete(n) : zip.deleteSync(n), () => v.writeFileSync(p, 'y'), () => v.unlinkSync(p), () => v.mkdirSync(p), () => v.rmdirSync(p), () => v.renameSync(p, q), () => v.mkdirSync(p, { recursive: true }), () => v.readdirSync(p), () => zip.clear()][w]) + ' ' + names.map((x) => t(() => { const s = v.statSync('/' + x); return s.isDirectory() ? 'd' : 'f'; }).slice(0, 6)).join());
    }
    console.log(kind, k, all ? l.join('\n') : crc(l.join('\n'))); if (kind === 'file') zip.closeSync();
  }
}
/** Whether a folder is there is asked for each step of a search for modules: not each time all members may be looked through. */
function many() {
  const v = vfs.create(new vfs.ZipProvider(new zlib.ZipBuffer(make(Array.from({ length: 20000 }, (_, i) => ({ name: `d${i}/x`, data: 'x' }))))), { emitExperimentalWarning: false });
  let n = 0;
  for (let i = 0; i < 8000; i++) n += v.existsSync(`/g${i}`) + 2 * v.existsSync(`/d${i * 2}`);
  console.log('many', n);
}
