// Two keys are the same when what is in them is, whatever their `Symbol.toStringTag` says.
const crypto = require('node:crypto'), { isDeepStrictEqual } = require('node:util'), assert = require('node:assert');
const tags = { 'its own': (k) => k, another: (k) => Object.defineProperty(k, Symbol.toStringTag, { value: 'Mine', configurable: true }), 'that of the others': (k) => Object.defineProperty(k, Symbol.toStringTag, { value: 'KeyObject', configurable: true }) };
const secret = (s) => crypto.createSecretKey(Buffer.from(s)), web = (s, usages = ['sign'], extractable = true) => crypto.subtle.importKey('raw', Buffer.from(s), { name: 'HMAC', hash: 'SHA-256' }, extractable, usages);
const all = (x, y) => [() => isDeepStrictEqual(x, y), () => { assert.deepEqual(x, y); return true; }, () => { assert.partialDeepStrictEqual(x, y); return true; }, () => isDeepStrictEqual([x], [y])]
  .map((f) => { try { return f(); } catch (e) { return e.code; } }).join(' ');
(async () => {
  const one = crypto.generateKeyPairSync('ed25519'), two = crypto.generateKeyPairSync('ed25519');
  for (const [name, as] of Object.entries(tags)) {
    console.log(`${name}, secret:`, all(as(secret('a')), as(secret('a'))), '|', all(as(secret('a')), as(secret('b'))));
    console.log(`${name}, public:`, all(as(crypto.createPublicKey(one.privateKey)), as(one.publicKey)), '|', all(as(crypto.createPublicKey(one.privateKey)), as(crypto.createPublicKey(two.privateKey))));
    console.log(`${name}, CryptoKey:`, all(as(await web('aaaa')), as(await web('aaaa'))), '|', all(as(await web('aaaa')), as(await web('bbbb'))), '|', all(as(await web('aaaa')), as(await web('aaaa', ['verify']))), '|', all(as(await web('aaaa')), as(await web('aaaa', ['sign'], false))));
    console.log(`${name}, a key and none:`, all(as(secret('a')), as({})), '|', all(as({}), as(secret('a'))), '|', all(as({}), as({})));
  }
})();
