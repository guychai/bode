'use strict';
// What dgram shares with cluster and the channels between processes.
const { UdpHandle, handleType } = require('internal/udp_handle');
const { exceptionWithHostPort, codes: { ERR_INVALID_FD_TYPE } } = require('internal/errors');

const SO_DOMAIN = 39, GETOPT = 8, SOL_SOCKET = 1;

/** A handle for a UDP socket another process sent. */
function fromDescriptor(fd) {
  const handle = new UdpHandle(sys.sock(GETOPT, fd, SOL_SOCKET, SO_DOMAIN) === 10 ? 6 : 4);
  sys.nonblock(fd, true);
  handle.open(fd);
  return handle;
}

/** A bound handle, or a negated errno. */
function _createSocketHandle(address, port, addressType, fd, flags) {
  const handle = new UdpHandle(addressType === 'udp6' ? 6 : 4);
  let err = 0;
  if (Number.isInteger(fd) && fd > 0) {
    const kind = handleType(fd);
    if (kind !== 'UDP') throw new ERR_INVALID_FD_TYPE(kind);
    err = handle.open(fd);
  } else if (port || address) err = handle.bind(address || (addressType === 'udp6' ? '::' : '0.0.0.0'), port || 0, flags);
  if (!err) return handle;
  handle.close();
  return err;
}

/** Binds through the primary, which shares the socket among the workers. */
function bindInCluster(socket, { address, port, type, fd = null, flags }, isRunning, done) {
  const cluster = require('cluster');
  cluster._getServer(socket, { address, port, addressType: type, fd, flags }, (errno, handle) => {
    if (errno) { done(exceptionWithHostPort(errno, 'bind', address, port)); return; }
    if (!isRunning()) { handle.close(); return; } // closed in the meantime
    done(null, handle);
  });
}

module.exports = { kStateSymbol: Symbol('state symbol'), fromDescriptor, _createSocketHandle, bindInCluster };
