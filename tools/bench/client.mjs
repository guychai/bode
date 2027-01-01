// A small client of HTTP for servers.mjs and memory.mjs: it costs little itself, so that what is measured is the server.
import net from 'node:net';

/** What servers_app.js answers, by the first part of the path. */
export const KINDS = ['hello', 'head', 'json', 'parts', 'page', 'file', 'proxy', 'fetch', 'express', 'fastify'];
const HEAD = 'Host: localhost\r\nUser-Agent: Mozilla/5.0 (X11; Linux x86_64) bench\r\nAccept: text/html,application/json;q=0.9,*/*;q=0.8\r\nAccept-Encoding: gzip, deflate\r\nAccept-Language: en\r\nConnection: keep-alive\r\n';
/** Requests, with more lines for the head if there are any. */
export const post = (url, body, more = '', type = 'application/json', method = 'POST') => `${method} ${url} HTTP/1.1\r\n${HEAD}${more}Content-Type: ${type}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
export const get = (url, more = '') => `GET ${url} HTTP/1.1\r\n${HEAD}${more}\r\n`;
/** The requests that are more than a path. */
export const REQUESTS = { json: post('/json', '{"from":"bench","list":[1,2,3],"deep":{"a":"b"}}'), express: get('/express/users/42?q=1'), fastify: get('/fastify/users/42?q=1') };

/** How long an answer is, 0 if that is not known yet, or -1 if it is not whole and only its end will tell. */
function lengthOf(b) {
  const at = b.indexOf('\r\n\r\n');
  if (at < 0) return 0;
  const m = /\r\ncontent-length: (\d+)/i.exec(b.toString('latin1', 0, at));
  if (m !== null) return at + 4 + Number(m[1]);
  return b.length >= 5 && b.toString('latin1', b.length - 5) === '0\r\n\r\n' ? b.length : -1;
}
export class Client {
  constructor(port) { this.socket = net.connect(port, '127.0.0.1').setNoDelay(true); this.had = []; this.size = 0; this.need = 0; this.socket.on('data', (d) => this.take(d)); this.socket.on('error', (e) => this.end(e)); this.socket.on('close', () => this.end(new Error('the server closed a connection'))); }
  /** Also between two requests: the next one would wait for ever. */
  end(e) { this.ended ??= e; this.fail?.(e); }
  take(d) {
    this.had.push(d); this.size += d.length;
    if (this.size < this.need) return;
    const b = this.had.length === 1 ? d : Buffer.concat(this.had), length = lengthOf(b);
    if (length <= 0 || length > b.length) { this.had = [b]; this.need = Math.max(length, 0); return; }
    this.had = []; this.size = 0;
    // 200 and the like, and 303
    if (b[9] !== 50 && b[9] !== 51) { this.fail(new Error(b.toString('latin1', 0, 200))); return; }
    this.done(b);
  }
  ask(text) { return new Promise((done, fail) => { this.done = done; this.fail = fail; this.need = 0; if (this.ended) fail(this.ended); else this.socket.write(text); }); }
}
