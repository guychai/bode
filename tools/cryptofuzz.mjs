#!/usr/bin/env node
// Differential fuzzing of node:crypto and WebCrypto against Node: every algorithm with random input of all lengths around the edges, right and wrong keys, nonces, tags and
// signatures, points that are not on the curve, keys and certificates with damaged bytes.
//
//   node tools/cryptofuzz.mjs [--only TEXT] and the options of tools/fuzz_cases.mjs
//
// --only takes just the kinds of cases whose names contain the text (`node tools/cryptofuzz.mjs --kinds` lists them). All that is random comes from the seed, but for signatures
// and ciphertexts that have to be random: Node makes them, and they stand in the source of the case. After the cases, bode signs, encrypts and encapsulates, and Node has to understand that.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { Random, compare, option } from './fuzz_cases.mjs';

// (keys for these tests only)
const RSA = {
  r512: 'MIIBUwIBADANBgkqhkiG9w0BAQEFAASCAT0wggE5AgEAAkEAuNvGC9FpkpalFNJJGjv7fdzSJ647BLp0QxpOANy8kfV/GPSLlGeA9xctwvZgshXwHerU80+jyQinH8NsYq8rPQIDAQABAkBWMPq1de2wkJbmD2pQVhlbxQMjx0PzX3Bn/TLTihhOQQqWChSOKzuSD09SwXIG8FqBPubTM8JAUXH5nt5V3bPNAiEA6luPn8lSijv+TCBri4Z855xlZpXwJ9W62PyXs3cWabMCIQDJ7gFDJ53GdKH0nC1YyDehHnnCoKzbjHX1HmFIKni/TwIgTUIz/eQbntCaS7RgX9XNNXl8gC4rxqYR+9iBljtLGzsCIBeaz+D2x5XEWo5Kl25ycTZPZrJer/Y2NC/ELmEOPfE3AiBSNMZ3MYNYyEDnMh62tJsJE0y8BOZLv9uLg2Nyr+Ml2g==',
  r768: 'MIIB4wIBADANBgkqhkiG9w0BAQEFAASCAc0wggHJAgEAAmEAviIKyA5TfSerc8dXNDFXKRhx5Fdwj/sMeuiFKFXdTqBZSbivfAKMcJxzaXjz4THnpLTY24vpSu1RGCw+w31G2++bEt4WUubKxrm3XSVGVezcrs4zv5TpD7dtHTSMMUb1AgEDAmB+wVyFXuJTb8eihOTNdjobZaFC5PW1UghR8FjFjpOJwDuGex+oAbL1vaJGUKKWIUPxRv17l7LzD+jA/Kpg39wKZxYphXblRAgJthRYekXk8yOtub/M3xrumFdaC9fE0usCMQDv4iF1G5rGLFx6KLgwUwt+WkOJiAOYFhp2z1SiVvVpk+w+V9dbVrKNkCTKer0rkI0CMQDK6DstDMIYKRd8iIcB2nFN+rZLDeBi6qRBWUQ2FugU7Drr37yw744cQsVLqAteegkCMQCf7BZOEmcuyD2mxdAgN1z+5texBVe6uWb5343Bj05GYp1+5To85HcJCsMxpyjHtbMCMQCHRXzIsywQG2T9sFoBPEuJUc7cs+rsnG2A5i15ZJq4nXydP9Mgn7QS1y4ycAeUUVsCMBpshNrxWU+6lNZzY+YSz3a/F4mMVwl+M54ZZAW/+EUCXgaOBC9ebowaBNaAXbxb8A==',
  r1024: 'MIICdwIBADANBgkqhkiG9w0BAQEFAASCAmEwggJdAgEAAoGBALDLea+FmHzAZXw2amrgd6CMhznCHsauU+p3zCaUqezwD5MtfMddkR7hS/RhycISy8CpWTB2Po4gqiqrBWoYeAuWw3vuHSYIwRzAruNIlb2W2lHLOwLzHHLrLVZywOWdIaEcCv9AiF2IAEaep51keV1PdMI15TCN4izVSzjwtqOVAgMBAAECgYBUG1j2oa3bm4QsRY727Xa70F78oVcW2hRd9UQQDqWQbNxb/kXgaqkBcdk6l9LuGxcHvwkJPxefcfbCeb4HrUBeJ9CiyTATeWdmQVyy5dLWfFLky4MH0o4cOKdUj/nveQBML/UPnEppetI1qh/4xu6nog9vlfCNxV13lFD2k6W8QQJBAOiH7cBZ0dWnwXMPOuZTSXT7t2HlS7fElJi9SIw5xPQ4eEbjmuLAIR2/F1DFFmRuMgPG7NKI4vgj2H8qCIuj6dkCQQDCo3OPd0HtJroRP8jxrHQ82xAzs9nm1kcBRKybWDcExsMt64m7OORE2SYBuS+pUxeVY0w4vqfjp6jYUUgBIJYdAkEApOBE1z+YxnrVcwUYiVoC2tzkkZhpENtlVcvY1fzcRyKHPhSCrUb39ESbfpzQnNN5yS3SnBGNhc684qXmO0U1OQJBAJjFkr7Y7HYoH4PKfP60Tcg2adErKa12IuVr8c88vnKRUEGKzuCVFxazGpHfuPk+rxQijIE9pKmbv3uK0OmRmkECQHLg58bz5wYtOaEcJ7+HAT+FjuAnZXeFFU++pcuXYzFnCKHChOq78cGVvz7P/7on0SXfSYwc4qJziX9Akan7ZKU=',
  r1031: 'MIICeAIBADANBgkqhkiG9w0BAQEFAASCAmIwggJeAgEAAoGBX3cqP1LtSimJWoVA6aI5CwbyQn1EaRmc3iNOogkMfWF0+e0BNWSabfwIRhxNuN2kyWDbowdorGHi9PQIiR5iag/K4GdOSCCtMCxt09J+ypkR+1hFCSAx7AL5g+fhtBFiZqJU4nuAl0P3s4F59R5hwnyjJ98TR5QZRYksfRzwoK41AgMBAAECgYEGvi8AvAXAqEBoYWMdXXTz/3CbG6f6WHHJCuth7IuyS3Dsuj3MnKd/vz6CXTtsJFOgWbQJxtsw2dUjAh2cOcYvwCMDVcvxtVXQ373iHaBJrJHMC5qjCO8NqwFKoF/mH1Ut+oJv1C8UMk/QIRhG7LNI4TxNpXIwv9JlhJ2xBmYTJoECQQ50g9AxG5RyuaUY0EPg1oPwWLjvB7GK0oKaWiHKQ8ZCcW9yqY0VNgvVy8zhsq7BWaA0xjKQLY4uiQ/DJOoQaUChAkEGmrDT/NlM7qFbp93P2lQKw3mCfC9bn5mxGKvr495Hg25/H8/R/6ChfDD82p9nCwCyHSWu9Fo61ZdrkvPfhyXBFQJBBx7JlxG5fiQM4hAY9naX9CG98kp7xa6WBxM09pQFUnGEItuePQqHtsi3PNKoC4DePxX/0wRGDFVL2mHLmyg+UEECQQYKtwL5KwNKvKvRYweowYInWp6ZZen4lO6Dl6TyjoP2Jbx/Ke0AY7/YkiiBCZuHYVeReswYGAQDK8fqZNl2FoARAkASBQlUrF1Sm4qz/PoMw4EWHxlSDxSPzfwX8g/DfW8hkp/8Beu4HxYkn7PzvrTHm1qEJXOfvVhf3nxPM/zYEFFx',
  r2048: 'MIIEvwIBADANBgkqhkiG9w0BAQEFAASCBKkwggSlAgEAAoIBAQC3DlZvVegtCo0ECy/uC1L34VnTI7ykDPNmllsX+Z8H0qtlp1XH7+gN+G1ymyExjPdKd0FT9JIfS6oyg/0MHnOYr9Xc2Wk53ax/nt943AZRtBsHR73vTJKj47/s3yceOcsCgWDtQyql4/aJAZRK8O2TbhVhdzRnQaoba6LRUZbMiZ2HSJB6Hy2jSLwCwQboTnbRxMiX5r/0GoTbkNrpcJEzH7x8k5f6Lre6+QH12RP9z2jWOGlBPECAEDQ3H9OvAKbaj+pUtWkaggN/3P2V/AxYeVJUtfGXbzeyHf98BhoMm/jsNcuAseCJWXC777affTQ6LES+pBs8SsJSIKXtByHTAgMBAAECggEABifCXbCiHUjPPUh4OAU23BfxrC+PWDLWFZtO4wtlPt8yHTmkIRRFLzPgNkWjtzKGxDQmkbSitZ1KBhqf4SiK+Yjiff0fh5V97ekOAAnh+oOKxYYyvrLj9J49Zcq98+TvzLZ3msxl4p/vBv2/50jOErJVn+pHhetUbxY090KxLLdE5+fFMVA6GbBR1Ot1WQEMaekbLOsJFhsfOWITpyCXl6Rt8L0OzI9I8piCGZU4RxH+1qAfGy8WnhMbekAg6cMsOFPvjBS6Qks/fAvXznQREBm2nRN9CdVEzg77LpsHSgmohFwZ6Qi0BmKTDPghLjaf8Xk4Ojgh1Hi1gWp9eckktQKBgQDpRLVUVjV0hjBPOheLLTrPATH8MBKf7txlz43iwheH0sRTKjVOnB54GlTyTwC6rSYS5w9L+e9Bsv863+cUBmjwcWTSrm85gjaAoWiKKnIL3hQg8VVQUl4N8oVKi7HNfPQgGvG4p955lTHoxtf36vfMEhuAyMYSWV8txgPDUBANnwKBgQDI5P4lEjfhJ7AIpGg2UB8AyvLWHUs1afKtmK3883NA5pw2SvIDbp6KzV7rFT/HMCwd7VRuCb5r/ex9uCbZ8tBtjM1h4QvvPDUjwz69ek6jU5wF0JBTs6WTQsl1ONcd44AZc40E5xb1cnPfalf67vQBC7aPinCKWAlbWtK5by5XTQKBgQC9q4hlUtOUM6gEQ4/xMo2m06n5DH2YXXgHsIQF5RuM7OuFU8SUboy3y3FWtLY7E57pr8bYWBkaqpitHnGd7rhVCV6ZkAwQDriSTqvZ7DlfPOvQ/WoJLXAclx2aR4wDMZ6unDn/kz9qTM2QIF5qzzs9S1vhk166fMDPTzqwDOGAsQKBgQCVVDphvgARelnMosDgFoBlK3aEl/POuXltdr9l9mTmikT1ypHI4VIyJOR4ZCwrWPCCMmb/AHkudupyrQ8cFPS/adlE927SnvN1KO2bFK4dk8m3PMf7n97k7tEnNGAa1H/k61KYoVocir39BWRun2561IUYf7SV8UjLQmC+/Bj7RQKBgQCSzS06Uotf8XskWbzIKHaTgMHCEYIyvYqIEHFylc0lyFcoTJjITeOLpDWZ+rbF7zzuq/QQHlCfeTW3H3Q1tSCvGPKSv1alBv2HC4c3gxsOnbF2VkdqAg9qmmsjo8lISVs08bpFQLIyppcFITYlblv09F0pljzMQ/3yccX0dsN18w==',
};
const CERTIFICATE = 'MIICkjCCAjegAwIBAgIUKZ59fW1U/34HPT8wslutHfnAfkswCgYIKoZIzj0EAwIwOzELMAkGA1UEBhMCWFgxFTATBgNVBAoMDEV4YW1wbGUsIEluYzEVMBMGA1UEAwwMdGVzdC5leGFtcGxlMCAXDTI2MTIzMDE0MzkzMloYDzIxMjYxMjA2MTQzOTMyWjA7MQswCQYDVQQGEwJYWDEVMBMGA1UECgwMRXhhbXBsZSwgSW5jMRUwEwYDVQQDDAx0ZXN0LmV4YW1wbGUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR+JeVFzisvxP75nNJahyz/R7UeXxtI+uv6QPS1k1jDKDlfsNwcZRrq09n28zCKXcTlvs0UaXHyssTwLAA9RrEBo4IBFTCCAREwHQYDVR0OBBYEFJJ3ZR/W4DXSHVQtHHQFSqxkJL6vMB8GA1UdIwQYMBaAFJJ3ZR/W4DXSHVQtHHQFSqxkJL6vMA8GA1UdEwEB/wQFMAMBAf8wYwYDVR0RBFwwWoIMdGVzdC5leGFtcGxlggsqLncuZXhhbXBsZYcEfwAAAYcQAAAAAAAAAAAAAAAAAAAAAYEOYUB0ZXN0LmV4YW1wbGWGFWh0dHA6Ly90ZXN0LmV4YW1wbGUvYTALBgNVHQ8EBAMCAoQwHQYDVR0lBBYwFAYIKwYBBQUHAwEGCCsGAQUFBwMCMC0GCCsGAQUFBwEBBCEwHzAdBggrBgEFBQcwAYYRaHR0cDovL28uZXhhbXBsZS8wCgYIKoZIzj0EAwIDSQAwRgIhAPwfUfresPXlJTIKHsJC9UCkKhfKc7JKv1+xyi75N/AYAiEA2sUAXB4MziZsVi9COWwyuhNMh+Nt3GGj06M7UT6a6HM=';
const HEAD = `
const crypto = require('node:crypto'), { subtle } = crypto;
const RSA = ${JSON.stringify(RSA)}, CERTIFICATE = '${CERTIFICATE}';
/** n bytes that look random, for a seed. */
const b = (n, seed) => { const out = Buffer.alloc(n); let s = seed >>> 0; for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; out[i] = s >>> 24; } return out; };
/** The same bytes in something else: a view that looks behind the end of its buffer since that shrank, one that follows the length of a buffer, one of shared memory, others. */
const odd = (n, seed, how) => {
  const from = b(n, seed), ab = how === 2 ? new SharedArrayBuffer(n + 8) : new ArrayBuffer(n + 8, { maxByteLength: n + 64 }), all = new Uint8Array(ab, 8);
  all.set(from);
  if (how === 0) { const v = new Uint8Array(ab, 8, n); ab.resize(4); return v; }
  return how === 1 || how === 2 ? all : how === 3 ? new DataView(ab, 8) : how === 4 ? new Uint16Array(ab, 8, n >> 1) : ab;
};
const hex = (x) => Buffer.from(x).toString('hex'), un = (t) => Buffer.from(t, 'hex');
/** The same bytes with some of them changed. */
const hurt = (x, ...at) => { const out = Buffer.from(x); for (const [i, v] of at) out[i % out.length] ^= v; return out; };
const cut = (x, from, n, more = '') => Buffer.concat([x.subarray(0, from), un(more), x.subarray(from + n)]);
const out = (v) => { const t = v === undefined || v === null ? String(v) : Buffer.isBuffer(v) || ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? (v.byteLength > 200 ? 'h' + v.byteLength + ':' + crypto.createHash('sha256').update(new Uint8Array(v.buffer ?? v, v.byteOffset ?? 0, v.byteLength)).digest('hex').slice(0, 32) : hex(new Uint8Array(v.buffer ?? v, v.byteOffset ?? 0, v.byteLength))) : typeof v === 'object' ? JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x + 'n' : x)) : String(v); log.push(t.length > 900 ? t.slice(0, 300) + '#' + crypto.hash('md5', t) : t); return v; };
const failed = (e) => { log.push('! ' + e?.name + ' ' + e?.code + ' <' + e?.message + '>'); };
/** Runs f and notes what it gives, or the error. */
const t = (f) => { try { return out(f()); } catch (e) { failed(e); } };
const ta = async (f) => { try { return out(await f()); } catch (e) { failed(e); } };
const quiet = (f) => { try { return f(); } catch (e) { failed(e); } };
/** Gives data to something in pieces of these lengths. */
const pieces = (data, lengths, f) => { let at = 0; for (const n of lengths) { if (at >= data.length) break; f(data.subarray(at, at + n)); at += n; } if (at < data.length) f(data.subarray(at)); };
const about = (k) => { out({ type: k.type, kind: k.asymmetricKeyType, details: k.asymmetricKeyDetails, size: k.symmetricKeySize }); };
const raw = (type, format, key, more) => crypto.createPrivateKey({ key, format, asymmetricKeyType: type, ...more });
`;

const only = option('--only', '');
const EDGES = [0, 1, 7, 8, 9, 15, 16, 17, 31, 32, 33, 47, 48, 55, 56, 57, 63, 64, 65, 71, 72, 73, 79, 80, 81, 95, 96, 103, 104, 105, 111, 112, 113, 119, 120, 127, 128, 129, 135, 136, 137, 143, 144, 145, 167, 168, 169, 199, 200, 201, 255, 256, 257, 511, 512, 513, 1023, 1024, 1025, 4095, 4096, 4097, 8191, 8192, 8193];
const hashes = crypto.getHashes(), ciphers = crypto.getCiphers().filter((name) => !/des.*wrap/i.test(name)) /* (that begins with random bytes) */, curves = crypto.getCurves(), HASH = ['sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha512-256', 'sha3-256', 'sha3-512', 'md5', 'ripemd160', 'sm3', 'blake2b512', 'shake128'];
const RAW = [['ed25519', 'raw-private', 32], ['ed448', 'raw-private', 57], ['x25519', 'raw-private', 32], ['x448', 'raw-private', 56]], PQ_SIGN = ['ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87'], KEMS = [['ml-kem-512', 768, 800], ['ml-kem-768', 1088, 1184], ['ml-kem-1024', 1568, 1568]];
const own = (n, seed) => { const o = Buffer.alloc(n); let s = seed >>> 0; for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; o[i] = s >>> 24; } return o; };

class Case {
  constructor(r) { this.r = r; }
  n() { const r = this.r; return r.chance(0.7) ? r.of(EDGES) : r.int(700); }
  short() { const r = this.r; return r.chance(0.6) ? r.of(EDGES.slice(0, 40)) : r.int(130); }
  seed() { return this.r.int(1e9); }
  b(n = this.n()) { return this.r.chance(0.04) ? `odd(${n}, ${this.seed()}, ${this.r.int(6)})` : `b(${n}, ${this.seed()})`; }
  cuts() { const r = this.r; return JSON.stringify(Array.from({ length: r.int(6) }, () => r.of([0, 1, 3, 8, 15, 16, 17, 32, 64, 65, 100, 128, 136, 200, 1000]))); }
  damage() { const r = this.r; return Array.from({ length: 1 + r.int(2) }, () => `[${r.int(5000)}, ${r.of([1, 2, 4, 8, 16, 32, 64, 128, 255])}]`).join(', '); }
  /** Bytes that are damaged somehow, most of them near the start, where the structure is. */
  ruin(x, length) { const r = this.r, at = () => (r.chance(0.6) ? r.int(Math.min(60, length)) : r.int(length)); return r.of([() => `hurt(${x}, [${at()}, ${r.of([1, 2, 4, 8, 16, 32, 64, 128, 255])}])`, () => `cut(${x}, ${at()}, ${r.int(4)}, '${r.of(['', '00', 'ff', '80', '30', '0500', '308000', '02847fffffff'])}')`, () => `${x}.subarray(0, ${at()})`, () => `Buffer.concat([${x}, un('00')])`, () => `hurt(${x}, [${at()}, 1], [${at()}, 128])`])(); }

  hash() {
    const r = this.r, h = r.of(hashes), length = r.chance(0.3) ? `, { outputLength: ${r.of([0, 1, 16, 20, 32, 64, 200, 1000, -1, 1.5, "'x'"])} }` : '';
    return `const d = ${this.b()}; t(() => { const h = crypto.createHash('${h}'${length}); pieces(d, ${this.cuts()}, (x) => h.update(x)); const c = h.copy(${r.chance(0.2) ? '{ outputLength: 9 }' : ''}); t(() => c.digest()); c.update; return h.digest(); });\nt(() => crypto.hash('${h}', d, { outputEncoding: 'hex'${length ? `, outputLength: ${r.of([0, 5, 64, 300])}` : ''} }));`;
  }
  hmac() { const r = this.r; return `t(() => { const h = crypto.createHmac('${r.of(hashes)}', ${this.b(this.short())}); pieces(${this.b()}, ${this.cuts()}, (x) => h.update(x)); return h.digest('${r.of(['hex', 'base64', 'base64url', 'latin1'])}'); });`; }
  mac() {
    const r = this.r, name = r.of(crypto.getMacs?.() ?? ['cmac']);
    return `t(() => { const m = crypto.createMac('${name}', ${this.b(r.chance(0.7) ? r.of([16, 24, 32]) : this.short())}, { ${r.of(['', '', "cipher: 'aes-128-cbc'", "cipher: 'aes-256-cbc'", "cipher: 'aes-128-gcm'", "digest: 'sha256'"])} ${r.chance(0.4) ? `, iv: ${this.b(r.of([12, 16, 0, 1]))}` : ''} ${r.chance(0.3) ? `, outputLength: ${r.of([4, 8, 16, 32, 64, 0])}` : ''} }); pieces(${this.b()}, ${this.cuts()}, (x) => m.update(x)); return m.digest('hex'); });`.replace('{  ,', '{').replace('{ ,', '{');
  }
  hkdf() { const r = this.r; return `t(() => crypto.hkdfSync('${r.of(HASH)}', ${this.b(this.short())}, ${this.b(this.short())}, ${this.b(r.of([0, 1, 10, 200, 1024, 1025]))}, ${r.of([0, 1, 20, 32, 64, 255, 1000, 5100, 8160, 8161, 16320, 16321, -1, 1.5])}));`; }
  pbkdf2() { const r = this.r; return `t(() => crypto.pbkdf2Sync(${this.b(this.short())}, ${this.b(this.short())}, ${r.of([1, 2, 3, 10, 100, 0, -1, 1.5])}, ${r.of([0, 1, 16, 20, 21, 32, 64, 65, 200, -1])}, '${r.of([...HASH, 'nope'])}'));`; }
  scrypt() { const r = this.r; return `t(() => crypto.scryptSync(${this.b(this.short())}, ${this.b(this.short())}, ${r.of([0, 1, 32, 64, 100, 300])}, { N: ${r.of([2, 4, 16, 1024, 1, 0, 3, 17, 16384])}, r: ${r.of([1, 2, 8, 0, 3])}, p: ${r.of([1, 2, 0, 5])}${r.chance(0.3) ? `, maxmem: ${r.of([0, 1, 1000, 1e6, 2 ** 25, 2 ** 26])}` : ''} }));`; }
  argon2() {
    const r = this.r;
    return `t(() => crypto.argon2Sync('${r.of(['argon2i', 'argon2d', 'argon2id', 'argon2x'])}', { message: ${this.b(this.short())}, nonce: ${this.b(r.of([8, 16, 7, 0, 40]))}, parallelism: ${r.of([1, 2, 3, 4, 0])}, tagLength: ${r.of([4, 16, 32, 64, 65, 128, 3, 0, 200])}, memory: ${r.of([8, 16, 32, 33, 64, 100, 7, 0])}, passes: ${r.of([1, 2, 3, 0])}${r.chance(0.4) ? `, secret: ${this.b(r.int(40))}` : ''}${r.chance(0.4) ? `, associatedData: ${this.b(r.int(40))}` : ''} }));`;
  }
  cipher() {
    const r = this.r, name = r.of(ciphers), info = crypto.getCipherInfo(name), siv = name.includes('siv'), aead = /gcm|ccm|ocb|poly1305|siv/.test(name), long = this.n();
    const keyLength = r.chance(0.9) ? info.keyLength : r.of([0, 8, 16, 24, 32, 64]), ivLength = r.chance(0.8) ? (/ocb|gcm|ccm/.test(name) && r.chance(0.4) ? r.of([7, 8, 11, 12, 13, 15]) : info.ivLength ?? 0) : r.of([0, 1, 8, 12, 13, 16, 17, 64, 200]);
    const block = info.blockSize ?? 1, n = /ecb|cbc|wrap/.test(name) && r.chance(0.6) ? Math.ceil(long / block) * block : long;
    const tag = aead ? r.of(['16', '16', '16', '12', '4', '8', '15', '1', '0', '17', 'undefined']) : 'undefined', plain = /ccm/.test(name) && r.chance(0.9) ? n : 'undefined', opts = aead || r.chance(0.1) ? `, { authTagLength: ${tag} }` : '', pad = r.chance(0.3), aad = aead && r.chance(0.6) ? r.of([0, 1, 13, 16, 17, 32, 300]) : -1, cuts = /ccm|wrap|siv/.test(name) && r.chance(0.9) ? '[]' : this.cuts();
    return `const k = ${this.b(keyLength)}, iv = ${ivLength === 0 && r.chance(0.8) ? 'null' : this.b(ivLength)}, d = ${this.b(n)}, a = ${this.b(Math.max(aad, 0))}; let tag, text;
t(() => { const c = crypto.createCipheriv('${name}', k, iv${opts}); ${pad ? 'c.setAutoPadding(false);' : ''} ${aad >= 0 ? `c.setAAD(a${plain === 'undefined' ? '' : `, { plaintextLength: ${n} }`});` : ''} const all = []; pieces(d, ${cuts}, (x) => all.push(c.update(x))); all.push(c.final()); text = Buffer.concat(all); ${aead ? 'tag = quiet(() => c.getAuthTag()); if (tag) out(tag);' : ''} return text; });
if (!text) { text = ${this.b(n)}; tag = ${this.b(16)}; }
${r.chance(0.35) ? `text = ${this.ruin('text', Math.max(n, 1))};` : ''} ${r.chance(0.2) ? `if (tag) tag = ${r.of([`hurt(tag, [${r.int(16)}, ${1 << r.int(8)}])`, 'tag.subarray(0, 4)', 'tag.subarray(0, 12)', 'Buffer.alloc(0)', 'Buffer.concat([tag, tag])'])};` : ''}
t(() => { const c = crypto.createDecipheriv('${name}', k, iv${opts}); ${pad ? 'c.setAutoPadding(false);' : ''} ${aead && r.chance(0.95) ? 'c.setAuthTag(tag);' : ''} ${aad >= 0 ? `c.setAAD(${r.chance(0.9) ? 'a' : "un('00')"}${plain === 'undefined' ? '' : ', { plaintextLength: text.length }'});` : ''} const all = []; pieces(text, ${cuts}, (x) => all.push(c.update(x))); all.push(c.final()); return Buffer.concat(all); });`;
  }
  order(name) { for (let n = 10; n < 80; n++) { try { crypto.createPrivateKey({ key: Buffer.alloc(n, 1).fill(0, 0, 1), format: 'raw-private', asymmetricKeyType: 'ec', namedCurve: name }); return n; } catch {} } return 20; }
  ecdh() {
    const r = this.r, c = r.of(curves), n = this.order(c), key = () => r.of([() => this.b(n), () => this.b(n), () => this.b(n), () => `b(${n}, ${this.seed()}).fill(0, 0, ${Math.max(1, n - 1)})`, () => 'un("01")', () => 'un("00")', () => `Buffer.alloc(${n}, 255)`, () => this.b(n + 1)])();
    return `const e = crypto.createECDH('${c}'), f = crypto.createECDH('${c}'); quiet(() => { e.setPrivateKey(${key()}); f.setPrivateKey(${key()}); });
t(() => e.getPrivateKey()); t(() => e.getPublicKey(null, 'uncompressed')); t(() => f.getPublicKey(null, '${r.of(['compressed', 'hybrid', 'uncompressed', 'other'])}')); let p = quiet(() => f.getPublicKey(null, '${r.of(['compressed', 'hybrid', 'uncompressed'])}'));
${r.chance(0.4) ? `if (p) p = ${this.ruin('p', n)};` : ''} t(() => e.computeSecret(p)); t(() => crypto.ECDH.convertKey(p, '${c}', undefined, undefined, '${r.of(['compressed', 'hybrid', 'uncompressed'])}'));`;
  }
  ecKey(c, seed) { return `(() => { const e = crypto.createECDH('${c}'); e.setPrivateKey(${seed}); return e; })()`; }
  ecdsa() {
    const r = this.r, c = r.of(['prime256v1', 'secp256k1', 'secp384r1', 'secp521r1', 'secp224r1', 'brainpoolP256r1', 'sect283k1', 'sect163r2', 'secp192k1', 'wap-wsg-idm-ecid-wtls7', 'secp112r2', 'brainpoolP512t1']), n = this.order(c), h = r.of(HASH), s = this.seed(), form = r.of(['der', 'ieee-p1363']);
    const key = crypto.createPrivateKey({ key: own(n, s).fill(0, 0, 1), format: 'raw-private', asymmetricKeyType: 'ec', namedCurve: c }), data = own(20, s), sig = (() => { try { return crypto.sign(h, data, { key, dsaEncoding: form }); } catch { return own(2 * n, s); } })();
    const m = r.of([() => 'g', () => this.ruin('g', sig.length), () => `Buffer.alloc(${sig.length})`, () => `cut(g, ${sig.length >> 1}, 0, '00')`, () => "un('3006020100020100')", () => "un('3006020101020101')"])();
    return `const k = raw('ec', 'raw-private', b(${n}, ${s}).fill(0, 0, 1), { namedCurve: '${c}' }), pub = crypto.createPublicKey(k), d = b(20, ${s}), g = un('${sig.toString('hex')}'); about(pub);
t(() => crypto.verify('${h}', d, { key: pub, dsaEncoding: '${form}' }, g)); t(() => crypto.verify('${h}', d, { key: pub, dsaEncoding: '${form}' }, ${m})); t(() => crypto.verify('${h}', d, { key: pub, dsaEncoding: '${form === 'der' ? 'ieee-p1363' : 'der'}' }, g));
t(() => crypto.verify('${h}', d, pub, crypto.sign('${h}', d, k))); t(() => pub.export({ format: '${r.of(['jwk', 'pem', 'der'])}', type: 'spki' })); t(() => k.export({ format: '${r.of(['jwk', 'pem', 'der'])}', type: '${r.of(['sec1', 'pkcs8'])}' }));`;
  }
  eddsa() {
    const r = this.r, [type, format, n] = r.of(RAW.slice(0, 2)), s = this.seed();
    return `const k = raw('${type}', '${format}', b(${n}, ${s})), pub = crypto.createPublicKey(k), d = ${this.b()}; about(k); const g = t(() => crypto.sign(${r.of(['null', 'undefined', "'sha256'"])}, d, k${''})); t(() => pub.export({ format: 'raw-public' }));
if (g) { t(() => crypto.verify(null, d, pub, g)); t(() => crypto.verify(null, d, pub, ${this.ruin('g', n * 2)})); t(() => crypto.verify(null, hurt(Buffer.concat([d, un('00')]), [${r.int(99)}, 1]), pub, g)); }
${r.chance(0.4) ? `t(() => crypto.sign(null, d, { key: k, context: ${this.b(r.of([0, 1, 255, 256]))} }));` : ''} ${r.chance(0.3) ? `t(() => crypto.verify(null, d, crypto.createPublicKey({ key: ${r.of([`Buffer.alloc(${n})`, `Buffer.alloc(${n}, 255)`, this.b(n), `cut(Buffer.alloc(${n}), 0, 1, '01')`])}, format: 'raw-public', asymmetricKeyType: '${type}' }), ${r.of([`Buffer.alloc(${n * 2})`, 'g', this.b(n * 2)])}));` : ''}`;
  }
  xdh() {
    const r = this.r, [type, format, n] = r.of(RAW.slice(2)), special = ['0'.repeat(n * 2), `01${'0'.repeat(n * 2 - 2)}`, 'f'.repeat(n * 2), `09${'0'.repeat(n * 2 - 2)}`, 'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800', '5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'].filter((x) => x.length === n * 2);
    return `const k = raw('${type}', '${format}', ${this.b(n)}); about(k); t(() => crypto.createPublicKey(k).export({ format: 'raw-public' })); t(() => crypto.diffieHellman({ privateKey: k, publicKey: crypto.createPublicKey({ key: ${r.chance(0.5) ? `un('${r.of(special)}')` : this.b(n)}, format: 'raw-public', asymmetricKeyType: '${type}' }) }));`;
  }
  rsa() {
    const r = this.r, name = r.of(Object.keys(RSA)), h = r.of([...HASH, 'RSA-SHA256', 'md5-sha1']), pss = r.chance(0.5), salt = r.of(['undefined', 0, 1, 20, 32, 'crypto.constants.RSA_PSS_SALTLEN_DIGEST', 'crypto.constants.RSA_PSS_SALTLEN_MAX_SIGN', 'crypto.constants.RSA_PSS_SALTLEN_AUTO', 1000]), size = Number(name.slice(1)) + 7 >> 3;
    let given = '';
    try { given = crypto.sign(h, Buffer.from('data'), { key: crypto.createPrivateKey({ key: Buffer.from(RSA[name], 'base64'), format: 'der', type: 'pkcs8' }), padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 20 }).toString('hex'); } catch {}
    return `const k = crypto.createPrivateKey({ key: Buffer.from(RSA.${name}, 'base64'), format: 'der', type: 'pkcs8' }), pub = crypto.createPublicKey(k), d = Buffer.from('data');
const g = t(() => crypto.sign('${h}', d, k)); if (g) { t(() => crypto.verify('${h}', d, pub, g)); t(() => crypto.verify('${h}', d, pub, ${this.ruin('g', size)})); t(() => crypto.publicDecrypt(pub, g)); t(() => crypto.publicDecrypt({ key: pub, padding: crypto.constants.RSA_NO_PADDING }, g)); }
${pss ? `t(() => crypto.verify('${h}', d, { key: pub, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: ${salt} }, un('${given}'))); t(() => crypto.verify('${h}', d, { key: pub, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: ${salt} }, crypto.sign('${h}', d, { key: k, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: ${salt} })));` : ''}`;
  }
  rsaCrypt() {
    const r = this.r, name = r.of(Object.keys(RSA)), size = Number(name.slice(1)) + 7 >> 3, n = r.of([0, 1, 10, size - 42, size - 11, size - 10, size - 1, size, size + 1, 66]), pad = r.of(['RSA_PKCS1_PADDING', 'RSA_NO_PADDING', 'RSA_PKCS1_OAEP_PADDING']), m = own(Math.max(n, 0), 5), h = r.of(['sha1', 'sha256', 'sha512', 'nope']);
    let given = '';
    try { given = crypto.publicEncrypt({ key: crypto.createPublicKey(crypto.createPrivateKey({ key: Buffer.from(RSA[name], 'base64'), format: 'der', type: 'pkcs8' })), padding: crypto.constants[pad], ...(pad.includes('OAEP') && { oaepHash: h, oaepLabel: Buffer.from('l') }) }, m).toString('hex'); } catch { given = own(size, 9).toString('hex'); }
    const more = pad.includes('OAEP') ? `, oaepHash: '${h}', oaepLabel: Buffer.from('${r.chance(0.9) ? 'l' : 'm'}')` : '';
    return `const k = crypto.createPrivateKey({ key: Buffer.from(RSA.${name}, 'base64'), format: 'der', type: 'pkcs8' }), pub = crypto.createPublicKey(k), padding = crypto.constants.${pad}, g = un('${given}'), m = b(${Math.max(n, 0)}, 5);
t(() => crypto.privateEncrypt({ key: k, padding }, m)); ${pad === 'RSA_NO_PADDING' ? 't(() => crypto.publicEncrypt({ key: pub, padding }, m));' : `quiet(() => { out(crypto.privateDecrypt({ key: k, padding${more} }, crypto.publicEncrypt({ key: pub, padding${more} }, m))); });`}
t(() => crypto.privateDecrypt({ key: k, padding${more} }, g)); t(() => crypto.privateDecrypt({ key: k, padding${more} }, ${this.ruin('g', size)}));`;
  }
  pq() {
    const r = this.r;
    if (r.chance(0.5)) {
      const [type, , size] = r.of(KEMS), s = this.seed(), pub = crypto.createPublicKey(crypto.createPrivateKey({ key: own(64, s), format: 'raw-seed', asymmetricKeyType: type })), { ciphertext } = crypto.encapsulate(pub);
      return `const k = raw('${type}', 'raw-seed', b(64, ${s})), c = un('${ciphertext.toString('hex')}'); about(k); t(() => crypto.createPublicKey(k).export({ format: 'raw-public' })); t(() => k.export({ format: '${r.of(['jwk', 'pem', 'raw-seed'])}', type: 'pkcs8' })); t(() => crypto.decapsulate(k, c)); t(() => crypto.decapsulate(k, ${this.ruin('c', ciphertext.length)}));
t(() => { const { ciphertext, sharedKey } = crypto.encapsulate(crypto.createPublicKey(k)); return sharedKey.equals(crypto.decapsulate(k, ciphertext)) + ' ' + ciphertext.length; }); t(() => crypto.createPublicKey({ key: ${r.of([this.b(size), `Buffer.alloc(${size}, 255)`, this.b(size - 1)])}, format: 'raw-public', asymmetricKeyType: '${type}' }).asymmetricKeyType);`;
    }
    const type = r.chance(0.8) ? r.of(PQ_SIGN) : r.of(['slh-dsa-sha2-128f', 'slh-dsa-shake-128f']), slh = type.startsWith('slh'), s = this.seed(), key = crypto.createPrivateKey({ key: own(slh ? 64 : 32, s), format: slh ? 'raw-private' : 'raw-seed', asymmetricKeyType: type }), context = r.chance(0.5) ? own(r.of([0, 1, 255]), 3) : undefined, g = crypto.sign(null, Buffer.from('m'), { key, context });
    return `const k = raw('${type}', '${slh ? 'raw-private' : 'raw-seed'}', b(${slh ? 64 : 32}, ${s})), pub = crypto.createPublicKey(k), g = Buffer.from('${g.toString('base64')}', 'base64'), context = ${context ? `un('${context.toString('hex')}')` : 'undefined'}; about(k); t(() => pub.export({ format: 'raw-public' })); t(() => pub.export({ format: 'jwk' }));
t(() => crypto.verify(null, Buffer.from('m'), { key: pub, context }, g)); t(() => crypto.verify(null, Buffer.from('m'), { key: pub, context }, ${this.ruin('g', g.length)})); t(() => crypto.verify(null, Buffer.from('n'), pub, g)); t(() => crypto.verify(null, Buffer.from('m'), pub, crypto.sign(null, Buffer.from('m'), k)));`;
  }
  dh() {
    const r = this.r, g = r.of(['modp1', 'modp2', 'modp5', 'modp14']);
    if (r.chance(0.5)) return `const p = crypto.getDiffieHellman('${g}').getPrime(), d = crypto.createDiffieHellman(p, ${r.of([2, 5, 1, 0, 3, "'02'"])}); t(() => d.verifyError); d.setPrivateKey(${this.b(r.of([1, 20, 32]))}); t(() => d.generateKeys()); t(() => d.computeSecret(${r.of([this.b(96), "un('00')", "un('01')", "un('02')", 'p', 'hurt(p, [p.length - 1, 1])', 'Buffer.alloc(p.length, 255)'])})); t(() => d.getGenerator());`;
    return `t(() => { const d = crypto.createDiffieHellman(${r.of([this.b(r.of([1, 8, 64, 65])), "un('17')", "un('0b')", "un('04')", "un('00')", 'Buffer.alloc(0)', '1', '0'])}, ${r.of([2, 5, 0, 1, "un('05')", "un('00')", 'undefined'])}); out(d.verifyError); d.setPrivateKey(${this.b(4)}); out(d.generateKeys()); return d.computeSecret(${this.b(r.of([1, 8, 64]))}); });`;
  }
  keyText() {
    const r = this.r, kind = r.of(['rsa', 'ec', 'ed25519', 'x448', 'ml-dsa-44', 'ml-kem-512']), s = this.seed();
    const k = kind === 'rsa' ? crypto.createPrivateKey({ key: Buffer.from(RSA.r768, 'base64'), format: 'der', type: 'pkcs8' }) : kind === 'ec' ? crypto.createPrivateKey({ key: own(32, s).fill(0, 0, 1), format: 'raw-private', asymmetricKeyType: 'ec', namedCurve: r.of(['prime256v1', 'secp256k1']) })
      : crypto.createPrivateKey({ key: own({ ed25519: 32, x448: 56, 'ml-dsa-44': 32, 'ml-kem-512': 64 }[kind], s), format: /^ml/.test(kind) ? 'raw-seed' : 'raw-private', asymmetricKeyType: kind });
    const isPublic = r.chance(0.5), type = isPublic ? (kind === 'rsa' && r.chance(0.5) ? 'pkcs1' : 'spki') : kind === 'rsa' && r.chance(0.5) ? 'pkcs1' : kind === 'ec' && r.chance(0.5) ? 'sec1' : 'pkcs8', der = (isPublic ? crypto.createPublicKey(k) : k).export({ format: 'der', type }), f = isPublic ? 'createPublicKey' : 'createPrivateKey';
    if (r.chance(0.25)) {
      const jwk = (isPublic ? crypto.createPublicKey(k) : k).export({ format: 'jwk' }), at = r.of(Object.keys(jwk)), v = jwk[at];
      jwk[at] = r.of([undefined, '', 'AA', v.slice(0, -2), `${v}A`, `${v.slice(0, 5)}*${v.slice(5)}`, `A${v.slice(1)}`, 5, `${v}==`, `AAAA${v}`]);
      return `t(() => { const k = crypto.${f}({ key: ${JSON.stringify(jwk)}, format: 'jwk' }); about(k); return k.export({ format: 'jwk' }); });`;
    }
    const pem = r.chance(0.3);
    if (pem) {
      const text = (isPublic ? crypto.createPublicKey(k) : k).export({ format: 'pem', type }), at = r.int(text.length);
      return `t(() => { const k = crypto.${f}(${JSON.stringify(r.of([() => text.slice(0, at) + r.of(['x', '', '\n', ' ', '-', '=', '\r\n']) + text.slice(at + r.int(3)), () => text.replace(/\n/g, '\r\n'), () => `noise\n${text}more`, () => text.replace(/-----END.*/, ''), () => text.replace(/BEGIN [A-Z ]*/, 'BEGIN THING'), () => text.replaceAll('\n', ' '), () => text.trimEnd(), () => text + text, () => ` ${text}`])())}); about(k); return k.export({ format: 'der', type: '${isPublic ? 'spki' : 'pkcs8'}' }); });`;
    }
    return `const d = un('${der.toString('hex')}'); t(() => { const k = crypto.${f}({ key: ${this.ruin('d', der.length)}, format: 'der', type: '${r.chance(0.95) ? type : r.of(['pkcs1', 'spki', 'pkcs8', 'sec1'])}' }); about(k); return k.export({ format: 'der', type: '${isPublic ? 'spki' : 'pkcs8'}' }); });`;
  }
  certificate() {
    const n = Buffer.from(CERTIFICATE, 'base64').length, r = this.r, whole = r.chance(0.1);
    return `const c0 = Buffer.from(CERTIFICATE, 'base64'); let c = quiet(() => new crypto.X509Certificate(${whole ? 'c0' : r.of([() => `hurt(c0, [${r.int(n)}, ${1 << r.int(8)}])`, () => this.ruin('c0', n)])()}));
if (c) { for (const k of ['subject', 'issuer', 'subjectAltName', 'infoAccess', 'validFrom', 'validTo', 'validFromDate', 'fingerprint256', 'serialNumber', 'keyUsage', 'ca', 'signatureAlgorithm']) t(() => c[k]); t(() => c.checkHost('${r.of(['test.example', 'a.w.example', 'w.example', 'TEST.example', 'a.b.w.example', '127.0.0.1'])}')); t(() => c.checkIP('${r.of(['127.0.0.1', '::1', '1.2.3.4'])}')); t(() => c.checkEmail('a@test.example')); t(() => c.verify(c.publicKey)); t(() => c.checkIssued(c)); t(() => c.toLegacyObject().subject); t(() => c.toString().length); }`;
  }
  subtleKeys() {
    const r = this.r, name = r.of(['AES-GCM', 'AES-CBC', 'AES-CTR', 'AES-KW', 'AES-OCB', 'ChaCha20-Poly1305', 'HMAC', 'HKDF', 'PBKDF2', 'KMAC128', 'Argon2id']), usages = { HMAC: ['sign', 'verify'], 'AES-KW': ['wrapKey', 'unwrapKey'], HKDF: ['deriveBits', 'deriveKey'], PBKDF2: ['deriveBits', 'deriveKey'], KMAC128: ['sign', 'verify'], Argon2id: ['deriveBits'] }[name] ?? ['encrypt', 'decrypt'];
    const algorithm = name === 'HMAC' ? `{ name: 'HMAC', hash: '${r.of(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'SHA3-256', 'MD5'])}'${r.chance(0.3) ? `, length: ${r.of([0, 1, 7, 8, 100, 128, 256])}` : ''} }` : `'${name}'`, n = r.of([16, 16, 24, 32, 32, 0, 15, 33, 64]), iv = this.b(r.of([12, 12, 16, 0, 1, 8, 15, 17]));
    const use = r.of([() => `{ name: '${name}', iv: ${iv}${r.chance(0.4) ? `, additionalData: ${this.b(r.int(40))}` : ''}${r.chance(0.4) ? `, tagLength: ${r.of([32, 64, 96, 128, 120, 0, 1, 127, 256])}` : ''}${name === 'AES-CTR' ? `, counter: ${this.b(r.of([16, 16, 15]))}, length: ${r.of([64, 128, 1, 0, 129, 5])}` : ''} }`])();
    const derive = name === 'HKDF' ? `{ name: 'HKDF', hash: 'SHA-256', salt: ${this.b(r.int(40))}, info: ${this.b(r.of([0, 9, 1025]))} }` : name === 'PBKDF2' ? `{ name: 'PBKDF2', hash: '${r.of(['SHA-1', 'SHA-512'])}', salt: ${this.b(r.int(40))}, iterations: ${r.of([1, 5, 0, 1000])} }` : `{ name: '${name}', nonce: ${this.b(16)}, parallelism: 1, memory: ${r.of([8, 64, 1])}, passes: ${r.of([1, 0])} }`;
    const bits = r.of([0, 8, 128, 256, 255, 7, 'null', 'undefined', 1024, 65536]);
    return `return (async () => { const k = await ta0(() => subtle.importKey('${r.of(['raw', 'raw', 'raw', 'raw-secret', 'jwk', 'spki'])}', ${this.b(n)}, ${algorithm}, ${r.chance(0.8)}, ${JSON.stringify(r.chance(0.85) ? usages : r.of([[], ['sign'], ['encrypt'], ['nope'], [...usages, ...usages]]))})); if (!k) return; out({ ...k.algorithm, u: k.usages, e: k.extractable, t: k.type }); await ta(() => subtle.exportKey('${r.of(['raw', 'jwk', 'raw-secret', 'pkcs8'])}', k)); const d = ${this.b()};
${usages[0] === 'encrypt' ? `const c = await ta(() => subtle.encrypt(${use}, k, d)); if (c) { await ta(() => subtle.decrypt(${use}, k, c)); await ta(() => subtle.decrypt(${use}, k, ${this.ruin('Buffer.from(c)', 40)})); }` : usages[0] === 'sign' ? `const g = await ta(() => subtle.sign(${name === 'KMAC128' ? `{ name: 'KMAC128', outputLength: ${r.of([128, 256, 0, 7])} }` : "'HMAC'"}, k, d)); if (g) await ta(() => subtle.verify(${name === 'KMAC128' ? "{ name: 'KMAC128', outputLength: 128 }" : "'HMAC'"}, k, ${r.chance(0.5) ? 'g' : this.ruin('Buffer.from(g)', 20)}, d));` : usages[0] === 'wrapKey' ? `const o = await subtle.importKey('raw', ${this.b(r.of([16, 32]))}, 'AES-GCM', true, ['encrypt']); const w = await ta(() => subtle.wrapKey('raw', o, k, 'AES-KW')); if (w) await ta(async () => subtle.exportKey('raw', await subtle.unwrapKey('raw', ${r.chance(0.6) ? 'w' : this.ruin('Buffer.from(w)', 24)}, k, 'AES-KW', 'AES-GCM', true, ['encrypt'])));`
      : `await ta(() => subtle.deriveBits(${derive}, k, ${bits})); await ta(async () => subtle.exportKey('raw', await subtle.deriveKey(${derive}, k, { name: 'AES-GCM', length: ${r.of([128, 256, 192, 100])} }, true, ['encrypt'])));`} })();`.replaceAll('ta0(', 'got(');
  }
  subtlePairs() {
    const r = this.r, name = r.of(['ECDSA', 'ECDH', 'Ed25519', 'X25519', 'Ed448', 'X448', 'RSASSA-PKCS1-v1_5', 'RSA-PSS', 'RSA-OAEP']), curve = r.of(['P-256', 'P-384', 'P-521']), rsa = name.startsWith('RSA'), s = this.seed(), ec = { 'P-256': ['prime256v1', 32], 'P-384': ['secp384r1', 48], 'P-521': ['secp521r1', 66] }[curve];
    const k = rsa ? crypto.createPrivateKey({ key: Buffer.from(RSA[r.of(['r1024', 'r2048', 'r1031'])], 'base64'), format: 'der', type: 'pkcs8' }) : name.startsWith('EC') ? crypto.createPrivateKey({ key: own(ec[1], s).fill(0, 0, 1), format: 'raw-private', asymmetricKeyType: 'ec', namedCurve: ec[0] }) : crypto.createPrivateKey({ key: own({ Ed25519: 32, X25519: 32, Ed448: 57, X448: 56 }[name], s), format: 'raw-private', asymmetricKeyType: name.toLowerCase() });
    const algorithm = rsa ? `{ name: '${name}', hash: '${r.of(['SHA-1', 'SHA-256', 'SHA-512'])}' }` : name.startsWith('EC') ? `{ name: '${name}', namedCurve: '${r.chance(0.92) ? curve : 'P-256'}' }` : `'${name}'`, secret = name.startsWith('X') || name === 'ECDH' ? ['deriveBits', 'deriveKey'] : name === 'RSA-OAEP' ? ['decrypt', 'unwrapKey'] : ['sign'], open = name === 'RSA-OAEP' ? ['encrypt', 'wrapKey'] : name.startsWith('X') || name === 'ECDH' ? [] : ['verify'];
    const format = r.of(['pkcs8', 'jwk']), source = format === 'jwk' ? JSON.stringify({ ...k.export({ format: 'jwk' }), ...(r.chance(0.3) && r.of([{ key_ops: ['sign'] }, { ext: false }, { use: 'enc' }, { use: 'sig' }, { alg: 'x' }, { kty: 'oct' }, { d: 'AA' }, { crv: 'P-1' }])) }) : r.chance(0.7) ? `un('${k.export({ format: 'der', type: 'pkcs8' }).toString('hex')}')` : this.ruin(`un('${k.export({ format: 'der', type: 'pkcs8' }).toString('hex')}')`, 60);
    const spki = crypto.createPublicKey(k).export({ format: 'der', type: 'spki' }), peer = rsa ? '' : name.startsWith('EC') ? '' : '';
    const how = name === 'ECDSA' ? "{ name: 'ECDSA', hash: 'SHA-256' }" : name === 'RSA-PSS' ? `{ name: 'RSA-PSS', saltLength: ${r.of([0, 20, 32, 500, -1])} }` : `'${name}'`;
    const work = secret[0] === 'sign' ? `const g = await got(() => subtle.sign(${how}, k, d)); if (g && p) { out(g.byteLength); await ta(() => subtle.verify(${how}, p, g, d)); await ta(() => subtle.verify(${how}, p, ${this.ruin('Buffer.from(g)', 60)}, d)); }` : secret[0] === 'decrypt' ? `const c = p && await got(() => subtle.encrypt({ name: 'RSA-OAEP'${r.chance(0.3) ? ", label: un('00')" : ''} }, p, d)); if (c) await ta(() => subtle.decrypt('RSA-OAEP', k, c));` : `if (p) { await ta(() => subtle.deriveBits({ name: '${name}', public: p }, k, ${r.of(['null', 'undefined', 0, 8, 128, 256, 255, 1, 384, 521, 528, 536])})); await ta(async () => subtle.exportKey('raw', await subtle.deriveKey({ name: '${name}', public: p }, k, ${r.of(["{ name: 'AES-GCM', length: 256 }", "{ name: 'HMAC', hash: 'SHA-256', length: 5 }", "'HKDF'"])}, true, ${r.of(["['encrypt']", "['sign']", "['deriveBits']"])}))); }`;
    return `${peer}return (async () => { const d = ${this.b(r.of([0, 1, 60, 100, 200, 1000]))}, k = await got(() => subtle.importKey('${format}', ${source}, ${algorithm}, true, ${JSON.stringify(r.chance(0.9) ? secret : r.of([[], ['encrypt'], ['verify']]))})), p = await got(() => subtle.importKey('spki', ${r.chance(0.8) ? `un('${spki.toString('hex')}')` : this.ruin(`un('${spki.toString('hex')}')`, spki.length)}, ${algorithm}, true, ${JSON.stringify(open)}));
if (p) { out(p.algorithm.name + p.usages); await ta(() => subtle.exportKey('${r.of(['raw', 'jwk', 'spki', 'raw-public'])}', p)); } if (!k) return; await ta(() => subtle.exportKey('${r.of(['jwk', 'pkcs8', 'raw'])}', k)); ${work} })();`;
  }
  small() {
    const r = this.r;
    return r.of([
      () => `t(() => crypto.timingSafeEqual(${this.b(r.int(4))}, ${this.b(r.int(4))}));`, () => `t(() => crypto.checkPrimeSync(${r.of(['2n', '3n', '4n', '0n', '1n', '-7n', '561n', '1729n', '2n ** 127n - 1n', '2n ** 128n + 1n', '3215031751n', '3825123056546413051n', this.b(16), '7'])}, { checks: ${r.of([0, 1, 10, -1])} }));`,
      () => `t(() => crypto.randomInt(${r.of([0, 1, '5, 6', '5, 5', '-3, -2', '2 ** 48', '0, 2 ** 48 - 1, 5', '1.5', 'NaN'])}) >= 0);`, () => `t(() => crypto.getCipherInfo(${r.of(ciphers.map((c) => `'${c}'`).concat(['1', '900', "'x'"]))}, { ${r.chance(0.5) ? `keyLength: ${r.of([16, 24, 32, 1])}` : `ivLength: ${r.of([0, 1, 12, 13, 16, 7])}`} }));`,
      () => `t(() => crypto.createSecretKey(${this.b(r.of([0, 1, 16, 300]))}).export({ format: 'jwk' }));`, () => `t(() => crypto.randomBytes(${r.of([0, 1, 100, -1, 1.5, '2 ** 31', "'1'"])}).length);`, () => `t(() => crypto.randomUUID({ disableEntropyCache: ${r.of(['true', '1'])} }).length);`,
      () => `t(() => crypto.generateKeySync('${r.of(['aes', 'hmac', 'x'])}', { length: ${r.of([128, 192, 256, 100, 7, 8, 0, 2 ** 31])} }).symmetricKeySize);`, () => `t(() => crypto.Certificate.verifySpkac(${this.b()})); t(() => crypto.Certificate.exportChallenge(${this.b()})); t(() => crypto.Certificate.exportPublicKey(${this.b()}));`,
      () => `t(() => crypto.parsePKCS12?.(${this.b(r.int(100))}, 'x'));`, () => `t(() => Object.keys(crypto.generateKeyPairSync('${r.of(['ec', 'ed25519', 'x25519', 'rsa', 'rsa-pss', 'dsa', 'dh', 'x'])}', { namedCurve: '${r.of(['P-256', 'prime256v1', 'nope', 'secp256k1'])}', modulusLength: ${r.of([0, 1, 100, 512, 511, 7])}, divisorLength: ${r.of([0, 160, 224])}, publicExponent: ${r.of([3, 65537, 1, 2, 0])}, ${r.of(["group: 'modp14'", "group: 'x'", 'primeLength: 0'])} }).privateKey.asymmetricKeyDetails ?? {}));`,
    ])();
  }
}
const KINDS = ['hash', 'hmac', 'mac', 'hkdf', 'pbkdf2', 'scrypt', 'argon2', 'cipher', 'cipher', 'cipher', 'ecdh', 'ecdsa', 'eddsa', 'xdh', 'rsa', 'rsaCrypt', 'pq', 'dh', 'keyText', 'keyText', 'certificate', 'subtleKeys', 'subtleKeys', 'subtlePairs', 'small'].filter((k) => k.includes(only));
if (process.argv.includes('--kinds')) { console.log([...new Set(KINDS)].join(' ')); process.exit(); }
const more = `const got = async (f) => { try { return await f(); } catch (e) { failed(e); } };\n`;

/** What bode makes with random numbers, for Node to read. */
const MAKE = (count, seed) => `const all = []; ${more}
(async () => { for (let i = 0; i < ${count}; i++) { const m = b(i * 7 % 60, i + ${seed}), s = i + ${seed}, o = { i }; const k = crypto.createPrivateKey({ key: Buffer.from(RSA[Object.keys(RSA)[2 + i % 3]], 'base64'), format: 'der', type: 'pkcs8' }), pub = crypto.createPublicKey(k), h = ['sha1', 'sha256', 'sha512'][i % 3];
  o.rsa = i % 3 + 2; o.m = hex(m); o.h = h; o.pss = hex(crypto.sign('sha256', m, { key: k, padding: 6 })); o.p1 = hex(crypto.publicEncrypt({ key: pub, padding: 1 }, m)); o.oaep = hex(crypto.publicEncrypt({ key: pub, oaepHash: 'sha1' }, m));
  o.ec = [['prime256v1', 32], ['secp256k1', 32], ['secp384r1', 48], ['secp521r1', 66], ['sect283k1', 36], ['brainpoolP256r1', 32], ['secp224r1', 28]].map(([c, n]) => { const e = raw('ec', 'raw-private', b(n, s).fill(0, 0, 1), { namedCurve: c }); return [c, crypto.createPublicKey(e).export({ format: 'pem', type: 'spki' }), hex(crypto.sign(h, m, e))]; });
  o.dsa = ['ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87'].map((c) => { const e = raw(c, 'raw-seed', b(32, s)); return [crypto.createPublicKey(e).export({ format: 'pem', type: 'spki' }), hex(crypto.sign(null, m, e))]; });
  o.kem = ['ml-kem-512', 'ml-kem-768', 'ml-kem-1024'].map((c) => { const e = raw(c, 'raw-seed', b(64, s)), x = crypto.encapsulate(crypto.createPublicKey(e)); return [e.export({ format: 'pem', type: 'pkcs8' }), hex(x.ciphertext), hex(x.sharedKey)]; });
  o.made = [['ec', { namedCurve: 'P-256' }], ['ed25519', {}], ['x448', {}], ['rsa', { modulusLength: 512 + i % 9 }], ['ml-dsa-44', {}]].map(([t, x]) => { const p = crypto.generateKeyPairSync(t, x); return [p.privateKey.export({ format: 'pem', type: 'pkcs8' }), p.publicKey.export({ format: 'pem', type: 'spki' })]; });
  all.push(o); } console.log(JSON.stringify(all)); })();`;
function readBack(count, seed) {
  const bode = path.resolve(option('--bin', path.join(import.meta.dirname, '..', 'bode'))), p = spawnSync(bode, ['--no-warnings', '-e', `const log = []; ${HEAD}\n${MAKE(count, seed)}`], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120000 });
  if (p.status !== 0) { console.log(`bode could not make them: ${p.signal ?? p.status} ${p.stderr.slice(-1500)}`); return 1; }
  let wrong = 0;
  const check = (what, f) => { let ok = false, why = ''; try { ok = f(); } catch (e) { why = e.message; } if (!ok) { wrong++; if (wrong < 20) console.log(`Node refuses what bode made: ${what} ${why}`); } };
  for (const o of JSON.parse(p.stdout)) {
    const m = Buffer.from(o.m, 'hex'), un = (x) => Buffer.from(x, 'hex'), k = crypto.createPrivateKey({ key: Buffer.from(RSA[Object.keys(RSA)[o.rsa]], 'base64'), format: 'der', type: 'pkcs8' });
    check(`PSS ${o.i}`, () => crypto.verify('sha256', m, { key: crypto.createPublicKey(k), padding: 6 }, un(o.pss)));
    check(`PKCS1 ${o.i}`, () => crypto.privateDecrypt({ key: k, padding: 1 }, un(o.p1)).equals(m));
    check(`OAEP ${o.i}`, () => crypto.privateDecrypt({ key: k, oaepHash: 'sha1' }, un(o.oaep)).equals(m));
    for (const [c, pub, sig] of o.ec) check(`${c} ${o.i}`, () => crypto.verify(o.h, m, pub, un(sig)));
    for (const [pub, sig] of o.dsa) check(`ML-DSA ${o.i}`, () => crypto.verify(null, m, pub, un(sig)));
    for (const [key, c, shared] of o.kem) check(`ML-KEM ${o.i}`, () => crypto.decapsulate(key, un(c)).equals(un(shared)));
    for (const [key, pub] of o.made) check(`new key ${o.i}`, () => crypto.createPublicKey(key).equals(crypto.createPublicKey(pub)));
  }
  console.log(`${count} rounds of what bode made: ${wrong} wrong`);
  return wrong;
}

await compare({ name: 'cryptofuzz', head: HEAD + more, sources: (seed, cases) => { const r = new Random(seed), c = new Case(r); return Array.from({ length: cases }, () => { const k = r.of(KINDS); return `// ${k}\n${c[k]()}`; }); } });
if (!option('--case', '') && !only) { if (readBack(Number(option('--made', 12)), Number(option('--seed', 1))) > 0) process.exitCode = 1; }
