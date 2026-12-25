'use strict';
// Counting the connections of one server that several processes hold.
const EventEmitter = require('events');
const { ERR_CHILD_CLOSED_BEFORE_REPLY } = require('internal/errors').codes;

/** The side that sent the connections away: asks the other process about them. */
class SocketListSend extends EventEmitter {
  constructor(child, key) {
    super();
    this.key = key; this.child = child;
    child.once('exit', () => this.emit('exit', this));
  }
  #ask(cmd, answer, swallowErrors, callback) {
    const { child, key } = this;
    const closed = () => { child.removeListener('internalMessage', reply); callback(new ERR_CHILD_CLOSED_BEFORE_REPLY()); };
    const reply = (msg) => {
      if (msg.cmd !== answer || msg.key !== key) return;
      child.removeListener('disconnect', closed);
      child.removeListener('internalMessage', reply);
      callback(null, msg);
    };
    if (!child.connected) { closed(); return; }
    child._send({ cmd, key }, undefined, swallowErrors);
    child.once('disconnect', closed);
    child.on('internalMessage', reply);
  }
  close(callback) { this.#ask('NODE_SOCKET_NOTIFY_CLOSE', 'NODE_SOCKET_ALL_CLOSED', true, callback); }
  getConnections(callback) { this.#ask('NODE_SOCKET_GET_COUNT', 'NODE_SOCKET_COUNT', false, (err, msg) => { if (err) callback(err); else callback(null, msg.count); }); }
}

/** The side that got them: answers. */
class SocketListReceive extends EventEmitter {
  constructor(child, key) {
    super();
    this.connections = 0; this.key = key; this.child = child;
    const empty = () => { if (child.connected) child._send({ cmd: 'NODE_SOCKET_ALL_CLOSED', key }, undefined, true); };
    child.on('internalMessage', (msg) => {
      if (msg.key !== key) return;
      if (msg.cmd === 'NODE_SOCKET_NOTIFY_CLOSE') { if (this.connections === 0) empty(); else this.once('empty', empty); } else if (msg.cmd === 'NODE_SOCKET_GET_COUNT' && child.connected) child._send({ cmd: 'NODE_SOCKET_COUNT', key, count: this.connections });
    });
  }
  add({ socket }) {
    this.connections++;
    socket.once('close', () => { if (--this.connections === 0) this.emit('empty', this); });
  }
}
module.exports = { SocketListSend, SocketListReceive };
