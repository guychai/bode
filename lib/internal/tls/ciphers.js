'use strict';
// The cipher suites of TLS 1.3 and 1.2 that are supported, and OpenSSL's language for lists of them.
const { osslError } = require('internal/crypto/util');

/** Number, key exchange, authentication, encryption ("G" for GCM, "M" for CCM, with /8 for its short tag, "C" for ChaCha20-Poly1305, "A" for ARIA with GCM, "L" for Camellia, else AES with CBC and its MAC), oldest version; best first, as OpenSSL has them. */
const kTable = `1302 any any G256 4,1303 any any C 4,1301 any any G128 4,1304 any any M128 4,1305 any any M128/8 4,
c02c ECDHE ECDSA G256 3,c030 ECDHE RSA G256 3,00a3 DHE DSS G256 3,009f DHE RSA G256 3,cca9 ECDHE ECDSA C 3,cca8 ECDHE RSA C 3,ccaa DHE RSA C 3,c0ad ECDHE ECDSA M256 3,c09f DHE RSA M256 3,c05d ECDHE ECDSA A256 3,
c061 ECDHE RSA A256 3,c057 DHE DSS A256 3,c053 DHE RSA A256 3,00a7 DHE NULL G256 3,c02b ECDHE ECDSA G128 3,c02f ECDHE RSA G128 3,00a2 DHE DSS G128 3,009e DHE RSA G128 3,c0ac ECDHE ECDSA M128 3,c09e DHE RSA M128 3,
c05c ECDHE ECDSA A128 3,c060 ECDHE RSA A128 3,c056 DHE DSS A128 3,c052 DHE RSA A128 3,00a6 DHE NULL G128 3,c0af ECDHE ECDSA M256/8 3,c0ae ECDHE ECDSA M128/8 3,c0a3 DHE RSA M256/8 3,c0a2 DHE RSA M128/8 3,
c024 ECDHE ECDSA 256/384 3,c028 ECDHE RSA 256/384 3,006b DHE RSA 256/256 3,006a DHE DSS 256/256 3,c073 ECDHE ECDSA L256/384 3,c077 ECDHE RSA L256/384 3,00c4 DHE RSA L256/256 3,00c3 DHE DSS L256/256 3,006d DHE NULL 256/256 3,
00c5 DHE NULL L256/256 3,c023 ECDHE ECDSA 128/256 3,c027 ECDHE RSA 128/256 3,0067 DHE RSA 128/256 3,0040 DHE DSS 128/256 3,c072 ECDHE ECDSA L128/256 3,c076 ECDHE RSA L128/256 3,00be DHE RSA L128/256 3,00bd DHE DSS L128/256 3,
006c DHE NULL 128/256 3,00bf DHE NULL L128/256 3,c00a ECDHE ECDSA 256/1 1,c014 ECDHE RSA 256/1 1,0039 DHE RSA 256/1 0,0038 DHE DSS 256/1 0,0088 DHE RSA L256/1 0,0087 DHE DSS L256/1 0,c019 ECDHE NULL 256/1 1,
003a DHE NULL 256/1 0,0089 DHE NULL L256/1 0,c009 ECDHE ECDSA 128/1 1,c013 ECDHE RSA 128/1 1,0033 DHE RSA 128/1 0,0032 DHE DSS 128/1 0,0045 DHE RSA L128/1 0,0044 DHE DSS L128/1 0,c018 ECDHE NULL 128/1 1,0034 DHE NULL 128/1 0,
0046 DHE NULL L128/1 0,00ad RSAPSK RSA G256 3,00ab DHEPSK PSK G256 3,ccae RSAPSK RSA C 3,ccad DHEPSK PSK C 3,ccac ECDHEPSK PSK C 3,c0a7 DHEPSK PSK M256 3,c06f RSAPSK RSA A256 3,c06d DHEPSK PSK A256 3,009d RSA RSA G256 3,
c09d RSA RSA M256 3,c051 RSA RSA A256 3,00a9 PSK PSK G256 3,ccab PSK PSK C 3,c0a5 PSK PSK M256 3,c06b PSK PSK A256 3,00ac RSAPSK RSA G128 3,00aa DHEPSK PSK G128 3,c0a6 DHEPSK PSK M128 3,c06e RSAPSK RSA A128 3,
c06c DHEPSK PSK A128 3,009c RSA RSA G128 3,c09c RSA RSA M128 3,c050 RSA RSA A128 3,00a8 PSK PSK G128 3,c0a4 PSK PSK M128 3,c06a PSK PSK A128 3,c0ab DHEPSK PSK M256/8 3,c0aa DHEPSK PSK M128/8 3,c0a1 RSA RSA M256/8 3,
c0a0 RSA RSA M128/8 3,c0a9 PSK PSK M256/8 3,c0a8 PSK PSK M128/8 3,003d RSA RSA 256/256 3,00c0 RSA RSA L256/256 3,003c RSA RSA 128/256 3,00ba RSA RSA L128/256 3,c038 ECDHEPSK PSK 256/384 1,c036 ECDHEPSK PSK 256/1 1,
00b7 RSAPSK RSA 256/384 1,00b3 DHEPSK PSK 256/384 1,0095 RSAPSK RSA 256/1 0,0091 DHEPSK PSK 256/1 0,c09b ECDHEPSK PSK L256/384 1,c099 RSAPSK RSA L256/384 1,c097 DHEPSK PSK L256/384 1,0035 RSA RSA 256/1 0,0084 RSA RSA L256/1 0,
00af PSK PSK 256/384 1,008d PSK PSK 256/1 0,c095 PSK PSK L256/384 1,c037 ECDHEPSK PSK 128/256 1,c035 ECDHEPSK PSK 128/1 1,00b6 RSAPSK RSA 128/256 1,00b2 DHEPSK PSK 128/256 1,0094 RSAPSK RSA 128/1 0,0090 DHEPSK PSK 128/1 0,
c09a ECDHEPSK PSK L128/256 1,c098 RSAPSK RSA L128/256 1,c096 DHEPSK PSK L128/256 1,002f RSA RSA 128/1 0,0041 RSA RSA L128/1 0,00ae PSK PSK 128/256 1,008c PSK PSK 128/1 0,c094 PSK PSK L128/256 1`;
const kVersionTexts = ['SSLv3', 'TLSv1.0', '', 'TLSv1.2', 'TLSv1.3'];
const kHashes = { __proto__: null, 1: 2, 256: 4, 384: 5 };

function makeSuite(row) {
  const [hex, kx, au, code, since] = row.split(' '), old = Number(since), m = /^(\D*)(\d*)\/?(\d*)$/.exec(code);
  const enc = m[1] === 'G' || m[1] === 'A' ? 'gcm' : m[1] === 'C' ? 'chacha' : m[1] === 'M' ? 'ccm' : 'cbc', bits = enc === 'chacha' ? 256 : Number(m[2]), cipher = m[1] === 'A' ? 'ARIA' : m[1] === 'L' ? 'CAMELLIA' : enc === 'chacha' ? 'CHACHA20' : 'AES';
  const mac = enc === 'cbc' ? kHashes[m[3]] : 0, sha = enc === 'cbc' ? (m[3] === '1' ? '' : m[3]) : enc === 'gcm' && bits === 256 ? '384' : '256';
  const psk = kx.endsWith('PSK'), who = kx.replace(/(?<=.)PSK$/, '');
  const s = { id: parseInt(hex, 16), kx, au, enc, cipher, bits, mac, min: old === 0 ? 0x301 : 0x300 + old, hash: sha === '384' ? 5 : 4, tag: enc === 'ccm' && m[3] === '8' ? 8 : 16, versionText: kVersionTexts[old], algorithm: `${cipher.toLowerCase()}-${bits}-${enc}` };
  const mode = enc === 'gcm' ? `${cipher}_${bits}_GCM` : enc === 'chacha' ? 'CHACHA20_POLY1305' : enc === 'ccm' ? `AES_${bits}_CCM${s.tag === 8 ? '_8' : ''}` : `${cipher}_${bits}_CBC`;
  if (kx === 'any') { s.name = s.standardName = `TLS_${mode}_SHA${sha}`; return s; }
  if (au === 'NULL') {
    const say = `${cipher}${bits}-${enc === 'gcm' ? 'GCM-' : ''}SHA${sha}`, dh = kx.slice(0, -1);
    s.standardName = `TLS_${dh}_anon_WITH_${mode}_SHA${sha}`;
    s.name = `${dh === 'DH' ? 'ADH' : 'AECDH'}-${say}`;
    return s;
  }
  const first = psk ? (who === 'PSK' ? 'PSK' : `${who}_PSK`) : kx === 'RSA' ? 'RSA' : `${kx}_${au}`;
  if (enc === 'ccm') {
    s.standardName = `TLS_${who === 'DHE' && psk && s.tag === 8 ? 'PSK_DHE' : first}_WITH_${mode}`;
    s.name = `${first === 'RSA' ? '' : `${first.replace('_', '-')}-`}AES${bits}-CCM${s.tag === 8 ? '8' : ''}`;
    return s;
  }
  s.standardName = `TLS_${first}_WITH_${mode}_SHA${sha}`;
  const own = first === 'RSA' ? '' : cipher === 'ARIA' && first === 'ECDHE_RSA' ? 'ECDHE-' : `${first.replace('_', '-')}-`;
  s.name = `${own}${enc === 'chacha' ? 'CHACHA20-POLY1305' : `${cipher}${bits}-${enc === 'gcm' ? 'GCM-' : psk && cipher === 'AES' ? 'CBC-' : ''}SHA${sha}`}`;
  return s;
}
const kSuites = kTable.replaceAll('\n', '').split(',').map(makeSuite);
/** Suites that lists may name, but that are never offered and never taken: those that encrypt nothing, and SRP. A list of nothing else is no error yet; there is just nothing to connect with. */
function makeNever(row) {
  const [first, kx, au, code, since] = row.split(' '), [, cipher, bits, sha] = /^(NULL|AES)(\d*)-(\w+)$/.exec(code), whole = cipher === 'NULL' ? 'NULL' : `AES-${bits}-CBC`;
  return {
    name: `${first === '' ? '' : `${first}-`}${whole}-${sha}`, never: true, kx, au, cipher, bits: Number(bits), mac: sha === 'MD5' ? 'md5' : kHashes[sha.slice(3) || 1], versionText: kVersionTexts[since],
    standardName: `TLS_${first === '' ? 'RSA' : first === 'AECDH' ? 'ECDH_anon' : first.replace('-', '_').replace('SRP', 'SRP_SHA')}_WITH_${whole.replaceAll('-', '_')}_${sha}`,
  };
}
const kNever = ['ECDHE-ECDSA ECDHE ECDSA NULL-SHA 1', 'ECDHE-RSA ECDHE RSA NULL-SHA 1', 'AECDH ECDHE NULL NULL-SHA 1', ' RSA RSA NULL-SHA256 3', ' RSA RSA NULL-SHA 0', ' RSA RSA NULL-MD5 0',
  ...['ECDHE-PSK ECDHEPSK PSK', 'RSA-PSK RSAPSK RSA', 'DHE-PSK DHEPSK PSK', 'PSK PSK PSK'].flatMap((who, i) => [`${who} NULL-SHA384 1`, `${who} NULL-SHA256 1`, `${who} NULL-SHA ${i === 0 ? 1 : 0}`]),
  ...['SRP-DSS SRP DSS', 'SRP-RSA SRP RSA', 'SRP SRP SRP'].flatMap((who) => [`${who} AES256-SHA 0`, `${who} AES128-SHA 0`])].map(makeNever);
const byId = new Map(kSuites.map((s) => [s.id, s]));
const kNew = kSuites.filter((s) => s.min === 0x304), kOld = kSuites.filter((s) => s.min < 0x304);

const kPsk = (s) => s.kx.endsWith('PSK');
const has = (key, ...values) => (s) => values.includes(s[key]);
const kCcm = has('enc', 'ccm');
/** Both sides without a certificate: whoever is in between can be either. Only for level 0, and only when asked for. */
const kAnon = has('au', 'NULL'), kDh = has('kx', 'DHE'), kEcdh = has('kx', 'ECDHE'), kDhe = (s) => kDh(s) && !kAnon(s), kEcdhe = (s) => kEcdh(s) && !kAnon(s), kNone = () => false, kClear = has('cipher', 'NULL'), kSecret = (s) => !kClear(s);
const kDss = has('au', 'DSS'), kShort = has('tag', 8), kNotDefault = (s) => kCcm(s) || kAnon(s) || kDss(s) || s.cipher === 'ARIA' || s.cipher === 'CAMELLIA';
const sized = (cipher, bits) => (s) => s.cipher === cipher && s.bits === bits;
/** What the words of cipher lists stand for; those for ciphers that are not known stand for none. */
const kWords = {
  '__proto__': null, 'ALL': kSecret, 'HIGH': (s) => kSecret(s) && !kShort(s), 'MEDIUM': kShort, 'LOW': kNone, 'COMPLEMENTOFALL': kClear, 'COMPLEMENTOFDEFAULT': kNotDefault, 'eNULL': kClear, 'NULL': kClear, 'aNULL': kAnon,
  'kRSA': has('kx', 'RSA'), 'RSA': has('kx', 'RSA'), 'kDHE': kDh, 'kEDH': kDh, 'DH': kDh, 'DHE': kDhe, 'EDH': kDhe, 'ADH': (s) => kDh(s) && kAnon(s), 'kECDHE': kEcdh, 'kEECDH': kEcdh, 'ECDH': kEcdh, 'ECDHE': kEcdhe, 'EECDH': kEcdhe, 'AECDH': (s) => kEcdh(s) && kAnon(s),
  'kPSK': has('kx', 'PSK'), 'kRSAPSK': has('kx', 'RSAPSK'), 'kDHEPSK': has('kx', 'DHEPSK'), 'kECDHEPSK': has('kx', 'ECDHEPSK'), 'PSK': kPsk,
  'aRSA': has('au', 'RSA'), 'aECDSA': has('au', 'ECDSA'), 'ECDSA': has('au', 'ECDSA'), 'aPSK': has('au', 'PSK'), 'aDSS': kDss, 'DSS': kDss, 'kSRP': has('kx', 'SRP'), 'SRP': has('kx', 'SRP'), 'aSRP': has('au', 'SRP'),
  'AES128': sized('AES', 128), 'AES256': sized('AES', 256), 'AES': has('cipher', 'AES'), 'AESGCM': (s) => s.enc === 'gcm' && s.cipher === 'AES', 'AESCCM': kCcm, 'AESCCM8': kShort, 'CHACHA20': has('enc', 'chacha'),
  'ARIA': has('cipher', 'ARIA'), 'ARIAGCM': has('cipher', 'ARIA'), 'ARIA128': sized('ARIA', 128), 'ARIA256': sized('ARIA', 256), 'CAMELLIA': has('cipher', 'CAMELLIA'), 'CAMELLIA128': sized('CAMELLIA', 128), 'CAMELLIA256': sized('CAMELLIA', 256),
  'MD5': has('mac', 'md5'), 'SHA1': has('mac', 2), 'SHA': has('mac', 2), 'SHA256': has('mac', 4), 'SHA384': has('mac', 5),
  'SSLv3': has('versionText', 'SSLv3'), 'TLSv1': has('versionText', 'TLSv1.0'), 'TLSv1.0': has('versionText', 'TLSv1.0'), 'TLSv1.2': has('versionText', 'TLSv1.2'),
};
/** In bits. A tag of eight bytes is guessed sooner than a key. */
const strength = (s) => (s.tag === 8 ? 64 : s.bits);
/** What each level of security asks for, in bits. */
const kLevelBits = [0, 80, 112, 128, 192, 256];
/** Whether a level of security lets a suite be used: from the third on also only one whose keys cannot be found out later with that of the certificate. */
const strongSuite = (s, level) => !s.never && (level === 0 || (!kAnon(s) && strength(s) >= kLevelBits[level] && (level < 3 || s.min === 0x304 || s.kx.includes('DHE')) && !(level > 3 && s.enc === 'cbc' && s.mac === 2)));
const noMatch = () => sslConfigError(185, 'no cipher match');
/** An error of a context: like those of OpenSSL, but the code starts with ERR_SSL. */
function sslConfigError(number, reason) {
  const e = osslError('SSL', number, reason);
  e.code = `ERR_SSL_${reason.replaceAll(' ', '_').toUpperCase()}`;
  return e;
}

/** The suites up to TLS 1.2 a list names, as { suites, level, never }; `never` when it names some that are never used too; level is undefined unless @SECLEVEL sets it. */
let last = { text: undefined, suites: undefined, level: undefined }; // every connection without a context of its own asks for the same
function parseCiphers(text) {
  if (text !== last.text) last = { text, ...readCiphers(text) };
  return last;
}
function readCiphers(text) {
  // the suites not taken stay in the list too: adding one moves it to the end, and "-" to the front, from where it may be added again
  let order = [...kOld, ...kNever], level;
  const taken = new Set();
  const apply = (rule, match) => {
    const hit = order.filter((s) => match(s) && taken.has(s) === (rule !== ''));
    if (rule === '!') { order = order.filter((s) => !match(s)); for (const s of [...taken]) if (match(s)) taken.delete(s); return; }
    const rest = order.filter((s) => !hit.includes(s));
    if (rule === '-') { for (const s of hit) taken.delete(s); order = [...hit, ...rest]; return; }
    if (rule === '') for (const s of hit) taken.add(s);
    order = [...rest, ...hit];
  };
  if (text.startsWith('DEFAULT')) { apply('', kWords.ALL); apply('!', kNotDefault); text = text.slice(7); }
  for (const item of text.replaceAll('@', ':@').split(/[:;, ]/)) {
    if (item === '') continue;
    if (item[0] === '@') {
      if (item === '@STRENGTH') { const on = order.filter((s) => taken.has(s)).sort((a, b) => strength(b) - strength(a)); order = [...order.filter((s) => !taken.has(s)), ...on]; continue; }
      const m = /^@SECLEVEL=([0-5])$/.exec(item);
      if (m === null) throw sslConfigError(280, 'invalid command');
      level = Number(m[1]);
      continue;
    }
    const rule = '!-+'.includes(item[0]) ? item[0] : '', words = item.slice(rule.length).split('+');
    const tests = words.map((w) => kWords[w] ?? ([...kOld, ...kNever].some((s) => s.name === w || s.standardName === w) ? (s) => s.name === w || s.standardName === w : undefined));
    if (tests.includes(undefined)) continue; // as in OpenSSL, words it does not know are passed over
    apply(rule, (s) => tests.every((t) => t(s)));
  }
  if (taken.size === 0) throw noMatch();
  return { suites: order.filter((s) => taken.has(s) && !s.never), level, never: [...taken].some((s) => s.never) };
}
/** Suites by their standard names, like parseCiphers(); those that are not known are passed over. OpenSSL takes older ones than TLS 1.3 here too. */
function parseSuites(text) {
  const r = [];
  for (const name of text.split(':')) {
    const s = [...kSuites, ...kNever].find((x) => x.standardName === name.trim());
    if (s !== undefined && !r.includes(s)) r.push(s);
  }
  if (r.length === 0) throw noMatch();
  return { suites: r.filter((s) => !s.never), never: r.some((s) => s.never) };
}
const kDefaultSuites = kNew.slice(0, 3);
/** Without those that have to be asked for by name. */
const getCiphers = () => kSuites.filter((s) => s.kx === 'any' || !kNotDefault(s)).map((s) => s.name.toLowerCase()).sort();

module.exports = { byId, parseCiphers, parseSuites, getCiphers, kDefaultSuites, kPsk, kLevelBits, strongSuite, sslConfigError };
