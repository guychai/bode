'use strict';
// The certificates trusted from the start: Mozilla's, which come with bode (root_certs.js), with --use-system-ca also those of the system, with --use-openssl-ca those
// where OpenSSL looks instead; and always those of NODE_EXTRA_CA_CERTS. The rules, and what is said of files that cannot be read, are those of Node's
// src/crypto/crypto_context.cc.
const fs = require('fs'), own = require('internal/own_files');
const { safeEnv } = require('internal/safe_env');
const { readDer, pemBlocks, toPem } = require('internal/crypto/der');
const { Cert, canonical } = require('internal/crypto/x509');
const { cryptoError, osslError } = require('internal/crypto/util');
const { getOption } = require('internal/options');

// Where OpenSSL looks when it was built for /etc/ssl. In the folder of most systems is one file with all, too.
const kFile = '/etc/ssl/cert.pem', kFolder = '/etc/ssl/certs';
const kLabels = ['CERTIFICATE', 'X509 CERTIFICATE'];
/** The certificates of a text up to the first damaged one, in DER, and what is wrong with that. */
function certificatesIn(data, labels = kLabels) {
  const list = [], blocks = pemBlocks(data, labels);
  for (;;) {
    const { done, value } = blocks.next();
    if (done) return { list, error: value && `error:048000${value[0].toString(16)}:PEM routines::${value[1]}` };
    try { list.push(new Cert(value.der, true).raw); } catch { return { list, error: 'error:0488000D:PEM routines::ASN1 lib' }; }
  }
}

// These places are not the program's choice, so --permission is not asked, as in Node: except for one that the program itself put into the environment. (Node
// reads that, too. But the program could then look for certificates wherever it likes.)
const guarded = { read: (path) => fs.readFileSync(path), list: (path) => fs.readdirSync(path) };
const by = (name, value) => (own.isFromStart(name, value) ? own : guarded);
function fromFile(path, files, labels) { try { return certificatesIn(files.read(path), labels).list; } catch { return []; } }
/** The places to look in: the variables of the environment, or else OpenSSL's own. */
function places() {
  const file = safeEnv('SSL_CERT_FILE'), folder = safeEnv('SSL_CERT_DIR');
  return [file ?? kFile, file === undefined ? own : by('SSL_CERT_FILE', file), folder ?? kFolder, folder === undefined ? own : by('SSL_CERT_DIR', folder)];
}

const forgets = [];
const once = (f) => { let r, done = false; forgets.push(() => { r = undefined; done = false; }); return () => { if (!done) { r = f(); done = true; } return r; }; };
const bundled = () => require('internal/tls/root_certs').map((s) => Buffer.from(s, 'base64'));
/** All that is in the file and in the files of the folder, as often as it is there. */
const system = once(() => {
  const [file, files, folder, folders] = places(), found = file === '' ? [] : fromFile(file, files);
  if (folder === '') return found;
  let names;
  try { names = folders.list(folder).sort(); } catch {
    process._rawDebug(`Cannot open directory ${folder} to load OpenSSL certificates.`);
    return found;
  }
  for (const name of names) found.push(...fromFile(`${folder}/${name}`, folders));
  return found;
});
/** What OpenSSL itself finds: in folders it looks for names that are made of the subject. */
function ofOpenssl() {
  const [file, files, folder, folders] = places(), labels = [...kLabels, 'TRUSTED CERTIFICATE'], found = file === '' ? [] : fromFile(file, files, labels);
  for (const f of folder.split(':')) {
    let names = [];
    try { if (f !== '') names = folders.list(f); } catch { /* such a folder has none */ }
    for (const name of names) if (/^[0-9a-f]{8}\.\d+$/.test(name)) found.push(...fromFile(`${f}/${name}`, folders, labels));
  }
  return found;
}
/** The file as it was named when the program started: changes to the environment later have no effect. */
let extraFile = safeEnv('NODE_EXTRA_CA_CERTS');
const extra = once(() => {
  if (!extraFile) return [];
  let r;
  try { r = certificatesIn(by('NODE_EXTRA_CA_CERTS', extraFile).read(extraFile)); } catch (e) {
    if (e.code === 'EISDIR') return []; // a folder can be opened, and has nothing
    const why = (e.errno ? require('util').getSystemErrorMessage(e.errno) : undefined) ?? e.message;
    r = { list: [], error: `error:${(0x80000000 + Math.abs(e.errno ?? 0)).toString(16).toUpperCase()}:system library::${why[0].toUpperCase()}${why.slice(1)}` };
  }
  if (r.error !== undefined) process._rawDebug(`Warning: Ignoring extra certs from \`${extraFile}\`, load failed: ${r.error}`);
  return r.list;
});
const usesSystem = () => getOption('--use-system-ca') ?? safeEnv('NODE_USE_SYSTEM_CA') === '1';

/** Certificates to look things up in. Each is only read whole when its subject is asked for. */
class Store {
  constructor(list) { this.ders = list; this.bySubject = undefined; this.byName = undefined; }
  read(i) { try { return (this.certs ??= [])[i] ??= new Cert(this.ders[i], false); } catch { return undefined; } }
  /** Those whose subject is `name`, given as it stands in the certificate and as readName() has it. */
  find(raw, name) {
    if (this.bySubject === undefined) { this.bySubject = new Map(); this.ders.forEach((d, i) => { const k = subjectOf(d); if (k !== undefined) push(this.bySubject, k, i); }); }
    const hit = this.bySubject.get(raw.latin1Slice());
    if (hit !== undefined) return hit.map((i) => this.read(i)).filter((c) => c !== undefined);
    // spelled in another way, perhaps
    if (this.byName === undefined) { this.byName = new Map(); this.ders.forEach((_, i) => { const c = this.read(i); if (c !== undefined) push(this.byName, c.subjectText, i); }); }
    return (this.byName.get(canonical(name)) ?? []).map((i) => this.read(i));
  }
}
const push = (map, k, v) => { if (map.has(k)) map.get(k).push(v); else map.set(k, [v]); };
function subjectOf(der) { try { const f = readDer(der).seq(3)[0].seq(6, 10); return f[f[0].tag === 0xa0 ? 5 : 4].raw.latin1Slice(); } catch { return undefined; } }

let given;
const unique = (list) => [...new Map(list.map((d) => [d.toString('latin1'), d])).values()];
const defaults = () => given ?? unique([...(getOption('--use-openssl-ca') ? ofOpenssl() : [...bundled(), ...(usesSystem() ? system() : [])]), ...extra()]);
let store;
const rootStore = () => (store ??= new Store(defaults()));
/** What tls.setDefaultCACertificates() puts in the place of all. */
function setDefaults(certs) {
  const list = [], { createHash } = require('crypto');
  for (const c of certs) {
    const data = typeof c === 'string' ? Buffer.from(c) : Buffer.from(c.buffer, c.byteOffset, c.byteLength), found = [...pemBlocks(data, kLabels)].map((b) => b.der);
    if (found.length === 0) throw cryptoError('OPERATION_FAILED', 'No valid certificates found in the provided array');
    try { for (const d of found) { new Cert(d, true); list.push(d); } } catch { throw osslError('PEM', 0x8000d, 'ASN1 lib'); }
  }
  // in the order of OpenSSL's X509_cmp(), as Node gives them back
  given = unique(list).map((d) => [createHash('sha1').update(d).digest(), d]).sort((a, b) => Buffer.compare(a[0], b[0])).map((e) => e[1]);
  store = undefined;
}
const pem = (list) => list.map((d) => toPem('CERTIFICATE', d));
/** As they stand in Node's list, with lines of 72 characters. */
const bundledPem = once(() => Object.freeze(require('internal/tls/root_certs').map((b) => `-----BEGIN CERTIFICATE-----\n${b.replace(/.{72}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----`)));
const lists = { __proto__: null, bundled: bundledPem, system: once(() => Object.freeze(pem(system()))), extra: once(() => Object.freeze(pem(extra()))) };
let shown, shownFor;
function getCertificates(type) {
  if (type !== 'default') return lists[type]?.();
  if (shown === undefined || shownFor !== given) {
    const strings = given !== undefined ? pem(given) : [...(getOption('--use-openssl-ca') ? [] : lists.bundled()), ...(usesSystem() ? lists.system() : []), ...(safeEnv('NODE_EXTRA_CA_CERTS') ? lists.extra() : [])];
    shown = Object.freeze(strings);
    shownFor = given;
  }
  return shown;
}
/** So that a warning about NODE_EXTRA_CA_CERTS comes when the first context is made. */
const checkExtra = () => { if (extraFile) extra(); };
// another machine trusts others; what the program has set itself stays
require('internal/moment').holds({ forget() { for (const f of forgets) f(); extraFile = shown = store = undefined; }, renew() { extraFile = safeEnv('NODE_EXTRA_CA_CERTS'); } });
module.exports = { usesSystem, checkExtra, rootStore, setDefaults, getCertificates, Store };
