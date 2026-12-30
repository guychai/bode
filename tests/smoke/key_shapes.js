// Keys in DER say one thing in one way: what is left over in a sequence, padded numbers and names, and curves with a wrong cofactor are refused, as in Node.
const crypto = require('crypto');
const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const tlv = (tag, ...parts) => { const b = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'hex') : p))); return Buffer.concat([Buffer.from([tag, ...len(b.length)]), b]); };
const seq = (...parts) => tlv(0x30, ...parts);
const int = (b) => { b = Buffer.from(b); while (b.length > 1 && b[0] === 0) b = b.subarray(1); return tlv(2, b[0] & 0x80 ? Buffer.concat([Buffer.alloc(1), b]) : b); };
const show = (name, der, type = 'spki') => {
  let r;
  try {
    const k = (type === 'pkcs8' || type === 'sec1' ? crypto.createPrivateKey : crypto.createPublicKey)({ key: der, format: 'der', type });
    r = `${k.asymmetricKeyType} ${JSON.stringify(k.asymmetricKeyDetails, (_, v) => (typeof v === 'bigint' ? `${v}` : v))}`;
  } catch { r = 'refused'; }
  console.log(`${name}: ${r}`);
};

const ec = '06072a8648ce3d0201', p256 = '06082a8648ce3d030107', nothing = '0500';
const ecdh = crypto.createECDH('prime256v1');
ecdh.setPrivateKey('11'.repeat(32), 'hex');
const point = tlv(3, '00', ecdh.getPublicKey());
show('a key', seq(seq(ec, p256), point));
show('more behind the key', seq(seq(ec, p256), point, nothing));
show('more in the algorithm', seq(seq(ec, p256, nothing), point));
show('the curve twice', seq(seq(ec, p256, p256), point));
show('an empty sequence more', seq(seq(ec, p256), point, seq()));
show('a padded name', seq(seq('0608802a8648ce3d0201', p256), point));
show('a padded name within', seq(seq(ec, '06092a808648ce3d030107'), point));
show('bytes behind it all', Buffer.concat([seq(seq(ec, p256), point), Buffer.from('0500', 'hex')]));

const p = 'ffffffff00000001000000000000000000000000ffffffffffffffffffffffff', a = `${p.slice(0, -1)}c`, b = '5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b';
const g = '046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5';
const n = 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551';
const curve = (...rest) => seq('020101', seq('06072a8648ce3d0101', int(Buffer.from(p, 'hex'))), seq(tlv(4, a), tlv(4, b)), tlv(4, g), ...rest), order = int(Buffer.from(n, 'hex'));
const spelled = (...rest) => seq(seq(ec, curve(...rest)), point);
show('a curve spelled out', spelled(order, '020101'));
show('without cofactor', spelled(order));
show('cofactor 0', spelled(order, '020100'));
show('cofactor -1', spelled(order, '0201ff'));
show('a padded cofactor', spelled(order, '02020001'));
show('more behind the cofactor', spelled(order, '020101', nothing));

const secret = seq('020101', tlv(4, '11'.repeat(32)));
show('a private key', seq('020100', seq(ec, p256), tlv(4, secret)), 'pkcs8');
show('with attributes', seq('020100', seq(ec, p256), tlv(4, secret), 'a000'), 'pkcs8');
show('with something else', seq('020100', seq(ec, p256), tlv(4, secret), 'a200'), 'pkcs8');
show('a padded version', seq('02020000', seq(ec, p256), tlv(4, secret)), 'pkcs8');
show('more in the inner key', seq('020100', seq(ec, p256), tlv(4, seq('020101', tlv(4, '11'.repeat(32)), nothing))), 'pkcs8');
show('sec1', seq('020101', tlv(4, '11'.repeat(32)), tlv(0xa0, p256)), 'sec1');
show('sec1 with two curves', seq('020101', tlv(4, '11'.repeat(32)), tlv(0xa0, p256, p256)), 'sec1');

const rsa = '06092a864886f70d010101', body = seq(int(Buffer.alloc(128, 0xab)), '0203010001');
show('RSA', seq(seq(rsa, nothing), tlv(3, '00', body)));
show('RSA with a null that is not empty', seq(seq(rsa, '050100'), tlv(3, '00', body)));
show('RSA with a third number', seq(seq(rsa, nothing), tlv(3, '00', seq(int(Buffer.alloc(128, 0xab)), '0203010001', '020100'))));
