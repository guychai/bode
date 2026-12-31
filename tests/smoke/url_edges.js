// Places where URLs, hosts and query strings once came out otherwise than in Node (tools/urlfuzz.mjs looks for more).
const assert = require('node:assert');
const url = require('node:url'), querystring = require('node:querystring');
process.noDeprecation = true;

// a path alone is left as it is, also with an @ in the query
assert.strictEqual(url.parse('/<a>?{b').href, '/<a>?{b');
assert.strictEqual(url.parse('/?{.@').pathname, '/');
assert.strictEqual(url.parse('/?{.@').search, '?{.@');
assert.strictEqual(url.parse('/<@').pathname, '/%3C@');
assert.deepStrictEqual(Object.keys(new url.Url()), ['protocol', 'slashes', 'auth', 'host', 'port', 'hostname', 'hash', 'search', 'query', 'pathname', 'path', 'href']);

// every colon of the credentials stays, and half a character is replaced or refused
assert.strictEqual(url.format({ host: 'h', auth: 'a:b:c%3Ad' }), 'a:b:c%253Ad@h');
assert.strictEqual(url.parse('http://[é]_[::1]/x').hostname, 'é]_[::1');
assert.throws(() => url.format({ host: 'h', auth: '\ud800' }), { code: 'ERR_INVALID_URI' });

// a function that encodes sees empty texts and what has none
const encodeURIComponent = (s) => `<${s}>`;
assert.strictEqual(querystring.stringify({ a: '', b: null, c: [1, {}] }, '&', '=', { encodeURIComponent }), '<a>=<>&<b>=<>&<c>=<1>&<c>=<>');
assert.strictEqual(Object.keys(querystring.parse('a&b&c', '&', '=', { maxKeys: 1.5 })).length, 3);
assert.strictEqual(querystring.parse('a=%zz+%').a, '%zz %');

// labels that say xn-- without being packed stay
for (const host of ['xn--', 'xn--a', 'xn--xn--', 'xn--.b']) assert.strictEqual(url.domainToUnicode(host), url.domainToASCII(host));
assert.strictEqual(url.domainToUnicode('xn--bcher-kva.xn--p1ai'), 'bücher.рф');
// (and all of them, where one from right to left may not stand beside the others)
assert.strictEqual(url.domainToUnicode('9.xn--4gbrim.xn--bcher-kva'), '9.xn--4gbrim.xn--bcher-kva');
assert.strictEqual(url.domainToUnicode('a.xn--4gbrim'), 'a.موقع');
assert.strictEqual(url.domainToASCII('BÜCHER。РФ'), 'xn--bcher-kva.xn--p1ai');
assert.strictEqual(url.domainToASCII('e\u0301.fr'), url.domainToASCII('é.fr'));
assert.strictEqual(url.domainToASCII('אa'), '');

// file URLs as bytes, and those of Windows
const bytes = (u, windows) => url.fileURLToPathBuffer(u, { windows }).toString('latin1');
assert.strictEqual(bytes('file:///a/%FF%2/%2F'), '/a/\xff%2//');
assert.strictEqual(bytes('file:///C:/%FF', true), 'C:\\\xff');
assert.strictEqual(bytes('file://xn--bcher-kva/x', true), `\\\\${Buffer.from('bücher').toString('latin1')}\\x`);
assert.throws(() => bytes('file:///x/y', true), { code: 'ERR_INVALID_FILE_URL_PATH' });
assert.throws(() => bytes('file://h/y'), { code: 'ERR_INVALID_FILE_URL_HOST' });
const windows = (path) => url.pathToFileURL(path, { windows: true }).href;
assert.strictEqual(windows('/x/'), 'file:///x/');
assert.strictEqual(windows('\\\\localhost\\x'), 'file:///x');
assert.strictEqual(windows('//?/x/'), 'file:///x');
assert.strictEqual(windows('\\\\?\\UNC\\s\\d'), 'file://s/d');
assert.throws(() => windows('\\\\a b\\x'), { code: 'ERR_INVALID_URL' });
console.log('ok');
