// A small client of HTTP for servers.mjs and memory.mjs: it costs little itself, so that what is measured is the server.
import net from 'node:net';

/** What servers_app.js answers, by the first part of the path. */
export const KINDS = ['hello', 'head', 'json', 'parts', 'page', 'file', 'proxy', 'fetch', 'express', 'fastify'];
const HEAD = 'Host: localhost\r\nUser-Agent: Mozilla/5.0 (X11; Linux x86_64) bench\r\nAccept: text/html,application/json;q=0.9,*/*;q=0.8\r\nAccept-Encoding: gzip, deflate\r\nAccept-Language: en\r\nConnection: keep-alive\r\n';
const post = (url, body) => `POST ${url} HTTP/1.1\r\n${HEAD}Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
export const get = (url) => `GET ${url} HTTP/1.1\r\n${HEAD}\r\n`;
/** The requests that are more than a path. */
export const REQUESTS = { json: post('/json', '{"from":"bench","list":[1,2,3],"deep":{"a":"b"}}'), express: get('/express/users/42?q=1'), fastify: get('/fastify/users/42?q=1') };

/** Where an answer ends, or -1 if it is not whole. */
function endOf(b) {
  const at = b.indexOf('\r\n\r\n');
  if (at < 0) return -1;
  const m = /\r\ncontent-length: (\d+)/i.exec(b.toString('latin1', 0, at));
  if (m !== null) { const end = at + 4 + Number(m[1]); return b.length >= end ? end : -1; }
  return b.length >= 5 && b.toString('latin1', b.length - 5) === '0\r\n\r\n' ? b.length : -1;
}
export class Client {
  constructor(port) { this.socket = net.connect(port, '127.0.0.1').setNoDelay(true); this.had = []; this.size = 0; this.need = 0; this.socket.on('data', (d) => this.take(d)); this.socket.on('error', (e) => this.fail?.(e)); this.socket.on('close', () => this.fail?.(new Error('the server closed a connection'))); }
  take(d) {
    this.had.push(d); this.size += d.length;
    if (this.size < this.need) return;
    const b = this.had.length === 1 ? d : Buffer.concat(this.had), end = endOf(b);
    if (end < 0) { this.had = [b]; return; }
    this.had = []; this.size = 0; this.need = end; // the next is as long, more or less
    if (!b.subarray(0, 12).equals(OK)) { this.fail(new Error(b.toString('latin1', 0, 200))); return; }
    this.done(b);
  }
  ask(text) { return new Promise((done, fail) => { this.done = done; this.fail = fail; this.need = 0; this.socket.write(text); }); }
}
const OK = Buffer.from('HTTP/1.1 200');
