'use strict';
// The debugger's end of the inspector protocol: finds the WebSocket of a program and talks JSON over it.
const { createHash, randomBytes } = require('crypto');
const { EventEmitter, once } = require('events');
const http = require('http');
const { codes: { ERR_DEBUGGER_ERROR } } = require('internal/errors');
const debuglog = require('util').debuglog('inspect');

const kGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TEXT = 1, CLOSE = 8;

/** A masked text frame, as clients have to send them. */
function encodeFrame(payload) {
  const n = payload.length, mask = randomBytes(4);
  const head = n < 126 ? Buffer.from([0x80 | TEXT, 0x80 | n]) : Buffer.alloc(n < 65536 ? 4 : 10, 0);
  if (n >= 126) {
    head[0] = 0x80 | TEXT;
    head[1] = 0x80 | (n < 65536 ? 126 : 127);
    if (n < 65536) head.writeUInt16BE(n, 2); else head.writeBigUInt64BE(BigInt(n), 2);
  }
  const body = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i++) body[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}
/** The first frame of what came: { closed, payload, size }, or undefined if it is not complete. */
function decodeFrame(data) {
  if (data.length < 2) return undefined;
  const op = data[0] & 15;
  if (data[0] & 0x40) throw new ERR_DEBUGGER_ERROR('Compressed frames not supported');
  if (!(data[0] & 0x80) || data[0] & 0x30) throw new ERR_DEBUGGER_ERROR('Only compression extension is supported');
  if (data[1] & 0x80) throw new ERR_DEBUGGER_ERROR('Masked server frame - not supported');
  if (op !== TEXT && op !== CLOSE) throw new ERR_DEBUGGER_ERROR(`Unsupported op code ${op}`);
  let length = data[1] & 0x7f, at = 2;
  if (length === 126) { if (data.length < 4) return undefined; length = data.readUInt16BE(2); at = 4; } else if (length === 127) { if (data.length < 10) return undefined; length = Number(data.readBigUInt64BE(2)); at = 10; }
  return data.length < at + length ? undefined : { closed: op === CLOSE, payload: data.subarray(at, at + length), size: at + length };
}
function unpackError({ code, message }) {
  const err = new ERR_DEBUGGER_ERROR(`${message}`);
  err.code = code;
  Error.captureStackTrace(err, unpackError);
  return err;
}

/** Emits 'close', 'debugEvent' (method, params) and each event under its own name. */
class Client extends EventEmitter {
  #chunks = []; #size = 0; #need = 2;
  constructor() { super(); this.reset(); }

  #handleChunk(chunk) {
    this.#chunks.push(chunk);
    this.#size += chunk.length;
    if (this.#size < this.#need) return;
    let data = this.#chunks.length === 1 ? chunk : Buffer.concat(this.#chunks);
    const socket = this._socket;
    // as in Node, a frame without content is only seen once more comes: the program ends the connection, or the time runs out
    for (let frame; data.length > 2 && (frame = decodeFrame(data)) !== undefined;) {
      data = data.subarray(frame.size);
      if (frame.closed) { this.reset(); return; }
      if (frame.payload.length > 0) this.#handleMessage(frame.payload.toString());
      if (this._socket !== socket) return;
    }
    this.#chunks = [data];
    this.#size = data.length;
    // a long message comes in many pieces: they are put together once
    this.#need = data.length < 10 ? data.length + 1 : (data[1] & 0x7f) === 127 ? Number(data.readBigUInt64BE(2)) + 10 : data.length + 1;
  }
  #handleMessage(text) {
    debuglog('< %s', text);
    if (text[0] !== '{' || text.at(-1) !== '}') throw new ERR_DEBUGGER_ERROR(`Payload does not look like JSON: ${text}`);
    const { id, method, params, result, error } = JSON.parse(text);
    if (id) {
      const done = this._pending.get(id);
      this._pending.delete(id);
      done?.(error, result);
    } else if (method) {
      this.emit('debugEvent', method, params);
      this.emit(method, params);
    } else throw new ERR_DEBUGGER_ERROR(`Unsupported response: ${text}`);
  }

  /** Ends the connection; calls without an answer fail. */
  reset() {
    const pending = this._pending;
    this._http?.destroy();
    this._socket?.destroy();
    this._http = this._socket = null;
    this._lastId = 0;
    this._pending = new Map();
    this.#chunks = []; this.#size = 0; this.#need = 2;
    for (const done of pending?.values() ?? []) done({ code: 'ERR_DEBUGGER_ERROR', message: 'Debugger session ended' });
  }

  callMethod(method, params) {
    return new Promise((resolve, reject) => {
      if (!this._socket) { reject(new ERR_DEBUGGER_ERROR('Use `run` to start the app again.')); return; }
      const id = ++this._lastId, text = JSON.stringify({ id, method, params });
      this._pending.set(id, (error, result) => { if (error) reject(unpackError(error)); else resolve(Object.keys(result).length > 0 ? result : undefined); });
      debuglog('> %s', text);
      this._socket.write(encodeFrame(Buffer.from(text)));
    });
  }

  async connect(port, host) {
    const [{ webSocketDebuggerUrl }] = await this.#fetchJSON({ host, port, path: '/json' });
    const { pathname, search } = new URL(webSocketDebuggerUrl);
    await this.#open({ host, port, path: `${pathname}${search}` });
  }
  #fetchJSON(target) {
    return new Promise((resolve, reject) => {
      http.get(target, (res) => {
        const chunks = [];
        res.on('error', reject);
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString();
          if (res.statusCode !== 200) { reject(new ERR_DEBUGGER_ERROR(`Unexpected ${res.statusCode}: ${body}`)); return; }
          try { resolve(JSON.parse(body)); } catch { reject(new ERR_DEBUGGER_ERROR(`Response didn't contain JSON: ${body}`)); }
        });
      }).on('error', reject);
    });
  }
  #open(target) {
    this.reset();
    const key = randomBytes(16).toString('base64');
    const req = this._http = http.request({ ...target, headers: { 'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('error', (err) => this.emit('error', err));
    req.on('response', (res) => {
      if (res.statusCode >= 400) process.stderr.write(`Unexpected HTTP code: ${res.statusCode}\n`);
      res.pipe(process.stderr);
    });
    req.on('upgrade', (res, socket, head) => {
      const answer = res.headers['sec-websocket-accept'];
      if (createHash('sha1').update(key + kGuid).digest('base64') !== answer) throw new ERR_DEBUGGER_ERROR(`WebSocket secret mismatch: ${key} did not match ${answer}`);
      this._socket = socket;
      socket.on('data', (chunk) => this.#handleChunk(chunk));
      socket.on('close', () => this.emit('close'));
      this.emit('ready');
      if (head.length > 0) this.#handleChunk(head);
    });
    const ready = once(this, 'ready');
    req.end();
    return ready;
  }
}

module.exports = Client;
