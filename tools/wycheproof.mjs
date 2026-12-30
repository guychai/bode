#!/usr/bin/env node
// Google's and C2SP's test vectors for known attacks on cryptography (Project Wycheproof), against Node and against what each vector demands: forged and malformed
// signatures, points off the curve, wrong padding and the like must be refused, by bode as by Node.
//   node tools/wycheproof.mjs [name ...] [--bin ./bode] [--jobs 2] [--show 20] [--all]
// --all also shows where both do something else than the vector demands.
// The vectors are data under the Apache License 2.0. They are fetched at a fixed commit into third_party/wycheproof and not committed.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const COMMIT = 'cb2308fa39a7451e03405ef4796d62dc9924d82d';
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'third_party/wycheproof'), vectors = path.join(folder, 'testvectors_v1');

/** The part that both programs run: a line for each vector, with whether it was accepted and what came out. */
if (process.argv[2] === '--run') {
  const crypto = await import('node:crypto');
  const un = (h) => Buffer.from(h, 'hex'), hex = (b) => Buffer.from(b).toString('hex'), REFUSED = Symbol(), OTHER = Symbol();
  const hashOf = (sha) => ({ 'SHA-1': 'sha1', 'SHA-512/224': 'sha512-224', 'SHA-512/256': 'sha512-256', SHAKE128: 'shake128', SHAKE256: 'shake256' }[sha] ?? sha.toLowerCase().replace(/^sha-/, 'sha'));
  const curveOf = (c) => ({ secp256r1: 'prime256v1', secp192r1: 'prime192v1' }[c] ?? c);
  const key = (kind, data, format, type) => (kind === 'public' ? crypto.createPublicKey : crypto.createPrivateKey)({ key: data, format, type });
  const xdhOid = { curve25519: '6e', curve448: '6f' };
  const xdhKey = (kind, curve, raw) => key(kind, kind === 'public' ? un(`30${(raw.length / 2 + 10).toString(16)}300506032b65${xdhOid[curve]}03${(raw.length / 2 + 1).toString(16).padStart(2, '0')}00${raw}`)
    : un(`30${(raw.length / 2 + 14).toString(16)}020100300506032b65${xdhOid[curve]}04${(raw.length / 2 + 2).toString(16).padStart(2, '0')}04${(raw.length / 2).toString(16).padStart(2, '0')}${raw}`), 'der', kind === 'public' ? 'spki' : 'pkcs8');
  const agree = (a, b) => crypto.diffieHellman({ privateKey: a, publicKey: b });
  const aeads = { 'AES-CCM': (n) => `aes-${n}-ccm`, 'AES-GCM': (n) => `aes-${n}-gcm`, 'ARIA-CCM': (n) => `aria-${n}-ccm`, 'ARIA-GCM': (n) => `aria-${n}-gcm`, 'CAMELLIA-CCM': (n) => `camellia-${n}-ccm`, 'SM4-CCM': () => 'sm4-ccm', 'SM4-GCM': () => 'sm4-gcm', 'CHACHA20-POLY1305': () => 'chacha20-poly1305' };
  const both = (enc, dec) => { let made; try { made = enc(); } catch { made = REFUSED; } return [dec, made]; };
  /** For each format of vectors: what comes out, or REFUSED (errors are that too), or OTHER for what neither program offers. The second gives what is expected of the first. */
  const kinds = {
    aead_test(g, t, j) {
      const name = aeads[j.algorithm.toUpperCase()]?.(g.keySize);
      if (!name || !crypto.getCipherInfo(name)) return OTHER;
      const options = { authTagLength: t.tag.length / 2 }, [k, iv, aad, msg, ct, tag] = [t.key, t.iv, t.aad, t.msg, t.ct, t.tag].map(un);
      const c = crypto.createCipheriv(name, k, iv, options); c.setAAD(aad, { plaintextLength: msg.length }); const sealed = Buffer.concat([c.update(msg), c.final(), c.getAuthTag()]);
      const d = crypto.createDecipheriv(name, k, iv, options); d.setAuthTag(tag); d.setAAD(aad, { plaintextLength: ct.length }); const opened = hex(Buffer.concat([d.update(ct), d.final()]));
      return opened === t.msg && (t.result !== 'valid' || hex(sealed) === t.ct + t.tag) ? opened : 'WRONG';
    },
    ind_cpa_test(g, t, j) {
      const base = j.algorithm.toLowerCase(), name = base.includes('xts') ? `aes-${g.keySize / 2}-xts` : `${base.split('-')[0]}-${g.keySize}-cbc`;
      if (!crypto.getCipherInfo(name)) return OTHER;
      const c = crypto.createCipheriv(name, un(t.key), un(t.iv)), d = crypto.createDecipheriv(name, un(t.key), un(t.iv)), sealed = hex(c.update(un(t.msg))) + hex(c.final());
      const opened = hex(d.update(un(t.ct))) + hex(d.final());
      return opened === t.msg && (t.result !== 'valid' || sealed === t.ct) ? opened : 'WRONG';
    },
    mac_test(g, t, j) {
      const a = j.algorithm.toUpperCase(); let mac;
      if (a.startsWith('HMAC')) { const h = hashOf(a.slice(4).replace(/^SHA(?=\d)/, 'SHA-').replace(/^-/, '')); if (!crypto.getHashes().includes(h)) return OTHER; mac = crypto.createHmac(h, un(t.key)).update(un(t.msg)).digest(); } else return OTHER;
      return hex(mac.subarray(0, g.tagSize / 8)) === t.tag ? t.tag : REFUSED;
    },
    mac_with_iv_test(g, t, j) {
      if (j.algorithm !== 'AES-GMAC') return OTHER;
      const c = crypto.createDecipheriv(`aes-${g.keySize}-gcm`, un(t.key), un(t.iv), { authTagLength: t.tag.length / 2 }); c.setAAD(un(t.msg)); c.setAuthTag(un(t.tag)); c.final(); return t.tag;
    },
    keywrap_test(g, t, j) {
      const [cipher, mode] = j.algorithm.toLowerCase().split('-'), name = mode === 'kwp' ? `id-${cipher}${g.keySize}-wrap-pad` : `id-${cipher}${g.keySize}-wrap`;
      if (!crypto.getCipherInfo(name)) return OTHER;
      const d = crypto.createDecipheriv(name, un(t.key), un(mode === 'kwp' ? 'a65959a6' : 'a6a6a6a6a6a6a6a6')); return hex(Buffer.concat([d.update(un(t.ct)), d.final()]));
    },
    hkdf_test: (g, t, j) => hex(crypto.hkdfSync(hashOf(j.algorithm.slice(5)), un(t.ikm), un(t.salt), un(t.info), t.size)),
    pbkdf_test: (g, t, j) => hex(crypto.pbkdf2Sync(un(t.password), un(t.salt), t.iterationCount, t.dkLen, hashOf(j.algorithm.slice(-(j.algorithm.length - 'PBKDF2-HMAC'.length)).replace(/^SHA(?=\d)/, 'SHA-')))),
    pbe_test(g, t, j) {
      const m = /HMACSHA(\d+)[-_]?AES[-_](\d+)/i.exec(j.algorithm.replace(/HmacSHA/i, 'HMACSHA')); if (!m) return OTHER;
      const d = crypto.createDecipheriv(`aes-${m[2]}-cbc`, crypto.pbkdf2Sync(un(t.password), un(t.salt), t.iterationCount, m[2] / 8, `sha${m[1]}`), un(t.iv)); return hex(d.update(un(t.ct))) + hex(d.final());
    },
    verify(g, t, j, options) { const h = g.sha && hashOf(g.sha); if (h && (!crypto.getHashes().includes(h) || h.startsWith('shake'))) return OTHER; return crypto.verify(h ?? null, un(t.msg), { key: un(g.publicKeyDer), format: 'der', type: 'spki', ...options }, un(t.sig)) ? 'accepted' : REFUSED; },
    ecdsa_verify: (g, t, j) => kinds.verify(g, t, j), dsa_verify: (g, t, j) => kinds.verify(g, t, j), eddsa_verify: (g, t, j) => kinds.verify(g, t, j), rsassa_pkcs1_verify: (g, t, j) => kinds.verify(g, t, j),
    mldsa_verify: (g, t, j) => (t.ctx !== undefined ? (crypto.verify(null, un(t.msg), { key: un(g.publicKeyDer), format: 'der', type: 'spki', context: un(t.ctx) }, un(t.sig)) ? 'accepted' : REFUSED) : kinds.verify(g, t, j)),
    ecdsa_p1363_verify: (g, t, j) => kinds.verify(g, t, j, { dsaEncoding: 'ieee-p1363' }), dsa_p1363_verify: (g, t, j) => kinds.verify(g, t, j, { dsaEncoding: 'ieee-p1363' }),
    rsassa_pss_verify(g, t, j) {
      // (one hash for both is all that Node's options can say; the parameters of a key can say more)
      if (g.mgf === 'MGF1' && g.mgfSha !== g.sha) return OTHER;
      return kinds.verify(g, t, j, { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: g.sLen });
    },
    rsassa_pss_with_parameters_verify: (g, t, j) => kinds.verify(g, t, j),
    rsassa_pkcs1_generate(g, t) { const h = hashOf(g.sha); return hex(crypto.sign(h, un(t.msg), { key: un(g.privateKeyPkcs8), format: 'der', type: 'pkcs8' })); },
    rsaes_oaep_decrypt(g, t) { if (g.mgfSha !== g.sha) return OTHER; return hex(crypto.privateDecrypt({ key: un(g.privateKeyPkcs8), format: 'der', type: 'pkcs8', oaepHash: hashOf(g.sha), oaepLabel: un(t.label) }, un(t.ct))); },
    // (Node answers wrong padding with random bytes, so that is no refusal: only the right text counts)
    rsaes_pkcs1_decrypt(g, t) { const r = hex(crypto.privateDecrypt({ key: un(g.privateKeyPkcs8), format: 'der', type: 'pkcs8', padding: crypto.constants.RSA_PKCS1_PADDING }, un(t.ct))); return r === t.msg ? r : t.result === 'invalid' ? REFUSED : 'WRONG'; },
    ecdh_test(g, t) {
      const c = curveOf(g.curve); if (!crypto.getCurves().includes(c)) return OTHER;
      const p = key('public', un(t.public), 'der', 'spki'), e = crypto.createECDH(c); let d = t.private; if (d.length % 2) d = `0${d}`; while (d.length > 2 && d.startsWith('00')) d = d.slice(2);
      e.setPrivateKey(d, 'hex'); return hex(e.computeSecret(p.export({ format: 'raw-public', type: 'uncompressed' })));
    },
    ecdh_ecpoint_test(g, t) { let d = t.private; if (d.length % 2) d = `0${d}`; while (d.length > 2 && d.startsWith('00')) d = d.slice(2); const e = crypto.createECDH(curveOf(g.curve)); e.setPrivateKey(d, 'hex'); return hex(e.computeSecret(un(t.public))); },
    ecdh_pem_test: (g, t) => hex(agree(crypto.createPrivateKey(t.private), crypto.createPublicKey(t.public))),
    ecdh_webcrypto_test: (g, t) => { const named = (k) => ({ ...k, crv: k.crv === 'P-256K' ? 'secp256k1' : k.crv }); return hex(agree(key('private', named(t.private), 'jwk'), key('public', named(t.public), 'jwk'))); },
    xdh_comp: (g, t) => hex(agree(xdhKey('private', g.curve, t.private), xdhKey('public', g.curve, t.public))),
    xdh_asn_comp: (g, t) => hex(agree(key('private', un(t.private), 'der', 'pkcs8'), key('public', un(t.public), 'der', 'spki'))),
    xdh_pem_comp: (g, t) => hex(agree(crypto.createPrivateKey(t.private), crypto.createPublicKey(t.public))),
    xdh_jwk_comp: (g, t) => hex(agree(key('private', t.private, 'jwk'), key('public', t.public, 'jwk'))),
    primality_test: (g, t) => { const b = un(t.value); return b[0] & 128 ? OTHER : crypto.checkPrimeSync(b) ? 'accepted' : REFUSED; },
    async mlkem_test(g, t) { const name = g.parameterSet, k = await crypto.subtle.importKey('raw-seed', un(t.seed), name, true, ['decapsulateBits']); return hex(await crypto.subtle.decapsulateBits(name, k, un(t.c))); },
    async mlkem_encaps_test(g, t) { const name = g.parameterSet, k = await crypto.subtle.importKey('raw-public', un(t.ek), name, true, ['encapsulateBits']); await crypto.subtle.encapsulateBits(name, k); return t.K; },
    async mlkem_keygen_seed_test(g, t) { const k = crypto.createPrivateKey({ key: await crypto.subtle.exportKey('pkcs8', await crypto.subtle.importKey('raw-seed', un(t.seed), g.parameterSet, true, ['decapsulateBits'])).then(Buffer.from), format: 'der', type: 'pkcs8' }); return hex(crypto.createPublicKey(k).export({ format: 'der', type: 'spki' })).endsWith(t.ek) ? t.ek : 'WRONG'; },
    async mldsa_sign_seed(g, t) {
      if (t.msg === undefined) return OTHER;
      const k = key('private', un(g.privateKeyPkcs8), 'der', 'pkcs8'), context = t.ctx === undefined ? undefined : un(t.ctx), sig = crypto.sign(null, un(t.msg), { key: k, context }); return crypto.verify(null, un(t.msg), { key: crypto.createPublicKey(k), context }, sig) && crypto.verify(null, un(t.msg), { key: crypto.createPublicKey(k), context }, un(t.sig)) ? 'accepted' : 'WRONG';
    },
  };
  /** What the vector says comes out, for the formats where that is not said by `result` alone. */
  const wanted = { hkdf_test: 'okm', pbkdf_test: 'dk', pbe_test: 'msg', keywrap_test: 'msg', rsassa_pkcs1_generate: 'sig', rsaes_oaep_decrypt: 'msg', ecdh_test: 'shared', ecdh_ecpoint_test: 'shared', ecdh_pem_test: 'shared', ecdh_webcrypto_test: 'shared', xdh_comp: 'shared', xdh_asn_comp: 'shared', xdh_pem_comp: 'shared', xdh_jwk_comp: 'shared', mlkem_test: 'K' };
  const j = JSON.parse(fs.readFileSync(process.argv[3])), kind = j.schema.replace(/(_schema)?(_v\d+)?\.json$/, ''), run = kinds[kind], out = [];
  for (const g of run ? j.testGroups : []) for (const t of g.tests) {
    let r;
    try { r = await run(g, t, j); } catch (e) { r = REFUSED; if (e instanceof ReferenceError || (e instanceof TypeError && !e.code)) r = `BROKEN ${e.message}`; }
    if (r !== REFUSED && r !== OTHER && r !== 'WRONG' && !r.startsWith('BROKEN') && wanted[kind] && r !== t[wanted[kind]]) r = t.result === 'invalid' && kind !== 'mlkem_test' ? `other ${r}` : 'WRONG';
    out.push([t.tcId, t.result, r === REFUSED ? 'refused' : r === OTHER ? 'other' : r === 'WRONG' || r.startsWith('BROKEN') ? r : 'accepted', `${t.comment} [${(t.flags ?? []).join(' ')}]`]);
  }
  fs.writeSync(1, JSON.stringify(run ? out : null));
  process.exit(0);
}

const args = process.argv.slice(2), option = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const bode = path.resolve(option('--bin', path.join(root, 'bode'))), jobs = Number(option('--jobs', 2)), show = Number(option('--show', 20)), node = option('--node', process.execPath), all = args.includes('--all') && args.splice(args.indexOf('--all'), 1).length > 0;
if (!fs.existsSync(vectors)) {
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'archive.tar.gz'), answer = await fetch(`https://codeload.github.com/C2SP/wycheproof/tar.gz/${COMMIT}`);
  if (!answer.ok) throw new Error(`The vectors cannot be had: ${answer.status}`);
  fs.writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
  execFileSync('tar', ['-xzf', file, '-C', folder, '--strip-components=1', '--wildcards', '*/testvectors_v1/*.json', '*/LICENSE']);
  fs.rmSync(file);
}
const files = fs.readdirSync(vectors).filter((f) => f.endsWith('.json') && (args.length === 0 || args.some((a) => f.includes(a))));
const run = (bin, file) => new Promise((done) => {
  const p = spawn(bin, ['--no-warnings', import.meta.filename, '--run', path.join(vectors, file)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (t) => { out += t; });
  p.stderr.setEncoding('utf8').on('data', (t) => { err += t; });
  p.on('close', (code, signal) => { try { done(JSON.parse(out)); } catch { done(`ended ${signal ?? code} ${err.slice(-600)}`); } });
});
let total = 0, other = 0, wrong = 0, differ = 0, stricter = 0, nodes = 0, shown = 0;
const left = new Set(), say = (t) => { if (shown++ < show) console.log(t); };
await Promise.all(Array.from({ length: jobs }, async () => {
  while (files.length) {
    const file = files.shift(), [a, b] = await Promise.all([run(node, file), run(bode, file)]);
    if (a === null) { left.add(file.replace('_test.json', '')); continue; }
    if (typeof b === 'string' || typeof a === 'string') { wrong++; say(`${file}: Node ${typeof a === 'string' ? a : 'ran'}; bode ${typeof b === 'string' ? b : 'ran'}`); continue; }
    if (a.every((t) => t[2] === 'other')) { left.add(file.replace('_test.json', '')); if (b.every((t) => t[2] === 'other')) continue; }
    for (let i = 0; i < b.length; i++) {
      const [id, demand, got, comment] = b[i], theirs = a[i][2];
      total++;
      if (got === 'other' && theirs === 'other') { other++; continue; }
      const bad = (r) => (demand === 'valid' && r !== 'accepted') || (demand === 'invalid' && r !== 'refused') || r === 'WRONG' || r.startsWith('BROKEN');
      if (bad(theirs)) nodes++;
      if (got === 'refused' && theirs === 'accepted' && demand !== 'valid') { stricter++; continue; }
      if (got !== theirs) differ++;
      if (all && bad(got)) say(`${file} ${id} (${comment}) is ${demand}: both ${got}`);
      if (bad(got)) wrong++;
      if (got !== theirs || (bad(got) && !bad(theirs))) say(`${file} ${id} (${comment}) is ${demand}: Node ${theirs}, bode ${got}`);
      else if (/^BROKEN/.test(got)) say(`${file} ${id}: ${got}`);
    }
  }
}));
console.log(`${total} vectors: ${differ} not as in Node, ${stricter} refused that need not be valid and that Node accepts, ${wrong} not as demanded (${nodes} in Node), ${other} of what Node does not offer; files left out: ${[...left].sort().join(' ')}`);
process.exitCode = differ > 0 ? 1 : 0;
