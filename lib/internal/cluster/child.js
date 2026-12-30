'use strict';
// node:cluster in a worker process. Servers listen through the primary: it either hands over
// a listening socket all share, or accepts connections itself and sends them here.
const EventEmitter = require('events');
const path = require('path');
const { kOwner } = require('internal/async_hooks');
const { Worker, send, receiver } = require('internal/cluster/worker');

const cluster = module.exports = new EventEmitter();
const handles = new Map(); // by the primary's key
const indexes = new Map(); // how often each address was listened on
Object.assign(cluster, { isWorker: true, isMaster: false, isPrimary: false, worker: null, Worker });
const tell = (message, callback) => send(process, message, null, callback);

cluster._setupWorker = function() {
  const worker = cluster.worker = new Worker({ id: +process.env.NODE_UNIQUE_ID | 0, process, state: 'online' });
  process.once('disconnect', () => {
    worker.emit('disconnect');
    if (!worker.exitedAfterDisconnect) process.exit(0); // the primary is gone
  });
  process.on('internalMessage', receiver(worker, (message, handle) => {
    if (message.act === 'newconn') accepted(message, handle);
    else if (message.act === 'disconnect') disconnect(worker, true);
  }));
  tell({ act: 'online' });
};

cluster._getServer = function(server, options, callback) {
  let { address } = options;
  if (options.port < 0 && typeof address === 'string') address = path.resolve(address);
  const place = [address, options.port, options.addressType, options.fd].join(':');
  let used = indexes.get(place);
  if (used === undefined) indexes.set(place, used = { next: 0, open: new Set() });
  const index = used.next++;
  used.open.add(index);
  const message = { act: 'queryServer', index, data: null, ...options, address };
  if (server._getServerData) message.data = server._getServerData();
  tell(message, (reply, handle) => {
    if (typeof server._setServerData === 'function') server._setServerData(reply.data);
    if (handle) shared(reply, handle, place, index, callback);
    else distributed(reply, place, index, callback);
  });
  server.once('listening', () => {
    if (!indexes.has(place)) return; // closed by a listener that ran before
    cluster.worker.state = 'listening';
    message.act = 'listening';
    message.port = server.address()?.port || options.port;
    tell(message);
  });
};

function forget(key, place, index) {
  tell({ act: 'close', key });
  handles.delete(key);
  const used = indexes.get(place);
  if (!used) return;
  used.open.delete(index);
  if (used.open.size === 0) indexes.delete(place);
}

/** A socket every worker listens on. */
function shared({ key, errno }, handle, place, index, callback) {
  const { close } = handle;
  handle.close = function(...args) { forget(key, place, index); handle.close = close; return Reflect.apply(close, handle, args); };
  handles.set(key, handle);
  callback(errno, handle);
}

/** Stands for a socket that the primary accepts connections on. */
function distributed({ key, errno, sockname }, place, index, callback) {
  if (errno) { callback(errno, null); return; }
  let open = true, alive = null;
  const handle = {
    listen: () => 0,
    ref() { alive ??= setInterval(() => {}, 2 ** 31 - 1); },
    unref() { clearInterval(alive); alive = null; },
    close() { if (!open) return; open = false; handle.unref(); forget(key, place, index); },
  };
  handle.ref();
  if (sockname) handle.getsockname = (out = {}) => Object.assign(out, open ? sockname : {}); // not for local sockets
  handles.set(key, handle);
  callback(0, handle);
}

function accepted({ key, seq }, connection) {
  const handle = handles.get(key);
  const server = handle?.[kOwner];
  const full = server && server.maxConnections != null && server._connections >= server.maxConnections && !server.dropMaxConnection;
  const taken = handle !== undefined && !full;
  tell({ ack: seq, accepted: taken });
  if (taken) handle.onconnection(0, connection); else connection.close();
}

function disconnect(worker, byPrimary) {
  worker.exitedAfterDisconnect = true;
  let waiting = 1;
  const done = () => {
    if (--waiting > 0) return;
    if (byPrimary) process.disconnect(); else tell({ act: 'exitedAfterDisconnect' }, () => process.disconnect());
  };
  for (const handle of [...handles.values()]) { waiting++; (handle[kOwner] ?? handle).close(done); }
  handles.clear();
  done();
}

Worker.prototype.disconnect = function() {
  if (this.state !== 'disconnecting' && this.state !== 'destroying') { this.state = 'disconnecting'; disconnect(this, false); }
  return this;
};
Worker.prototype.destroy = function() {
  if (this.state === 'destroying') return;
  this.exitedAfterDisconnect = true;
  if (!this.isConnected()) process.exit(0);
  this.state = 'destroying';
  tell({ act: 'exitedAfterDisconnect' }, () => process.disconnect());
  process.once('disconnect', () => process.exit(0));
};
