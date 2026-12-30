// Texts that are damaged or meant to surprise are read as Node reads them: .env files, source maps, globs, addresses, paths, URLs, bytes in the wrong encoding.
'use strict';
const buffer = require('buffer'), net = require('net'), path = require('path'), url = require('url'), util = require('util');
const { SourceMap } = require('module');
const t = (name, input, f) => {
  let r;
  try { r = JSON.stringify(f(input), (k, v) => (v === undefined ? 'undefined' : v)); } catch (e) { r = `${e.name} ${e.code} ${e.message}`; }
  console.log(name, JSON.stringify(input), r);
};
for (const s of ['b=1\na=2\n1=3', '=x\na=1', 'a="x # c', "a='x # c\nb=1", 'a=\ud800', 'a=   \nb=1', '__proto__=1', 'a=\u00a0x\u00a0', 'a=1 \v\f', '\ufeffa=1', ' #\n=\na=1', 'a=1\rb=2', 'a="x\r\ny"', 'a\0=1', 'export export a=1', '=1==a\n']) t('env', s, (e) => Object.entries(util.parseEnv(e)));
const bytes = { high: [0xe9, 0x80, 0xff], utf8: [...Buffer.from('é€𝒳a')], bad: [0x61, 0xff, 0x62], cut: [0xe2, 0x82], odd: [0x61, 0, 0x62], lone: [0, 0xd8, 0x61, 0], one: [0x41] };
for (const from of ['utf8', 'ucs2', 'latin1', 'ascii']) for (const to of ['utf8', 'ucs2', 'latin1', 'ascii']) for (const k in bytes) t(`transcode ${from} ${to}`, k, () => buffer.transcode(Buffer.from(bytes[k]), from, to).toString('hex'));
for (const mappings of ['', ',', ',,;;', 'A', 'AA', 'AAA', 'AAAAAA', 'g', 'gA', '!', 'AAAA,', 'AAAA;A', 'B', 'ggggggE', 'gggggggB', '4é', '!AA4éé,-A', 'AA4g,AAAAB']) t('map', mappings, () => { const m = new SourceMap({ version: 3, sources: ['a', 'b'], names: ['n'], mappings }); return [m.findEntry(0, 0), m.findEntry(9, 9), m.findOrigin(1, 3)]; });
for (const [p, ...names] of [
  ['[b-a]', 'b', 'a'], ['[b-dd- d]', 'c', '-', 'd'], ['[a-c', '[a-c', 'a'], ['[!a]b', '.b', 'cb'], ['[.]a', '.a'], ['[[:alpha:]]x', 'éx', '1x'], ['[a-[:digit:]]', 'a', '1'], ['*', '\n', '.a', 'a/'], ['?', '𝒳', 'é'], ['a/**', 'a', 'a/', 'a/b/c', 'a/.b'],
  ['**/b', 'b', 'a/c/b', '.a/b'], ['**/a/**/a/**/b', 'a/a/b', 'a/x/a/a'], ['{a,b}{c,d}', 'ac', 'bd', 'a'], ['{01..10..3}', '04', '4', '07'], ['{a,{b,c}d}', 'cd', 'c'], ['{a}', '{a}', 'a'], ['${a,b}', '${a,b}', '$a'], ['{},a', '{},a'], ['a\\*', 'a/b', 'a*'], ['+(.a|b)', '.a', 'b.a', '.ab'], ['!()', 'a', ''], ['a/../b', 'b'], ['', '', 'a'], ['A', 'a']])
  for (const windows of [false, true]) t(`glob${windows ? ' windows' : ''} ${JSON.stringify(p)}`, names, () => names.map((n) => path[windows ? 'win32' : 'posix'].matchesGlob(n, p)));
for (const p of ['{a,b}'.repeat(8), `${'{'.repeat(3000)}a,b${'}'.repeat(3000)}`, `${'**/a/'.repeat(30)}b`]) console.log(p.slice(0, 20), path.posix.matchesGlob('a/'.repeat(60), p));
t('glob', 'too long', () => path.matchesGlob('a', 'a'.repeat(70000)));
t('blocked', 'range', () => new net.BlockList().addRange('ffff::', '::ffff:0:0', 'ipv6'));
t('blocked', '::/96', () => new net.SocketAddress({ address: '::102:304', family: 'ipv6' }).address);
for (const address of ['fe80::1%eth0', '::1%', '::1%%', '::1\0x', '1.2.3.4\0', '1.2.3.4%lo', '1.2.3', '::ffff:1.2.3.4%x', '1::2::3']) for (const family of ['ipv4', 'ipv6']) {
  t(`address ${family}`, address, () => new net.SocketAddress({ address, family, port: 1 }));
  t(`blocked ${family}`, address, () => { const b = new net.BlockList(); b.addSubnet('fe80::', 10, 'ipv6'); b.addAddress('::1', 'ipv6'); b.addAddress('1.2.3.4'); return b.check(address, family); });
}
for (const s of ['1.2.3.4:', '1.2.3.4:81/x', '[::1]:', '1.2.3.4:99999', 'a:1', '0x1.2:3']) t('address', s, (x) => net.SocketAddress.parse(x));
for (const s of ['../', 'a/b', 'a?b', 'a#b', 'a\\b', 'é.com/', 'a\tb', 'a:80', 'a b']) t('domain', s, () => [url.domainToASCII(s), url.domainToUnicode(s)]);
for (const s of ['/</a', "/'?<", '/<a?b@', '/<a@', '//a<', '/a|b c', '\\a^', '/a#<']) t('url', s, () => { const { pathname, search, href, host } = url.parse(s); return [pathname, search, href, host]; });
for (const [a, b] of [['//', 'a'], ['c://', '/ac:'], ['a/b/', 'xb'], ['a/b/', 'b'], ['b', 'b'], ['a.b//', '.b']]) t('basename', [a, b], () => [path.posix.basename(a, b), path.win32.basename(a, b)]);
for (const [a, b] of [['/', '/a/b'], ['/a/b', '/'], ['\\\\', '\\\\ß'], ['/İ/a', '/i/b'], ['/İ/a', '/İ/b'], ['C:\\a', 'C:\\ab'], ['C:\\', 'D:\\a'], ['C:\\a\\b', 'c:\\A\\c']]) t('relative', [a, b], () => path.win32.relative(a, b));
t('resolve', '.', () => path.win32.resolve('.') === process.cwd().replaceAll('/', '\\'));
for (const [n, h] of Object.entries({ 'ä': 'ä'.repeat(8192), 'ä+': 'ä'.repeat(8193), '中': '中'.repeat(5461), '中+': '中'.repeat(5462), 'a.ä+': 'a.'.repeat(8192) + 'ä', a: 'a'.repeat(20000) })) t('long name', n, () => new URL(`http://${h}/`).host.length);
