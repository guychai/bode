// Cipher lists that name what is never used: suites that encrypt nothing, and SRP. The context is made, and the error comes on connecting.
const tls = require('tls');
const { duplexPair } = require('stream');

for (const list of ['NULL', 'eNULL', 'COMPLEMENTOFALL', 'SRP', 'kSRP', 'aSRP', 'MD5', 'NULL-SHA256', 'NULL-MD5', 'ECDHE-RSA-NULL-SHA', 'RSA-PSK-NULL-SHA384', 'SRP-RSA-AES-256-CBC-SHA', 'TLS_RSA_WITH_NULL_SHA', 'TLS_ECDH_anon_WITH_NULL_SHA',
  'TLS_DHE_PSK_WITH_NULL_SHA256', 'TLS_SRP_SHA_WITH_AES_128_CBC_SHA', 'NULL+SHA', 'NULL+AES', 'SRP+AES', 'SRP:!AES', 'SRP:!AES256', 'NULL:!NULL', 'NULL:-NULL', '!NULL:NULL', '+NULL', 'NULL:!ALL', 'ALL:!ALL', 'NULL-SHA:!SHA', 'MD5:!NULL', 'RC4', '3DES', 'GOST']) {
  let said = 'known';
  try { tls.createSecureContext({ ciphers: list }); } catch (e) { said = e.code; }
  console.log(list, said);
}
console.log(tls.getCiphers().some((name) => /null/.test(name)));

/** What a client says first, or the error that it gives. */
const offer = (ciphers, maxVersion) => new Promise((resolve) => {
  const [a, b] = duplexPair(), bytes = [];
  const client = tls.connect({ socket: a, secureContext: tls.createSecureContext({ ciphers, maxVersion }) });
  client.on('error', (e) => setImmediate(resolve, [e.code, e.reason, e.library, Buffer.concat(bytes).toString('hex')].join(' | ')));
  b.on('error', () => {});
  b.on('data', (data) => {
    bytes.push(data);
    if (data[0] !== 22) return;
    const at = 5 + 4 + 34 + 1 + data[43], n = data.readUInt16BE(at);
    resolve(`offers ${data.toString('hex', at + 2, at + 2 + n)}`);
    client.destroy();
  });
});
(async () => {
  for (const [ciphers, version] of [['NULL', 'TLSv1.2'], ['SRP', 'TLSv1.2'], ['NULL', 'TLSv1.3'], ['NULL:AES128-SHA', 'TLSv1.2'], ['SRP:AES128-SHA', 'TLSv1.3'], ['eNULL:ECDHE-RSA-AES128-GCM-SHA256:SRP', 'TLSv1.2']]) console.log(ciphers, version, await offer(ciphers, version));
})();
