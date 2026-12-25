'use strict';
// What --trace-tls and enableTrace() write: each handshake message with its bytes, not taken apart as OpenSSL does.
const kNames = { __proto__: null, 0: 'HelloRequest', 1: 'ClientHello', 2: 'ServerHello', 4: 'NewSessionTicket', 8: 'EncryptedExtensions', 11: 'Certificate', 12: 'ServerKeyExchange', 13: 'CertificateRequest', 14: 'ServerHelloDone',
                 15: 'CertificateVerify', 16: 'ClientKeyExchange', 20: 'Finished', 22: 'CertificateStatus', 24: 'KeyUpdate', 25: 'CompressedCertificate' };
/** A function to be told of the messages of one connection: whether it was sent, and the message with its header. */
function tracer() {
  return (sent, message) => {
    const lines = [`${sent ? 'Sent' : 'Received'} TLS Record`, `  Content Type = Handshake (22)`, `    ${kNames[message[0]] ?? 'Unknown'}, Length=${message.length - 4}`];
    for (let at = 4; at < message.length; at += 16) lines.push(`      ${(at - 4).toString(16).padStart(4, '0')} - ${Buffer.from(message.subarray(at, at + 16)).toString('hex').replace(/..(?=.)/g, '$& ')}`);
    process._rawDebug(`${lines.join('\n')}\n`);
  };
}
module.exports = { tracer };
