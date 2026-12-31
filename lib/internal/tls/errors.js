'use strict';
// What goes wrong in a connection: alerts, and errors with the numbers and texts of OpenSSL.
const kAlert = {
  __proto__: null, closeNotify: 0, unexpectedMessage: 10, badRecordMac: 20, recordOverflow: 22, handshakeFailure: 40, badCertificate: 42, unsupportedCertificate: 43, certificateUnknown: 46, illegalParameter: 47, unknownCa: 48,
  decodeError: 50, decryptError: 51, protocolVersion: 70, insufficientSecurity: 71, internalError: 80, inappropriateFallback: 86, userCanceled: 90, noRenegotiation: 100, missingExtension: 109, unsupportedExtension: 110,
  unrecognizedName: 112, badCertificateStatusResponse: 113, unknownPskIdentity: 115, certificateRequired: 116, noApplicationProtocol: 120,
};
/** What OpenSSL says when an alert arrives; the reason's number is 1000 more. */
const kAlertTexts = {
  __proto__: null, 10: 'ssl/tls alert unexpected message', 20: 'ssl/tls alert bad record mac', 21: 'tlsv1 alert decryption failed', 22: 'tlsv1 alert record overflow', 30: 'ssl/tls alert decompression failure',
  40: 'ssl/tls alert handshake failure', 41: 'ssl/tls alert no certificate', 42: 'ssl/tls alert bad certificate', 43: 'ssl/tls alert unsupported certificate', 44: 'ssl/tls alert certificate revoked',
  45: 'ssl/tls alert certificate expired', 46: 'ssl/tls alert certificate unknown', 47: 'ssl/tls alert illegal parameter', 48: 'tlsv1 alert unknown ca', 49: 'tlsv1 alert access denied', 50: 'tlsv1 alert decode error',
  51: 'tlsv1 alert decrypt error', 60: 'tlsv1 alert export restriction', 70: 'tlsv1 alert protocol version', 71: 'tlsv1 alert insufficient security', 80: 'tlsv1 alert internal error', 86: 'tlsv1 alert inappropriate fallback',
  90: 'tlsv1 alert user cancelled', 100: 'tlsv1 alert no renegotiation', 109: 'tlsv13 alert missing extension', 110: 'tlsv1 unsupported extension', 111: 'tlsv1 certificate unobtainable', 112: 'tlsv1 unrecognized name',
  113: 'tlsv1 bad certificate status response', 114: 'tlsv1 bad certificate hash value', 115: 'tlsv1 alert unknown psk identity', 116: 'tlsv13 alert certificate required', 120: 'tlsv1 alert no application protocol',
};

/** An error of a connection. `alert` is what the other side is told; undefined when it is told nothing. */
class SslError extends Error {
  constructor(alert, number, reason, detail = '') {
    super(`error:0A${number.toString(16).toUpperCase().padStart(6, '0')}:SSL routines::${reason}:${detail}\n`);
    Object.defineProperty(this, 'alert', { __proto__: null, value: alert });
    this.library = 'SSL routines';
    this.reason = reason;
    this.code = `ERR_SSL_${reason.replaceAll(' ', '_').toUpperCase()}`;
    Object.defineProperty(this, 'name', { __proto__: null, value: 'Error', configurable: true, writable: true });
    // errors of a connection come from no place in the program
    this.stack = `Error: ${this.message}`;
  }
}
const isKnown = (n) => kAlertTexts[n] !== undefined;
const alertReceived = (n) => new SslError(undefined, 1000 + n, kAlertTexts[n] ?? 'unknown alert type', `SSL alert number ${n}`);

/** The numbers of OpenSSL's other libraries. What one of them finds wrong first is what a program sees. */
const kLibraries = { __proto__: null, 'rsa routines': 4, 'digital envelope routines': 6, 'elliptic curve routines': 16, 'Provider routines': 57 };
function innerError(alert, library, number, reason) {
  const e = new SslError(alert, number, reason);
  e.library = library;
  e.message = `error:${(kLibraries[library] * 2 ** 23 + number).toString(16).toUpperCase().padStart(8, '0')}:${library}::${reason}:\n`;
  e.stack = `Error: ${e.message}`;
  return e;
}
/** A record that somebody has changed. The other side hears the same of all, but here OpenSSL tells what its ciphers say where these see it first: those of CCM, and of GCM before TLS 1.3. */
const badRecord = (ofCipher) => (ofCipher ? innerError(kAlert.badRecordMac, 'Provider routines', 102, 'cipher operation failed') : new SslError(kAlert.badRecordMac, 281, 'decryption failed or bad record mac'));
const unexpected = () => new SslError(kAlert.unexpectedMessage, 244, 'unexpected message');
const decodeError = () => new SslError(kAlert.decodeError, 159, 'length mismatch');
const badExtension = () => new SslError(kAlert.decodeError, 110, 'bad extension');
const tooShort = () => new SslError(kAlert.decodeError, 160, 'length too short');
const unsolicited = () => new SslError(kAlert.unsupportedExtension, 217, 'unsolicited extension');
const illegal = (number = 110, reason = 'bad extension') => new SslError(kAlert.illegalParameter, number, reason);
module.exports = { isKnown, badRecord, innerError, kAlert, SslError, alertReceived, unexpected, decodeError, badExtension, tooShort, unsolicited, illegal };
