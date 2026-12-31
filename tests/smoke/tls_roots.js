// Which certificates are trusted from the start: Mozilla's, and with flags and variables of the environment others or more. tls_roots.txt is what Node prints.
'use strict';
const { execFile } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), tls = require('node:tls');
const read = (name) => fs.readFileSync(path.join(__dirname, 'certs', name), 'utf8');
const root = read('root.pem'), small = read('small.pem'), rsa = read('rsa.pem');

if (process.argv[2] === 'child') {
  const { createHash } = require('node:crypto'), say = [];
  if (process.argv[4]) tls.setDefaultCACertificates(process.argv[4] === 'none' ? [] : process.argv[4] === 'more' ? [...tls.getCACertificates(), root] : [root]);
  const lists = () => ['bundled', 'system', 'extra', 'default'].map((k) => { const l = tls.getCACertificates(k); return `${k} ${l.length} ${createHash('sha256').update(l.join('|')).digest('hex').slice(0, 8)}`; }).join(', ');
  const same = [tls.getCACertificates() === tls.getCACertificates('default'), tls.getCACertificates('bundled') === tls.rootCertificates, Object.isFrozen(tls.getCACertificates())];
  const socket = tls.connect({ port: Number(process.argv[3]), host: '127.0.0.1', servername: 'a.test', rejectUnauthorized: false }, () => {
    say.push(socket.authorized ? 'trusted' : socket.authorizationError, lists());
    if (!same.every(Boolean)) say.push(`same ${same}`);
    socket.destroy();
    console.log(say.join('\n'));
  });
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bode-roots-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true }));
  const at = (name) => path.join(dir, name), damaged = (s) => s.replace(/\n(.{20}).{8}/, '\n$1!!!!!!!!');
  const files = {
    'root.pem': root, 'junk.pem': 'none', 'empty.pem': '', 'both.pem': `words\n${small}between\n${root}`, 'bad.pem': `${small}${damaged(rsa)}${root}`,
    'cut.pem': `${root}${small.slice(0, 200)}`, 'named.pem': root.replaceAll('CERTIFICATE', 'X509 CERTIFICATE'), 'trusted.pem': root.replaceAll('CERTIFICATE', 'TRUSTED CERTIFICATE'),
    'other.pem': `${read('leaf.key')}${root}`, 'list.pem': root.replaceAll('CERTIFICATE', 'X509 CRL'),
    'folder/b': root, 'folder/a.txt': small, 'folder/c': damaged(rsa), 'folder/d': root, 'folder/.e': rsa, 'folder/inner/f': rsa,
  };
  fs.mkdirSync(at('folder/inner'), { recursive: true });
  fs.mkdirSync(at('none'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(at(name), text);
  fs.symlinkSync('../both.pem', at('folder/link'));
  fs.symlinkSync('nowhere', at('folder/lost'));

  const nothing = { SSL_CERT_FILE: at('empty.pem'), SSL_CERT_DIR: at('none') }, file = { SSL_CERT_FILE: at('root.pem'), SSL_CERT_DIR: at('none') }, folder = { SSL_CERT_FILE: at('missing'), SSL_CERT_DIR: at('folder') };
  const system = ['--use-system-ca'], openssl = ['--use-openssl-ca'], more = (name) => ({ ...nothing, NODE_EXTRA_CA_CERTS: at(name) });
  const cases = [
    ['nothing', nothing], ['a file', file], ['a file, bundled', file, ['--use-bundled-ca']], ['a file, system', file, system], ['a file, by the environment', { ...file, NODE_USE_SYSTEM_CA: '1' }],
    ['a file, by the environment, 0', { ...file, NODE_USE_SYSTEM_CA: '0' }], ['a file, the environment but not the flag', { ...file, NODE_USE_SYSTEM_CA: '1' }, ['--no-use-system-ca']],
    ['a file, by NODE_OPTIONS', { ...file, NODE_OPTIONS: '--use-system-ca' }], ['a file, openssl', file, openssl], ['a folder, system', folder, system], ['a folder, openssl', folder, openssl],
    ['no folder', { ...file, SSL_CERT_DIR: at('missing') }, system], ['empty names', { SSL_CERT_FILE: '', SSL_CERT_DIR: '' }, system], ['damaged, system', { ...file, SSL_CERT_FILE: at('bad.pem') }, system],
    ['trusted, system', { ...file, SSL_CERT_FILE: at('trusted.pem') }, system], ['trusted, openssl', { ...file, SSL_CERT_FILE: at('trusted.pem') }, openssl],
    ...['root', 'both', 'junk', 'empty', 'bad', 'cut', 'named', 'trusted', 'other', 'list', 'missing'].map((n) => [`extra ${n}`, more(`${n}.pem`)]), ['extra folder', more('folder')], ['extra, no name', more('').NODE_EXTRA_CA_CERTS && { ...nothing, NODE_EXTRA_CA_CERTS: '' }],
    ['extra and a file, system', { ...file, NODE_EXTRA_CA_CERTS: at('both.pem') }, system], ['extra and a file, openssl', { ...file, NODE_EXTRA_CA_CERTS: at('both.pem') }, openssl],
    ['given', nothing, [], 'this'], ['given, extra', more('both.pem'), [], 'this'], ['given more', nothing, [], 'more'], ['given none', more('root.pem'), [], 'none'],
  ];
  const { NODE_EXTRA_CA_CERTS, NODE_USE_SYSTEM_CA, NODE_OPTIONS, ...env } = process.env;
  const server = tls.createServer({ key: read('leaf.key'), cert: read('sha256.pem') }, (s) => s.on('error', () => {}).end()).listen(0, '127.0.0.1', async () => {
    const said = [], rest = cases.entries();
    await Promise.all([1, 2].map(async () => {
      for (const [i, [name, set, flags = [], given = '']] of rest) {
        await new Promise((done) => execFile(process.execPath, [...flags, __filename, 'child', String(server.address().port), given], { env: { ...env, ...set } }, (e, out, err) => {
          said[i] = `${name}:\n${`${err}${out}`.replaceAll(dir, 'DIR').replace(/^(?=.)/gm, '  ')}`;
          done();
        }));
      }
    }));
    process.stdout.write(said.join(''));
    server.close();
  });
}
