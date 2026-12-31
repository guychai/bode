// publicEncrypt and its like look at the key first, then at the options, and then at the data.
const crypto = require('crypto'), { inspect } = require('util');
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
const tell = (f) => { try { return f().constructor.name; } catch (e) { return `${e.name} ${e.code}: ${e.message}`; } };
const one = Buffer.alloc(1);
for (const name of ['publicEncrypt', 'privateDecrypt', 'privateEncrypt', 'publicDecrypt']) {
  const key = name.startsWith('public') ? publicKey : privateKey;
  for (const args of [
    [], [1], [null], [{}], [{ key: 1 }, 1], [key], [key, 1], ['bad', one], [{ key: 'bad' }, 1], [{ key: 'x', passphrase: 1 }, 1],
    [{ key, padding: 'x' }], [{ key, padding: 'x' }, one], [{ key, padding: 77 }, 1], [{ key, passphrase: 1 }, 1],
    [{ key, oaepHash: 1 }, 1], [{ key, oaepHash: 'nope' }, 1], [{ key, oaepHash: 'nope' }, one], [{ key, oaepLabel: 1 }, 1], [{ key, oaepLabel: 'x', oaepHash: 1 }, 1],
  ]) console.log(name, inspect(args, { breakLength: Infinity }), tell(() => crypto[name](...args)));
}
{ // bytes that are no signature: the first byte says it
  const answers = new Set();
  for (let i = 0; i < 40; i++) answers.add(tell(() => crypto.publicDecrypt(publicKey, crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_NO_PADDING }, Buffer.alloc(128, i + 1)))));
  console.log(answers.has('Error ERR_OSSL_RSA_INVALID_PADDING: error:0200008A:rsa routines::invalid padding'), answers.size <= 2);
}
for (const name of ['createPrivateKey', 'createPublicKey', 'encapsulate']) console.log(name, tell(() => crypto[name](null)));
// how errors name a value
for (const value of [1n, -0, Symbol('x')]) console.log(tell(() => new (require('string_decoder').StringDecoder)(value)), '|', tell(() => require('http').validateHeaderName(value)));
