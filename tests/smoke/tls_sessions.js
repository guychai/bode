// What is in a session of TLS, as OpenSSL writes it: Node keeps sessions of programs apart by their bytes.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');

const keys = path.join(__dirname, '../../third_party/node/test/fixtures/keys');
if (!fs.existsSync(keys)) process.exit(0);
const own = { key: fs.readFileSync(path.join(keys, 'agent1-key.pem')), cert: fs.readFileSync(path.join(keys, 'agent1-cert.pem')) };

/** The members of the ASN.1 in a session by their tags: numbers of up to 4 bytes in hex, of others the length. */
function members(b) {
  b = b.subarray(b.indexOf(Buffer.from([0x30, 0x82])));
  const head = (at) => {
    let n = b[at + 1], h = 2;
    if (n > 128) { h += n - 128; n = b.readUIntBE(at + 2, n - 128); }
    return [b[at], at + h, n];
  };
  const out = [];
  let [, at, n] = head(0);
  for (const end = at + n; at < end; at += n) {
    let tag;
    [tag, at, n] = head(at);
    out.push(`${tag.toString(16)}:${tag === 0xa1 || tag === 0xae ? '' : n > 12 ? n : b.toString('hex', at, at + n)}`);
  }
  return out.join(' ');
}
async function connections(version, server, client) {
  const out = [], s = tls.createServer({ ...own, ...server }, (c) => c.end('x'));
  await new Promise((resolve) => s.listen(0, resolve));
  let session;
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => {
      let first = true;
      const c = tls.connect({ port: s.address().port, rejectUnauthorized: false, maxVersion: version, session, ...client }, () => out.push([c.isSessionReused(), members(c.getSession())]));
      c.on('session', (x) => { session = x; if (first && i === 0) out.push(members(x)); first = false; });
      c.resume().on('close', resolve);
    });
  }
  s.close();
  return out;
}

(async () => {
  const peer = 'a3:1004 a4:0400 a5:020115';
  assert.deepStrictEqual(await connections('TLSv1.3', { ecdhCurve: 'P-256', sessionTimeout: 77 }, { servername: 'agent1' }), [
    [false, `2:01 2:0304 4:1302 4: 4: a1: a2:02021c20 ${peer} a6:04066167656e7431 b3:020117`],
    `2:01 2:0304 4:1302 4:32 4:48 a1: a2:02021c20 ${peer} a6:04066167656e7431 a9:02014d aa:243 ae: b3:020117`,
    [true, `2:01 2:0304 4:1302 4:32 4:48 a1: a2:02021c20 ${peer} a6:04066167656e7431 a9:02014d aa:243 ae: b3:020117`],
  ]);
  const old = `2:01 2:0303 4:c02f 4:32 4:48 a1: a2:02021c20 ${peer} a9:02021c20 aa:195 ad:020101 b3:02011d`;
  assert.deepStrictEqual(await connections('TLSv1.2'), [[false, old], old, [true, old]]);
  // a session from before the ticket is no use, but no error either
  const s = tls.createServer(own, (c) => c.end('x'));
  await new Promise((resolve) => s.listen(0, resolve));
  let early;
  for (const last of [false, true]) {
    await new Promise((resolve) => {
      const c = tls.connect({ port: s.address().port, rejectUnauthorized: false, session: early }, () => { assert.strictEqual(c.isSessionReused(), false); early = c.getSession(); });
      c.resume().on('close', resolve);
    });
    if (last) s.close();
  }
})();
