'use strict';
// The certificates trusted from the start: those of the system, and of NODE_EXTRA_CA_CERTS. bode has no list of its own.
const fs = require('fs'), own = require('internal/own_files');
const { readDer, pemBlocks, toPem } = require('internal/crypto/der');
const { Cert, canonical } = require('internal/crypto/x509');
const { cryptoError, osslError } = require('internal/crypto/util');
const { getOption } = require('internal/options');

/** Where systems keep them, the first that is there is taken. */
const kFiles = ['/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/ca-bundle.pem', '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem', '/etc/ssl/cert.pem', '/usr/local/share/certs/ca-root-nss.crt'];
const kLabels = ['CERTIFICATE', 'X509 CERTIFICATE', 'TRUSTED CERTIFICATE'];
/** Certificates in DER, by where they come from; what cannot be read is left out. */
const ders = (data) => [...pemBlocks(data, kLabels)].map((b) => b.der);

// These places are not the program's choice, so --permission is not asked, as in Node: except for one that the program itself put into the environment. (Node
// reads that, too. But the program could then look for certificates wherever it likes.)
const guarded = { read: (path) => fs.readFileSync(path), list: (path) => fs.readdirSync(path) };
const by = (name, value) => (own.isFromStart(name, value) ? own : guarded);
function fromFile(path, files = own) { try { return ders(files.read(path)); } catch { return undefined; } }
function fromFolder(path, files = own) {
  const r = [];
  let names;
  try { names = files.list(path).sort(); } catch { return r; }
  // hashed names lead to the same files as others: each certificate is taken once
  for (const n of names) if (/\.(pem|crt|cer|\d+)$/.test(n)) r.push(...fromFile(`${path}/${n}`, files) ?? []);
  return unique(r);
}
const unique = (list) => [...new Map(list.map((d) => [d.toString('latin1'), d])).values()];

const forgets = [];
const once = (f) => { let r, done = false; forgets.push(() => { r = undefined; done = false; }); return () => { if (!done) { r = f(); done = true; } return r; }; };
const system = once(() => {
  const { SSL_CERT_FILE: file, SSL_CERT_DIR: folder } = process.env;
  if (file || folder) {
    return unique([...(file ? fromFile(file, by('SSL_CERT_FILE', file)) ?? [] : []), ...(folder ? folder.split(':').flatMap((f) => fromFolder(f, by('SSL_CERT_DIR', folder))) : [])]);
  }
  for (const f of kFiles) { const r = fromFile(f); if (r?.length) return r; }
  return fromFolder('/etc/ssl/certs');
});
/** The file as it was named when the program started: changes to the environment later have no effect. */
let extraFile = process.env.NODE_EXTRA_CA_CERTS;
const extra = once(() => {
  if (!extraFile) return [];
  let data;
  try { data = by('NODE_EXTRA_CA_CERTS', extraFile).read(extraFile); } catch (e) {
    process.emitWarning(`Ignoring extra certs from \`${extraFile}\`, load failed: ${e.code === 'ENOENT' ? 'error:80000002:system library::No such file or directory' : `error:80000000:system library::${e.message}`}`);
    return [];
  }
  const r = ders(data);
  if (r.length === 0) process.emitWarning(`Ignoring extra certs from \`${extraFile}\`, load failed: error:0480006C:PEM routines::no start line`);
  return r;
});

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
    if (this.byName === undefined) { this.byName = new Map(); this.ders.forEach((_, i) => { const c = this.read(i); if (c !== undefined) push(this.byName, canonical(c.subject), i); }); }
    return (this.byName.get(canonical(name)) ?? []).map((i) => this.read(i));
  }
}
const push = (map, k, v) => { if (map.has(k)) map.get(k).push(v); else map.set(k, [v]); };
function subjectOf(der) { try { const f = readDer(der).seq(3)[0].seq(6, 10); return f[f[0].tag === 0xa0 ? 5 : 4].raw.latin1Slice(); } catch { return undefined; } }

let given;
const defaults = () => given ?? unique([...system(), ...extra()]);
let store;
const rootStore = () => (store ??= new Store(defaults()));
/** What tls.setDefaultCACertificates() puts in the place of all. */
function setDefaults(certs) {
  const list = [];
  for (const c of certs) {
    const data = typeof c === 'string' ? Buffer.from(c) : Buffer.from(c.buffer, c.byteOffset, c.byteLength), found = ders(data);
    if (found.length === 0) throw cryptoError('OPERATION_FAILED', 'No valid certificates found in the provided array');
    try { for (const d of found) { new Cert(d, true); list.push(d); } } catch { throw osslError('PEM', 0x8000d, 'ASN1 lib'); }
  }
  given = unique(list);
  store = undefined;
}
const pem = (list) => list.map((d) => toPem('CERTIFICATE', d));
const usesSystem = () => getOption('--use-system-ca') ?? process.env.NODE_USE_SYSTEM_CA === '1';
const lists = { __proto__: null, bundled: once(() => Object.freeze(pem(system()).map((s) => s.trimEnd()))), system: once(() => Object.freeze(pem(system()))), extra: once(() => Object.freeze(pem(extra()))) };
let shown, shownFor;
function getCertificates(type) {
  if (type !== 'default') return lists[type]?.();
  if (shown === undefined || shownFor !== given) {
    const strings = given !== undefined ? pem(given) : [...(getOption('--use-openssl-ca') ? [] : lists.bundled()), ...(usesSystem() ? lists.system() : []), ...lists.extra()];
    shown = Object.freeze(strings);
    shownFor = given;
  }
  return shown;
}
/** So that a warning about NODE_EXTRA_CA_CERTS comes when the first context is made. */
const checkExtra = () => { if (extraFile) extra(); };
// another machine trusts others; what the program has set itself stays
require('internal/moment').holds({ forget() { for (const f of forgets) f(); extraFile = shown = store = undefined; }, renew() { extraFile = process.env.NODE_EXTRA_CA_CERTS; } });
module.exports = { usesSystem, checkExtra, rootStore, setDefaults, getCertificates, Store };
