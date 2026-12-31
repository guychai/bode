#!/usr/bin/env node
// A man in the middle damages TLS connections: bits turned, records lost, doubled, swapped, cut, lengths made huge, in the handshake and after it. Both ends are in one program, and the same is
// done in Node. A connection has to end with an error of TLS or go on as if nothing was, both ends must come to their end, and what arrives must be the beginning of what was sent.
// The messages of both are laid out alike, so the same byte is damaged; why an error may differ all the same is in `known`. "WRONG" must never be there.
//
//   node tools/tlsfuzz.mjs [--only 1.2|1.3] and the options of tools/fuzz_cases.mjs (needs third_party/node, for its keys)
import fs from 'node:fs';
import path from 'node:path';
import { Random, compare, option } from './fuzz_cases.mjs';

const only = option('--only', ''), keys = path.resolve(import.meta.dirname, '../third_party/node/test/fixtures/keys');
const read = (name) => fs.readFileSync(path.join(keys, name), 'utf8');
const SETS = { rsa: [read('agent1-key.pem'), read('agent1-cert.pem')], ec: [read('ec10-key.pem'), read('ec10-cert.pem')] }, CA = read('ca1-cert.pem');
const HEAD = `
const tls = require('node:tls'), { Duplex } = require('node:stream'), SETS = ${JSON.stringify(SETS)}, CA = ${JSON.stringify(CA)};
const TEXT = [Buffer.from('ask '.repeat(5)), Buffer.alloc(40000, 'answer ')];
/** \`again\`: the damaged connection is the second one, with the session of a first; \`retry\`: the server wants a group that the client has, but did not begin with. */
globalThis.play = async (o, damage) => {
  const [key, cert] = SETS[o.set], more = { key, cert, ca: CA, minVersion: o.version, maxVersion: o.version, ...(o.ciphers && { ciphers: o.ciphers }), ...(o.groups && { ecdhCurve: o.groups }) };
  o.context = tls.createSecureContext(o.retry ? { ...more, ecdhCurve: 'P-256' } : more);
  if (o.again) {
    o.session = await new Promise((done) => {
      const ends = [0, 1].map((i) => new Duplex({ read() {}, final(cb) { ends[1 - i].push(null); cb(); }, write(b, enc, cb) { ends[1 - i].push(b); setImmediate(cb); } }));
      const server = new tls.TLSSocket(ends[1], { isServer: true, secureContext: o.context }).on('error', () => {}).resume(), limits = { minVersion: o.version, maxVersion: o.version };
      let session;
      const client = tls.connect({ socket: ends[0], servername: 'agent1', rejectUnauthorized: false, ...limits }).on('session', (s) => { session = s; if (server.destroyed) return; client.end(); }).on('error', () => {}).on('close', () => { server.destroy(); done(session); }).resume();
      server.on('end', () => server.end());
    });
    if (o.session === undefined) say('no session');
  }
  await playOne(o, damage);
};
const playOne = (o, damage) => new Promise((done) => {
  const states = [], wrong = [];
  let open = 2, over = false;
  /** Two ends of a line; what goes from end i passes through damage(i, record number, record). What is written in pieces goes together, as on a socket: where Node's buffers end is not to be seen. */
  const ends = [0, 1].map((i) => new Duplex({ read() {}, final(cb) { cut(1 - i); cb(); }, destroy(e, cb) { cut(1 - i); cb(); }, write(b, enc, cb) { pass(i, b); setImmediate(cb); }, writev(list, cb) { pass(i, Buffer.concat(list.map((x) => x.chunk))); setImmediate(cb); } }));
  const cut = (i) => setImmediate(() => { if (!ends[i].destroyed && !ends[i].over) { ends[i].over = true; ends[i].push(null); } });
  const held = [Buffer.alloc(0), Buffer.alloc(0)], count = [0, 0];
  // when nothing goes on the line any more, as something was lost, it is cut
  let quiet;
  const pass = (i, b) => {
    clearTimeout(quiet); quiet = setTimeout(() => { cut(0); cut(1); quiet = setTimeout(left, 150); }, 150);
    held[i] = Buffer.concat([held[i], b]);
    while (held[i].length >= 5 && held[i].length >= 5 + held[i].readUInt16BE(3)) {
      const n = 5 + held[i].readUInt16BE(3), record = Buffer.from(held[i].subarray(0, n));
      held[i] = held[i].subarray(n);
      const out = damage(i, count[i]++, record), to = ends[1 - i];
      if (out === null) { cut(1 - i); continue; }
      if (out.length && !to.destroyed && !to.over) to.push(out);
    }
  };
  const [key, cert] = SETS[o.set], more = { minVersion: o.version, maxVersion: o.version, ...(o.ciphers && { ciphers: o.ciphers }), ...(o.groups && { ecdhCurve: o.groups }), ...(o.retry && { ecdhCurve: 'X25519:P-256' }) };
  const watch = (i, s) => {
    const state = states[i] = { got: 0, hash: true, end: false, error: '', secure: false };
    s.on(i ? 'secure' : 'secureConnect', () => { state.secure = true; s.end(TEXT[i]); });
    s.on('data', (d) => { if (!TEXT[1 - i].subarray(state.got, state.got + d.length).equals(d)) wrong.push('WRONG: other bytes came to ' + i); state.got += d.length; });
    s.on('end', () => { state.end = true; });
    s.on('error', (e) => { state.error ||= (e.code ?? e.name) + ''; if (!e.code) wrong.push('WRONG: ' + e.stack.split('\\n').slice(0, 3).join(' ')); });
    s.on('close', () => { if (--open === 0) setImmediate(finish); });
  };
  const finish = () => { if (over) return; over = true; clearTimeout(timer); clearTimeout(quiet); for (const s of states) { if (s.got > 0 && !s.secure) wrong.push('WRONG: bytes before the end of the handshake'); } done(); log.push(...new Set(wrong), ...states.map((s, i) => (i ? 'server ' : 'client ') + [s.secure, s.got, s.end, s.error].join())); };
  const left = (what = 'left open: ') => { wrong.push(what + sides.map((s) => !s.destroyed)); finish(); for (const s of [...sides, ...ends]) s.destroy(); };
  const timer = setTimeout(left, 4000, 'late: ');
  const server = new tls.TLSSocket(ends[1], { isServer: true, secureContext: o.context, requestCert: o.ask, rejectUnauthorized: false, ALPNProtocols: ['a', 'b'] });
  const sides = [undefined, server];
  watch(1, server);
  sides[0] = tls.connect({ socket: ends[0], servername: 'agent1', rejectUnauthorized: false, ALPNProtocols: ['b', 'c'], session: o.session, ...(o.ask && { key, cert }), ...more });
  watch(0, sides[0]);
});
/** Where a text of tests begins again: errors nobody listens for are findings. */
process.on('uncaughtException', (e) => { say('WRONG: uncaught', e); });
`;

function damage(r) {
  const i = r.int(2), n = r.chance(0.8) ? r.int(4) : r.int(9), at = r.chance(0.35) ? r.int(12) : r.int(400), size = 1 + r.int(4);
  const change = r.of([
    () => `b[${at} % b.length] ^= ${1 << r.int(8)}; return b;`, () => `const at = ${at} % b.length, v = ${r.of([0, 1, 127, 128, 255])}; b[at] = b[at] === v ? v ^ 1 : v; return b;`, () => `b[b.length - 1 - ${r.int(40)} % b.length] ^= ${1 << r.int(8)}; return b;`,
    () => 'return Buffer.alloc(0);', () => 'return Buffer.concat([b, b]);', () => `return b.subarray(0, ${at} % b.length);`, () => 'return null;', () => `last = b; hold = 1; return Buffer.alloc(0);`,
    // pieces lost and put in, with the length of the record as it should be then, or not
    () => `b = Buffer.concat([b.subarray(0, 5 + ${at} % (b.length - 4)), b.subarray(5 + ${at} % (b.length - 4) + ${size})]); ${r.chance(0.8) ? 'b.writeUInt16BE(b.length - 5, 3); ' : ''}return b;`,
    () => `b = Buffer.concat([b.subarray(0, 5 + ${at} % (b.length - 4)), Buffer.from([${Array.from({ length: size }, () => r.of([0, 1, 255, r.int(256)]))}]), b.subarray(5 + ${at} % (b.length - 4))]); ${r.chance(0.8) ? 'b.writeUInt16BE(b.length - 5, 3); ' : ''}return b;`,
    // one record as several
    () => `const k = 1 + ${at} % Math.max(1, b.length - 6), a = Buffer.concat([b.subarray(0, 5 + k)]), z = Buffer.concat([b.subarray(0, 5), b.subarray(5 + k)]); a.writeUInt16BE(k, 3); z.writeUInt16BE(z.length - 5, 3); return Buffer.concat([a, z]);`,
    () => `const extra = Buffer.from([${r.of([20, 21, 22, 23, 24, 99])}, 3, ${r.of([1, 3, 4])}, 0, ${r.of([0, 1, 2, 4])}, ${r.of(['1', '2, 40', '1, 0', '0, 0, 0, 0', '14, 0, 0, 0'])}]); return Buffer.concat([extra, b]);`,
    () => `b.writeUInt16BE(${r.of([0, 1, 16384, 16640, 16641, 18432, 65535])}, 3); return b;`,
  ])();
  return `let last, hold = 0; const f = (i, n, b) => { if (i === ${i} && n === ${n}) { ${change} } if (i === ${i} && hold) { hold = 0; return Buffer.concat([b, last]); } return b; };`;
}
/** The errors of client and server. */
const both = (t) => ['client', 'server'].map((side) => new RegExp(`${side} \\w+,\\d+,\\w+,(\\w*)`).exec(t)?.[1] ?? '');
/** Node refuses the connection, and bode has nothing against it: never on purpose, and never chance. */
const serious = (a, b) => both(a).some(Boolean) && !both(b).some(Boolean);
/** What stays different, and why. */
function stays(source, a, b) {
  const octets = (t) => t.replace(/ERR_SSL_(FIRST_OCTET_INVALID|LAST_OCTET_INVALID|SLEN_RECOVERY_FAILED|SALT_LENGTH_RECOVERY_FAILED|INVALID_PADDING|DATA_TOO_LARGE_FOR_MODULUS|BAD_SIGNATURE)/g, 'RSA');
  if (octets(a) === octets(b)) return 'what is wrong first in a damaged RSA signature is up to chance';
  const [ca, sa] = both(a), [cb, sb] = both(b);
  const asn1 = /^ERR_SSL_(ASN1_LIB|WRONG_TAG|TOO_LONG|HEADER_TOO_LONG|TYPE_NOT_PRIMITIVE|TYPE_NOT_CONSTRUCTED|SEQUENCE_NOT_CONSTRUCTED|NOT_ENOUGH_DATA|UNEXPECTED_EOC|\w*LENGTH_MISMATCH|FIELD_MISSING|BAD_OBJECT_HEADER|\w+_PADDING|ILLEGAL_\w+|INVALID_\w+|\w+_IS_WRONG_LENGTH|MSTRING_\w+|UNSUPPORTED_\w+)$/;
  if ((cb === 'ERR_SSL_ASN1_LIB' && asn1.test(ca) && sa === sb) || (sb === 'ERR_SSL_ASN1_LIB' && asn1.test(sa) && ca === cb)) return 'OpenSSL says what its reader of ASN.1 stumbled over in a certificate';
  if (/^ERR_SSL_(WRONG_TAG|TOO_LONG|HEADER_TOO_LONG|TYPE_NOT_PRIMITIVE|NOT_ENOUGH_DATA|SEQUENCE_LENGTH_MISMATCH|INVALID_(UTF8STRING|BMPSTRING_LENGTH|UNIVERSALSTRING_LENGTH))$/.test(ca) && (sa === sb || /^(ERR_SSL_(PROVIDER_SIGNATURE_FAILURE|BAD_SIGNATURE|DIGEST_CHECK_FAILED))?$/.test(sb))) return 'the names of authorities in a CertificateRequest are not read, as nobody can ask for them: the error is that of what follows';
  if (ca === 'ERR_SSL_INVALID_PUBLIC_KEY' && cb === 'ERR_SSL_WRONG_CURVE' && /TLSv1.2/.test(source)) return 'the damage made a group of TLS 1.3 alone (ffdhe3072) out of a curve: OpenSSL reads the key all the same, and refuses that';
  if (cb === 'ERR_SSL_TLS_INVALID_ECPOINTFORMAT_LIST') return 'a client ends the connection when the uncompressed form is not in the list (RFC 8422, section 5.2); OpenSSL only looks where a program has set forms of its own';
  if (sa === 'ERR_SSL_LENGTH_TOO_SHORT' && sb === 'ERR_SSL_UNEXPECTED_MESSAGE' && /i === 0 && n === 0/.test(source)) return 'the first byte makes the record the hello of SSL 2, which bode does not know';
  if (cb === 'ERR_SSL_UNSOLICITED_EXTENSION') return 'an extension nobody asked for ends the connection (RFC 8446, section 4.2); OpenSSL passes over those that it does not know';
  if (/^ERR_SSL_(BAD_LEGACY_VERSION|VERSION_TOO_LOW)$/.test(sa) && sa === sb) return 'the alert is in a record of a version that exists, not of the one from the damaged ClientHello';
  if (sb === 'ERR_SSL_BAD_EXTENSION' && /"retry":true/.test(source)) return 'the second ClientHello has to be the first one but for its shares (RFC 8446, section 4.1.2); OpenSSL does not compare them';
  if (/client true,.*WRONG_VERSION_NUMBER/.test(a) && cb === 'ERR_SSL_WRONG_VERSION_NUMBER') return 'a ServerHello in a record of another version ends the connection at once; OpenSSL goes on, and tells of it once the connection stands';
  return undefined;
}
await compare({
  name: 'tlsfuzz', head: HEAD, stays, serious, again: 8,
  sources: (seed, cases) => {
    const r = new Random(seed);
    return Array.from({ length: cases }, () => {
      const version = only ? `TLSv${only}` : r.of(['TLSv1.2', 'TLSv1.2', 'TLSv1.3']), set = r.of(['rsa', 'ec']);
      const ciphers = version === 'TLSv1.2' ? r.of(['', set === 'ec' ? 'ECDHE-ECDSA-AES128-GCM-SHA256' : 'ECDHE-RSA-AES128-GCM-SHA256', set === 'ec' ? 'ECDHE-ECDSA-CHACHA20-POLY1305' : 'ECDHE-RSA-CHACHA20-POLY1305', set === 'ec' ? 'ECDHE-ECDSA-AES128-SHA256' : 'ECDHE-RSA-AES256-SHA384', set === 'ec' ? '' : 'AES128-SHA256', set === 'ec' ? '' : 'AES256-GCM-SHA384']) : '';
      return `${damage(r)}\nreturn play(${JSON.stringify({ version, set, ciphers, groups: r.of(['', '', 'P-256', 'X25519', 'P-521']), ...r.of([{ ask: r.chance(0.3) }, { ask: r.chance(0.3) }, { again: true }, version === 'TLSv1.3' ? { retry: true } : {}]) })}, f);`;
    });
  },
});
