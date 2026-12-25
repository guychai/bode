'use strict';
// The cipher suites of TLS 1.3 and 1.2 that are supported, and OpenSSL's language for lists of them.
const { osslError } = require('internal/crypto/util');

/** Number, key exchange, authentication, encryption ("G" for GCM, "C" for ChaCha20-Poly1305, else CBC and its MAC), oldest version; best first, as OpenSSL has them. */
const kTable = `1302 any any G256 4,1303 any any C 4,1301 any any G128 4,1304 any any M128 4,1305 any any M8 4,
c02c ECDHE ECDSA G256 3,c030 ECDHE RSA G256 3,009f DHE RSA G256 3,cca9 ECDHE ECDSA C 3,cca8 ECDHE RSA C 3,ccaa DHE RSA C 3,c02b ECDHE ECDSA G128 3,c02f ECDHE RSA G128 3,009e DHE RSA G128 3,
c024 ECDHE ECDSA 256/384 3,c028 ECDHE RSA 256/384 3,006b DHE RSA 256/256 3,c023 ECDHE ECDSA 128/256 3,c027 ECDHE RSA 128/256 3,0067 DHE RSA 128/256 3,
c00a ECDHE ECDSA 256/1 1,c014 ECDHE RSA 256/1 1,0039 DHE RSA 256/1 0,c009 ECDHE ECDSA 128/1 1,c013 ECDHE RSA 128/1 1,0033 DHE RSA 128/1 0,
00ad RSAPSK RSA G256 3,00ab DHEPSK PSK G256 3,ccae RSAPSK RSA C 3,ccad DHEPSK PSK C 3,ccac ECDHEPSK PSK C 3,009d RSA RSA G256 3,00a9 PSK PSK G256 3,ccab PSK PSK C 3,
00ac RSAPSK RSA G128 3,00aa DHEPSK PSK G128 3,009c RSA RSA G128 3,00a8 PSK PSK G128 3,003d RSA RSA 256/256 3,003c RSA RSA 128/256 3,
c038 ECDHEPSK PSK 256/384 1,c036 ECDHEPSK PSK 256/1 1,00b7 RSAPSK RSA 256/384 1,00b3 DHEPSK PSK 256/384 1,0095 RSAPSK RSA 256/1 0,0091 DHEPSK PSK 256/1 0,0035 RSA RSA 256/1 0,00af PSK PSK 256/384 1,008d PSK PSK 256/1 0,
c037 ECDHEPSK PSK 128/256 1,c035 ECDHEPSK PSK 128/1 1,00b6 RSAPSK RSA 128/256 1,00b2 DHEPSK PSK 128/256 1,0094 RSAPSK RSA 128/1 0,0090 DHEPSK PSK 128/1 0,002f RSA RSA 128/1 0,00ae PSK PSK 128/256 1,008c PSK PSK 128/1 0`;
const kVersionTexts = ['SSLv3', 'TLSv1.0', '', 'TLSv1.2', 'TLSv1.3'];
const kHashes = { __proto__: null, 1: 2, 256: 4, 384: 5 };

function makeSuite(row) {
  const [hex, kx, au, code, since] = row.split(' '), old = Number(since), m = /^(\D*)(\d*)\/?(\d*)$/.exec(code);
  const enc = m[1] === 'G' ? 'gcm' : m[1] === 'C' ? 'chacha' : m[1] === 'M' ? 'ccm' : 'cbc', bits = enc === 'chacha' ? 256 : code === 'M8' ? 128 : Number(m[2]);
  const mac = enc === 'cbc' ? kHashes[m[3]] : 0, sha = enc === 'cbc' ? (m[3] === '1' ? '' : m[3]) : enc === 'gcm' && bits === 256 ? '384' : '256';
  const psk = kx.endsWith('PSK'), who = kx.replace(/(?<=.)PSK$/, '');
  const s = { id: parseInt(hex, 16), kx, au, enc, bits, mac, min: old === 0 ? 0x301 : 0x300 + old, hash: sha === '384' ? 5 : 4, tag: code === 'M8' ? 8 : 16, versionText: kVersionTexts[old] };
  const mode = enc === 'gcm' ? `AES_${bits}_GCM` : enc === 'chacha' ? 'CHACHA20_POLY1305' : enc === 'ccm' ? `AES_128_CCM${s.tag === 8 ? '_8' : ''}` : `AES_${bits}_CBC`;
  if (kx === 'any') { s.name = s.standardName = `TLS_${mode}_SHA${sha}`; return s; }
  const first = psk ? (who === 'PSK' ? 'PSK' : `${who}_PSK`) : kx === 'RSA' ? 'RSA' : `${kx}_${au}`;
  s.standardName = `TLS_${first}_WITH_${mode}_SHA${sha}`;
  s.name = `${first === 'RSA' ? '' : `${first.replace('_', '-')}-`}${enc === 'chacha' ? 'CHACHA20-POLY1305' : `AES${bits}-${enc === 'gcm' ? 'GCM-' : psk ? 'CBC-' : ''}SHA${sha}`}`;
  return s;
}
const kSuites = kTable.replaceAll('\n', '').split(',').map(makeSuite);
const byId = new Map(kSuites.map((s) => [s.id, s]));
const kNew = kSuites.filter((s) => s.min === 0x304), kOld = kSuites.filter((s) => s.min < 0x304);

const kPsk = (s) => s.kx.endsWith('PSK');
const has = (key, ...values) => (s) => values.includes(s[key]);
const kDhe = has('kx', 'DHE'), kEcdhe = has('kx', 'ECDHE'), kNone = () => false;
/** What the words of cipher lists stand for; those for ciphers that are not supported stand for none. */
const kWords = {
  '__proto__': null, 'ALL': () => true, 'HIGH': () => true, 'MEDIUM': kNone, 'LOW': kNone, 'COMPLEMENTOFALL': kNone, 'COMPLEMENTOFDEFAULT': kNone, 'eNULL': kNone, 'NULL': kNone, 'aNULL': kNone,
  'kRSA': has('kx', 'RSA'), 'RSA': has('kx', 'RSA'), 'kDHE': kDhe, 'kEDH': kDhe, 'DH': kDhe, 'DHE': kDhe, 'EDH': kDhe, 'kECDHE': kEcdhe, 'kEECDH': kEcdhe, 'ECDH': kEcdhe, 'ECDHE': kEcdhe, 'EECDH': kEcdhe,
  'kPSK': has('kx', 'PSK'), 'kRSAPSK': has('kx', 'RSAPSK'), 'kDHEPSK': has('kx', 'DHEPSK'), 'kECDHEPSK': has('kx', 'ECDHEPSK'), 'PSK': kPsk,
  'aRSA': has('au', 'RSA'), 'aECDSA': has('au', 'ECDSA'), 'ECDSA': has('au', 'ECDSA'), 'aPSK': has('au', 'PSK'),
  'AES128': (s) => s.enc !== 'chacha' && s.bits === 128, 'AES256': (s) => s.enc !== 'chacha' && s.bits === 256, 'AES': (s) => s.enc !== 'chacha', 'AESGCM': has('enc', 'gcm'), 'AESCCM': kNone, 'AESCCM8': kNone, 'CHACHA20': has('enc', 'chacha'),
  'SHA1': has('mac', 2), 'SHA': has('mac', 2), 'SHA256': has('mac', 4), 'SHA384': has('mac', 5),
  'SSLv3': has('versionText', 'SSLv3'), 'TLSv1': has('versionText', 'TLSv1.0'), 'TLSv1.0': has('versionText', 'TLSv1.0'), 'TLSv1.2': has('versionText', 'TLSv1.2'),
};
const noMatch = () => sslConfigError(185, 'no cipher match');
/** An error of a context: like those of OpenSSL, but the code starts with ERR_SSL. */
function sslConfigError(number, reason) {
  const e = osslError('SSL', number, reason);
  e.code = `ERR_SSL_${reason.replaceAll(' ', '_').toUpperCase()}`;
  return e;
}

/** The suites up to TLS 1.2 a list names, as { suites, level }; level is undefined unless @SECLEVEL sets it. */
function parseCiphers(text) {
  // the suites not taken stay in the list too: adding one moves it to the end, and "-" to the front, from where it may be added again
  let order = [...kOld], level;
  const taken = new Set();
  const apply = (rule, match) => {
    const hit = order.filter((s) => match(s) && taken.has(s) === (rule !== ''));
    if (rule === '!') { order = order.filter((s) => !match(s)); for (const s of [...taken]) if (match(s)) taken.delete(s); return; }
    const rest = order.filter((s) => !hit.includes(s));
    if (rule === '-') { for (const s of hit) taken.delete(s); order = [...hit, ...rest]; return; }
    if (rule === '') for (const s of hit) taken.add(s);
    order = [...rest, ...hit];
  };
  if (text.startsWith('DEFAULT')) { apply('', kWords.ALL); text = text.slice(7); }
  for (const item of text.replaceAll('@', ':@').split(/[:;, ]/)) {
    if (item === '') continue;
    if (item[0] === '@') {
      if (item === '@STRENGTH') { const on = order.filter((s) => taken.has(s)).sort((a, b) => b.bits - a.bits); order = [...order.filter((s) => !taken.has(s)), ...on]; continue; }
      const m = /^@SECLEVEL=([0-5])$/.exec(item);
      if (m === null) throw sslConfigError(280, 'invalid command');
      level = Number(m[1]);
      continue;
    }
    const rule = '!-+'.includes(item[0]) ? item[0] : '', words = item.slice(rule.length).split('+');
    const tests = words.map((w) => kWords[w] ?? (kOld.some((s) => s.name === w || s.standardName === w) ? (s) => s.name === w || s.standardName === w : undefined));
    if (tests.includes(undefined)) continue; // as in OpenSSL, words it does not know are passed over
    apply(rule, (s) => tests.every((t) => t(s)));
  }
  const suites = order.filter((s) => taken.has(s));
  if (suites.length === 0) throw noMatch();
  return { suites, level };
}
/** The suites of TLS 1.3 by their names; those that are not known are passed over. */
function parseSuites(text) {
  const r = [];
  for (const name of text.split(':')) {
    const s = kNew.find((x) => x.name === name.trim());
    if (s !== undefined && !r.includes(s)) r.push(s);
  }
  if (r.length === 0) throw noMatch();
  return r;
}
const kDefaultSuites = kNew.slice(0, 3);
const getCiphers = () => kSuites.map((s) => s.name.toLowerCase()).sort();

module.exports = { byId, parseCiphers, parseSuites, getCiphers, kDefaultSuites, kPsk, sslConfigError };
