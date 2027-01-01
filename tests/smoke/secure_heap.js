'use strict';
// --secure-heap: private keys of Diffie-Hellman and ECDH take memory there, give it back, and are not made elsewhere when it is full.
const { spawnSync } = require('node:child_process');
function run(flags, f) {
  const r = spawnSync(process.execPath, [...flags, '--expose-gc', '-e', `(${f})()`], { encoding: 'utf8' });
  console.log(flags.join(' '), r.status, r.stdout.trim());
}
run([], () => { const { total, used, utilization, min } = crypto.secureHeapUsed(); console.log(total, used, utilization, min); });
run(['--secure-heap=65536', '--secure-heap-min=4'], () => {
  const show = (what) => { const { total, used, utilization, min } = crypto.secureHeapUsed(); console.log(what, total, min, used > 0, utilization === used / total); };
  show('before');
  const a = crypto.createDiffieHellmanGroup('modp14'), b = crypto.createDiffieHellmanGroup('modp14');
  const pa = a.generateKeys(), pb = b.generateKeys();
  console.log(a.computeSecret(pb).equals(b.computeSecret(pa)));
  show('after');
  const c = crypto.createDiffieHellman(a.getPrime(), a.getGenerator());
  c.setPrivateKey(a.getPrivateKey());
  console.log(c.generateKeys().equals(pa), c.getPrivateKey().equals(a.getPrivateKey()));
  // 2 ** 9: two bytes, not as many as the prime has
  c.setPrivateKey(Buffer.of(9));
  const short = c.generateKeys();
  console.log(short.toString('hex'), c.getPublicKey('hex'), c.computeSecret(pa).equals(a.computeSecret(short)));
});
run(['--secure-heap=65536'], () => {
  const a = crypto.createECDH('prime256v1'), b = crypto.createECDH('prime256v1');
  a.generateKeys(); b.generateKeys();
  console.log(crypto.secureHeapUsed().used > 0, a.computeSecret(b.getPublicKey()).equals(b.computeSecret(a.getPublicKey())));
  const c = crypto.createECDH('prime256v1');
  c.setPrivateKey(a.getPrivateKey());
  console.log(c.getPublicKey().equals(a.getPublicKey()), c.getPrivateKey().equals(a.getPrivateKey()));
});
// full: refused. What nobody has any more gives its place back.
run(['--secure-heap=1024'], () => {
  const kept = [];
  let error;
  try { for (let i = 0; i < 200; i++) { const d = crypto.createDiffieHellmanGroup('modp18'); d.generateKeys(); kept.push(d); } } catch (e) { error = e.code; }
  console.log(kept.length > 2, kept.length < 100, error);
  kept.length = 0;
  setImmediate(() => {
    gc();
    // (a public key comes without zeros in front, so that one in 256 is shorter than the prime of 1024 bytes)
    const d = crypto.createDiffieHellmanGroup('modp18'), key = d.generateKeys();
    console.log(key.length <= 1024, key.length > 1000, key[0] !== 0, d.getPublicKey().equals(key));
    console.log(crypto.secureHeapUsed().used < 1024);
  });
});
