// CCM takes one message. Once an update was refused there is no tag, which would vouch for less than the program meant to seal.
const crypto = require('crypto');
const key = Buffer.alloc(24, 1), iv = Buffer.alloc(7, 2), aad = Buffer.alloc(16, 3);
const show = (f) => { try { const x = f(); return Buffer.isBuffer(x) ? x.toString('hex') || 'nothing' : 'ok'; } catch (e) { return e.message; } };
for (const [announced, ...parts] of [[undefined, 10], [undefined, 5, 5], [undefined, 0, 10], [10, 10], [10, 5, 5], [10], [10, 11], [0], [undefined]]) {
  for (const seal of [true, false]) {
    const c = (seal ? crypto.createCipheriv : crypto.createDecipheriv)('aes-192-ccm', key, iv, { authTagLength: 16 }), r = [];
    if (!seal) c.setAuthTag(Buffer.alloc(16));
    if (announced !== undefined) c.setAAD(aad, { plaintextLength: announced });
    for (const n of parts) r.push(show(() => c.update(Buffer.alloc(n, 4))));
    r.push(show(() => c.final()));
    if (seal) r.push(show(() => c.getAuthTag()));
    console.log(seal ? 'seal' : 'open', announced, parts.join('+'), r.join(' | '));
  }
}
