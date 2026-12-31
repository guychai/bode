'use strict';
// The dictionaries of WebCrypto, which algorithm takes which one for what, and "normalizing an algorithm" with them.
const { converters: webidl, createDictionaryConverter, createEnumConverter, createInterfaceConverter, createSequenceConverter, requiredArguments, type } = require('internal/webidl');
const { emitExperimentalWarning } = require('internal/util');
const { byteLengthOf, bytesOf, copyOf, lengthOf } = require('internal/crypto/util');
const { isCryptoKey, slotsOf } = require('internal/crypto/keys');
const { kRaw } = require('internal/crypto/keydata');

const DOMException = require('internal/domexception');
const fail = (message, name) => new DOMException(message, name);
const none = Object.freeze({ __proto__: null });

const kNamedCurves = { '__proto__': null, 'P-256': 'prime256v1', 'P-384': 'secp384r1', 'P-521': 'secp521r1' };
const kMaxLength = 2 ** 31 - 1;
function validateMaxBufferLength(data, name, max = kMaxLength) { if (byteLengthOf(data) > max) throw fail(`${name} must be at most ${max} bytes`, 'OperationError'); }
function validateKmacKeyLength(length) { if (length < 32 || length % 8 !== 0) throw fail('Invalid key length', 'NotSupportedError'); }

// ---- converters

const converters = { __proto__: null, ...webidl };
converters.AlgorithmIdentifier = converters.HashAlgorithmIdentifier = (V, options) => (type(V) === 'Object' ? V : converters.DOMString(V, options));
converters.KeyFormat = createEnumConverter('KeyFormat', ['raw', 'raw-public', 'raw-seed', 'raw-secret', 'raw-private', 'pkcs8', 'spki', 'jwk']);
converters.KeyUsage = createEnumConverter('KeyUsage', ['encrypt', 'decrypt', 'sign', 'verify', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey', 'encapsulateBits', 'decapsulateBits', 'encapsulateKey', 'decapsulateKey']);
converters['sequence<KeyUsage>'] = createSequenceConverter(converters.KeyUsage);
converters.CryptoKey = createInterfaceConverter('CryptoKey', isCryptoKey);
converters.NamedCurve = converters.DOMString;
const bytesLike = (base, given) => (V, options = none) => base(V, { prefix: options.prefix, context: options.context, code: options.code, allowResizable: given && options.allowResizable === false ? false : true, allowShared: false });
converters.BigInteger = bytesLike(webidl.Uint8Array, false);
converters.BufferSource = bytesLike(webidl.BufferSource, true);
/** Integers in the dictionaries are never wrapped around. */
const exact = (name) => (V, options = none) => converters[name](V, { prefix: options.prefix, context: options.context, code: options.code, enforceRange: true });
const octet = exact('octet'), short = exact('unsigned short'), long = exact('unsigned long');
const { DOMString, BufferSource, HashAlgorithmIdentifier } = converters;

const text = (key) => ({ key, converter: DOMString });
converters.RsaOtherPrimesInfo = createDictionaryConverter('RsaOtherPrimesInfo', ['r', 'd', 't'].map(text));
converters['sequence<RsaOtherPrimesInfo>'] = createSequenceConverter(converters.RsaOtherPrimesInfo);
converters.JsonWebKey = createDictionaryConverter('JsonWebKey', [
  ...['kty', 'use', 'alg', 'crv', 'x', 'y', 'd', 'n', 'e', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'pub', 'priv'].map(text),
  { key: 'key_ops', converter: converters['sequence<DOMString>'] }, { key: 'ext', converter: converters.boolean }, { key: 'oth', converter: converters['sequence<RsaOtherPrimesInfo>'] },
]);

// ---- checks of single members, made when the operation begins and not when the dictionary is read

const operation = (message) => fail(message, 'OperationError');
function exactly(name, n) { return (V) => { if (byteLengthOf(V) !== n) throw operation(`${name} must contain exactly ${n} bytes`); }; }
function aesLength(V) { if (V !== 128 && V !== 192 && V !== 256) throw operation('AES key length must be 128, 192, or 256 bits'); }
function curve(V) { if (kNamedCurves[V] === undefined) throw fail('Unrecognized namedCurve', 'NotSupportedError'); }
/** An unsigned number of at most 32 bits from its bytes. */
function bigIntArrayToUnsignedInt(input) {
  let r = 0;
  const b = bytesOf(input), n = lengthOf(b);
  for (let i = 0; i < n; i++) {
    if (n - i > 4 && b[i]) throw operation('algorithm.publicExponent must fit in an unsigned 32-bit integer');
    r = (r << 8 | b[i]) >>> 0;
  }
  return r;
}
function exponent(V) {
  const e = bigIntArrayToUnsignedInt(V);
  if (e < 3) throw operation('algorithm.publicExponent must be at least 3');
  if (e % 2 === 0) throw operation('algorithm.publicExponent must be odd');
}
// OpenSSL 3.5 has no cSHAKE beyond SHAKE itself, so these must be empty
function noFunctionName(V) { if (byteLengthOf(V) !== 0) throw fail('Unsupported CShakeParams functionName', 'NotSupportedError'); }
function noCustomization(V) { if (byteLengthOf(V) !== 0) throw fail('Unsupported CShakeParams customization', 'NotSupportedError'); }
const kTagLengths = { __proto__: null, 'aes-gcm': [[32, 64, 96, 104, 112, 120, 128], 'AES-GCM'], 'aes-ocb': [[64, 96, 128], 'AES-OCB'], 'chacha20-poly1305': [[128], 'ChaCha20-Poly1305'] };
function aeadTag(V, dict) { const [allowed, name] = kTagLengths[dict.name.toLowerCase()]; if (!allowed.includes(V)) throw operation(`${V} is not a valid ${name} tag length`); }
function aeadIv(V, dict) {
  switch (dict.name.toLowerCase()) {
    case 'chacha20-poly1305': return exactly('algorithm.iv', 12)(V);
    case 'aes-ocb': if (byteLengthOf(V) > 15) throw operation('AES-OCB algorithm.iv must be no more than 15 bytes'); return;
    default: return validateMaxBufferLength(V, 'algorithm.iv');
  }
}
function peerKey(V, dict) {
  const { data, algorithm } = slotsOf(V);
  if (data.type !== 'public') throw fail('algorithm.public must be a public key', 'InvalidAccessError');
  if (algorithm.name.toLowerCase() !== dict.name.toLowerCase()) throw fail('key algorithm mismatch', 'InvalidAccessError');
}
const wholeBytes = (name, error, zero) => (V) => { if (V % 8 !== 0 || (V === 0 && zero)) throw fail(`Invalid ${name} outputLength`, error); };

const must = (key, converter, validator = undefined) => ({ key, converter, required: true, validator });
const may = (key, converter, validator = undefined) => ({ key, converter, validator });
const hash = must('hash', HashAlgorithmIdentifier), aes = [must('length', short, aesLength)];
const macKey = (error, name) => [hash, may('length', long, (V) => { if (V === 0) throw fail(`${name}.length cannot be 0`, error); })];
const rsaKey = [must('modulusLength', long, (V) => { if (V < 512) throw operation('algorithm.modulusLength must be at least 512'); }), must('publicExponent', converters.BigInteger, exponent)];
/** The members of each dictionary beside the name, as one or more dictionaries that inherit from each other. */
const kDictionaries = {
  RsaKeyGenParams: [rsaKey], RsaHashedKeyGenParams: [rsaKey, [hash]], RsaHashedImportParams: [[hash]],
  RsaPssParams: [[must('saltLength', long)]], RsaOaepParams: [[may('label', BufferSource)]],
  EcKeyImportParams: [[must('namedCurve', DOMString, curve)]], EcKeyGenParams: [[must('namedCurve', DOMString, curve)]], EcdsaParams: [[hash]],
  EcdhKeyDeriveParams: [[must('public', converters.CryptoKey, peerKey)]],
  AesKeyGenParams: [aes], AesDerivedKeyParams: [aes],
  AesCbcParams: [[must('iv', BufferSource, exactly('algorithm.iv', 16))]],
  AesCtrParams: [[must('counter', BufferSource, exactly('algorithm.counter', 16)), must('length', octet, (V) => { if (V === 0 || V > 128) throw operation('AES-CTR algorithm.length must be between 1 and 128'); })]],
  AeadParams: [[must('iv', BufferSource, aeadIv), may('additionalData', BufferSource, (V) => validateMaxBufferLength(V, 'algorithm.additionalData')), may('tagLength', octet, aeadTag)]],
  HmacKeyGenParams: [macKey('OperationError', 'HmacKeyGenParams')], HmacImportParams: [macKey('DataError', 'HmacImportParams')],
  KmacKeyGenParams: [[may('length', long, validateKmacKeyLength)]], KmacImportParams: [[may('length', long, validateKmacKeyLength)]],
  KmacParams: [[must('outputLength', long, wholeBytes('KmacParams', 'NotSupportedError', false)), may('customization', BufferSource)]],
  HkdfParams: [[hash, must('salt', BufferSource), must('info', BufferSource, (V) => validateMaxBufferLength(V, 'algorithm.info', 1024))]],
  Pbkdf2Params: [[must('salt', BufferSource), must('iterations', long), hash]],
  Argon2Params: [[
    must('nonce', BufferSource, (V) => { if (byteLengthOf(V) < 8) throw operation('nonce must be at least 8 bytes'); }),
    must('parallelism', long, (V) => { if (V === 0 || V > 2 ** 24 - 1) throw operation('parallelism must be > 0 and <= 16777215'); }),
    must('memory', long, (V, dict) => { if (V < 8 * dict.parallelism) throw operation('memory must be at least 8 times the degree of parallelism'); }),
    must('passes', long, (V) => { if (V === 0) throw operation('passes must be > 0'); }),
    may('version', octet, (V) => { if (V !== 0x13) throw operation(`${V} is not a valid Argon2 version`); }),
    may('secretValue', BufferSource), may('associatedData', BufferSource),
  ]],
  ContextParams: [[may('context', BufferSource, (V) => validateMaxBufferLength(V, 'ContextParams.context', 255))]],
  CShakeParams: [[must('outputLength', long, wholeBytes('CShakeParams', 'NotSupportedError', false)), may('functionName', BufferSource, noFunctionName), may('customization', BufferSource, noCustomization)]],
  KangarooTwelveParams: [[must('outputLength', long, wholeBytes('KangarooTwelveParams', 'OperationError', true)), may('customization', BufferSource, (V) => validateMaxBufferLength(V, 'KangarooTwelveParams.customization', 512))]],
  TurboShakeParams: [[
    must('outputLength', long, wholeBytes('TurboShakeParams', 'OperationError', true)),
    may('domainSeparation', octet, (V) => { if (V < 1 || V > 0x7F) throw operation('TurboShakeParams.domainSeparation must be in range 0x01-0x7f'); }),
  ]],
};
const nameMember = [must('name', DOMString)];
converters.Algorithm = createDictionaryConverter('Algorithm', nameMember);
/** Reads a dictionary without its name, which has been read before; `sorted` are its members in reading order. */
const algorithmConverters = { __proto__: null }, members = { __proto__: null };
for (const name of Object.keys(kDictionaries)) {
  const bare = kDictionaries[name].map((d) => d.map(({ validator, ...m }) => m));
  members[name] = kDictionaries[name].map((d) => d.toSorted((a, b) => (a.key < b.key ? -1 : 1))).flat();
  converters[name] = createDictionaryConverter(name, [nameMember, ...bare]);
  algorithmConverters[name] = createDictionaryConverter(name, bare);
}
const validators = { __proto__: null };
for (const name of Object.keys(kDictionaries)) {
  const list = members[name];
  validators[name] = (algorithm) => { for (let i = 0; i < list.length; i++) { const { key, validator } = list[i]; if (validator !== undefined && algorithm[key] !== undefined) validator(algorithm[key], algorithm); } };
}

// ---- the registry

const kKeyed = { exportKey: null, importKey: null };
const cipher = (params, generate = 'AesKeyGenParams', length = 'AesDerivedKeyParams') => ({ 'generateKey': generate, ...kKeyed, 'encrypt': params, 'decrypt': params, 'get key length': length });
const pair = (more, generate = null, load = null) => ({ generateKey: generate, exportKey: null, importKey: load, ...more });
const signing = (params) => ({ sign: params, verify: params });
const mac = (kind, params) => ({ 'generateKey': `${kind}KeyGenParams`, 'exportKey': null, 'importKey': `${kind}ImportParams`, ...signing(params), 'get key length': `${kind}ImportParams` });
const kdf = (params) => ({ 'importKey': null, 'deriveBits': params, 'get key length': null });
const hashing = (params = null) => ({ digest: params });
const kem = () => pair({ 'encapsulate': null, 'decapsulate': null, 'get shared key length': null });
const rsa = (more) => pair(more, 'RsaHashedKeyGenParams', 'RsaHashedImportParams'), ec = (more) => pair(more, 'EcKeyGenParams', 'EcKeyImportParams');
/** Algorithm, operation, dictionary; null where a name is all there is. */
const kAlgorithms = {
  'AES-CBC': cipher('AesCbcParams'), 'AES-CTR': cipher('AesCtrParams'), 'AES-GCM': cipher('AeadParams'),
  'AES-KW': { 'generateKey': 'AesKeyGenParams', ...kKeyed, 'get key length': 'AesDerivedKeyParams', 'wrapKey': null, 'unwrapKey': null },
  'AES-OCB': cipher('AeadParams'), 'Argon2d': kdf('Argon2Params'), 'Argon2i': kdf('Argon2Params'), 'Argon2id': kdf('Argon2Params'),
  'ChaCha20-Poly1305': cipher('AeadParams', null, null),
  'cSHAKE128': hashing('CShakeParams'), 'cSHAKE256': hashing('CShakeParams'), 'KT128': hashing('KangarooTwelveParams'), 'KT256': hashing('KangarooTwelveParams'),
  'TurboSHAKE128': hashing('TurboShakeParams'), 'TurboSHAKE256': hashing('TurboShakeParams'),
  'ECDH': ec({ deriveBits: 'EcdhKeyDeriveParams' }), 'ECDSA': ec(signing('EcdsaParams')),
  'Ed25519': pair(signing(null)), 'Ed448': pair(signing('ContextParams')),
  'HKDF': kdf('HkdfParams'), 'HMAC': mac('Hmac', null), 'KMAC128': mac('Kmac', 'KmacParams'), 'KMAC256': mac('Kmac', 'KmacParams'),
  'ML-DSA-44': pair(signing('ContextParams')), 'ML-DSA-65': pair(signing('ContextParams')), 'ML-DSA-87': pair(signing('ContextParams')),
  'ML-KEM-512': kem(), 'ML-KEM-768': kem(), 'ML-KEM-1024': kem(), 'MLKEM768-P256': kem(), 'MLKEM768-X25519': kem(), 'MLKEM1024-P384': kem(),
  'PBKDF2': kdf('Pbkdf2Params'),
  'RSA-OAEP': rsa({ encrypt: 'RsaOaepParams', decrypt: 'RsaOaepParams' }), 'RSA-PSS': rsa(signing('RsaPssParams')), 'RSASSA-PKCS1-v1_5': rsa(signing(null)),
  'SHA-1': hashing(), 'SHA-256': hashing(), 'SHA-384': hashing(), 'SHA-512': hashing(), 'SHA3-256': hashing(), 'SHA3-384': hashing(), 'SHA3-512': hashing(),
  'X25519': pair({ deriveBits: 'EcdhKeyDeriveParams' }), 'X448': pair({ deriveBits: 'EcdhKeyDeriveParams' }),
};
const kExperimental = new Set(['AES-OCB', 'Argon2d', 'Argon2i', 'Argon2id', 'cSHAKE128', 'cSHAKE256', 'Ed448', 'KMAC128', 'KMAC256', 'ML-KEM-512', 'MLKEM768-P256', 'MLKEM1024-P384', 'SHA3-256', 'SHA3-384', 'SHA3-512',
  'TurboSHAKE128', 'TurboSHAKE256', 'KT128', 'KT256', 'X448']);
/** What has to be there for some of them. */
const kNeeds = { __proto__: null, 'MLKEM768-P256': 'ml-kem-768', 'MLKEM768-X25519': 'ml-kem-768', 'MLKEM1024-P384': 'ml-kem-1024' };
const kSupportedAlgorithms = { __proto__: null }, nameMap = { __proto__: null };
for (const name of Object.keys(kAlgorithms)) {
  if (name.startsWith('ML') && kRaw[kNeeds[name] ?? name.toLowerCase()] === undefined) continue;
  for (const op of Object.keys(kAlgorithms[name])) {
    const dict = kAlgorithms[name][op];
    kSupportedAlgorithms[op] ??= { __proto__: null };
    nameMap[op] ??= { __proto__: null };
    nameMap[op][name.toUpperCase()] = name;
    Object.defineProperty(kSupportedAlgorithms[op], name, kExperimental.has(name) ?
      { __proto__: null, enumerable: true, get() { emitExperimentalWarning(`The ${name} Web Crypto API algorithm`); return dict; } } :
      { __proto__: null, enumerable: true, configurable: true, writable: true, value: dict });
  }
}

const kNormalizeOptions = { __proto__: null, prefix: 'Failed to normalize algorithm', context: 'passed algorithm' };
const isAscii = (s) => { for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return false; return true; };
/** https://w3c.github.io/webcrypto/#algorithm-normalization-normalize-an-algorithm: a record of our own, with copies of all bytes. */
function normalizeAlgorithm(algorithm, op) {
  if (typeof algorithm === 'string') algorithm = { __proto__: null, name: algorithm };
  const { name: given } = converters.Algorithm(algorithm, kNormalizeOptions), name = nameMap[op]?.[given.toUpperCase()];
  // some letters outside ASCII have capitals inside it
  if (name === undefined || (given !== name && !isAscii(given))) throw fail('Unrecognized algorithm name', 'NotSupportedError');
  const wanted = kSupportedAlgorithms[op][name];
  if (wanted === null) return { name };
  const out = algorithmConverters[wanted](algorithm, kNormalizeOptions), list = members[wanted];
  out.name = name;
  for (let i = 0; i < list.length; i++) {
    const { key, converter } = list[i];
    if (converter === HashAlgorithmIdentifier) {
      const h = normalizeAlgorithm(out[key], 'digest');
      if (!h.name.startsWith('SHA')) throw fail(`Only SHA hashes are supported in ${wanted}`, 'NotSupportedError');
      out[key] = h;
    } else if (out[key] !== undefined && (converter === BufferSource || converter === converters.BigInteger)) out[key] = copyOf(out[key]);
  }
  return out;
}
/** Checks the values in a normalized algorithm. */
function validateAlgorithm(algorithm, op) {
  if (op === 'get key length' && algorithm.name === 'HMAC') return;
  const { name } = algorithm;
  validators[kSupportedAlgorithms[op]?.[name]]?.(algorithm);
}

module.exports = { converters, algorithmConverters, validators, requiredArguments, normalizeAlgorithm, validateAlgorithm, validateMaxBufferLength, validateKmacKeyLength, bigIntArrayToUnsignedInt, kSupportedAlgorithms, kNamedCurves, fail };
