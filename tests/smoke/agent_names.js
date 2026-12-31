// The name under which an https.Agent keeps connections: an agent remembers the last one, and must see every change of what it was made of.
'use strict';
const { strictEqual, notStrictEqual } = require('node:assert');
const https = require('node:https');
const agent = new https.Agent(), fresh = (o) => new https.Agent().getName(o);
const options = { host: 'a.example', port: 443, ca: 'one', key: 'k', passphrase: 'p' };
let before = agent.getName(options);
strictEqual(before, fresh(options));
const change = (o, differs = true) => {
  const name = agent.getName(o);
  strictEqual(name, fresh(o));
  strictEqual(agent.getName(o), name);
  if (differs) notStrictEqual(name, before); else strictEqual(name, before);
  before = name;
};
change({ ...options }, false);
for (const [k, v] of Object.entries({
  host: 'b.example', port: 444, localAddress: '127.0.0.2', family: 6, socketPath: '/x', ca: 'two', cert: 'c', clientCertEngine: 'e', ciphers: 'AES', key: 'l', pfx: 'x', rejectUnauthorized: false, servername: 'c.example', minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.3', secureProtocol: 'TLS_method', crl: 'r', honorCipherOrder: true, ecdhCurve: 'X25519', dhparam: 'd', secureOptions: 4, sessionIdContext: 's', sigalgs: 'RSA', privateKeyIdentifier: 'i', privateKeyEngine: 'g',
  secureContext: {}, allowPartialTrustChain: true, ALPNProtocols: ['h2'], certificateCompression: ['zlib'], minDHSize: 1024, pskCallback() {}, requestOCSP: true, session: Buffer.from('s'), passphrase: 'q',
})) { change({ ...options, [k]: v }); change(options); }
// a name that is the host does not count, and with another host it does
change({ ...options, servername: 'a.example' }, false);
change({ ...options, host: 'b.example', servername: 'a.example' });
// the same objects with other contents
const list = ['x'], bytes = Buffer.from('abc'), keys = [{ pem: 'k', passphrase: 'p' }];
for (const [o, touch] of [[{ ca: list }, () => { list[0] = 'y'; }], [{ ca: list }, () => list.push('z')], [{ cert: bytes }, () => { bytes[0]++; }], [{ key: keys }, () => { keys[0].passphrase = 'q'; }]]) { change({}); change(o); touch(); change(o); }
// without an agent, and without options
strictEqual(https.Agent.prototype.getName.call(undefined, options), fresh(options));
strictEqual(agent.getName(), fresh({}));
strictEqual(agent.getName(), 'localhost::::::::::::::::::::::::::::::');
