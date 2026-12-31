#!/usr/bin/env node
// Writes lib/internal/tls/root_certs.js: the certificates that Mozilla trusts for servers, which Node.js brings with it, from the list of NSS.
//
//   node tools/gen_roots.mjs [FILE]      (FILE: a certdata.txt that is here already)
//
// For a new version of Node: which NSS its list is from says the last change of tools/certdata.txt in Node's repository. The test tls_roots.js of tests/smoke
// compares the list with that of the Node in mise.toml, whose rules are followed here (tools/mk-ca-bundle.pl there): everything counts that NSS trusts to name
// servers and that was valid when Node's list was made. Mozilla's dates after which it takes no new certificates of an issuer are for browsers; Node has no
// such dates, and so there are none here.
import { X509Certificate, createHash } from 'node:crypto';
import fs from 'node:fs';

const NSS = '3.131.1', SHA256 = '3ec2b4d240dc12c747eaf450061db84af757c483bbda302f9e29ceb5d70be510';
const url = `https://hg.mozilla.org/projects/nss/raw-file/NSS_${NSS.replaceAll('.', '_')}_RTM/lib/ckfw/builtins/certdata.txt`;
const bytes = process.argv[2] ? fs.readFileSync(process.argv[2]) : Buffer.from(await (await fetch(url)).arrayBuffer());
const sum = createHash('sha256').update(bytes).digest('hex');
if (sum !== SHA256) { console.error(`the list of NSS ${NSS} should have the SHA-256 ${SHA256}, but this one has ${sum}`); process.exit(1); }

/** The objects of the list: their attributes, with bytes as Buffers. */
const objects = [];
const lines = bytes.toString('utf8').split('\n');
for (let i = lines.indexOf('BEGINDATA') + 1; i < lines.length; i++) {
  const [, name, type, value] = /^(CKA_\w+) (\w+) ?(.*)$/.exec(lines[i]) ?? [];
  if (name === undefined) continue;
  if (name === 'CKA_CLASS') objects.push({});
  let v = value;
  if (type === 'MULTILINE_OCTAL') { const b = []; while (lines[++i] !== 'END') for (const [, o] of lines[i].matchAll(/\\(\d{3})/g)) b.push(parseInt(o, 8)); v = Buffer.from(b); }
  objects.at(-1)[name] = v;
}
const idOf = (o) => `${o.CKA_ISSUER.toString('hex')} ${o.CKA_SERIAL_NUMBER.toString('hex')}`;
const trust = new Map(objects.filter((o) => o.CKA_CLASS === 'CKO_NSS_TRUST').map((o) => [idOf(o), o]));
const roots = objects.filter((o) => o.CKA_CLASS === 'CKO_CERTIFICATE' && trust.get(idOf(o))?.CKA_TRUST_SERVER_AUTH === 'CKT_NSS_TRUSTED_DELEGATOR');
const valid = roots.filter((o) => Date.parse(new X509Certificate(o.CKA_VALUE).validTo) > Date.now());
if (valid.length < 80) { console.error(`only ${valid.length} certificates: has the list another form?`); process.exit(1); }

const out = new URL('../lib/internal/tls/root_certs.js', import.meta.url);
fs.writeFileSync(out, `'use strict';
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one
// at https://mozilla.org/MPL/2.0/.
// Written by tools/gen_roots.mjs from certdata.txt of NSS ${NSS} (${url}): the certificates, in DER, that Mozilla trusts to name servers.
module.exports = [
${valid.map((o) => `  // ${o.CKA_LABEL.slice(1, -1).replace(/(?:\\x[0-9a-fA-F]{2})+/g, (s) => Buffer.from(s.replaceAll('\\x', ''), 'hex').toString())}\n  '${o.CKA_VALUE.toString('base64')}',\n`).join('')}];
`);
console.log(`${valid.length} certificates of NSS ${NSS}, ${roots.length - valid.length} are not valid any more; ${fs.statSync(out).size} bytes`);
