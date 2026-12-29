'use strict';
// fetch() and WebSocket go through a dispatcher of the package undici where a program gives one, for a request
// or for all; and what fetch() sends for methods that rarely have a body.
const assert = require('assert');
const net = require('net');
const { Duplex } = require('stream');

const seen = [];
/** Answers all requests itself, in pieces, and counts how it is asked to wait. */
function mock(answer) {
  return {
    dispatch(options, handler) {
      seen.push(options);
      let paused = false, aborted = false;
      const controller = { rawHeaders: undefined, pause() { paused = true; }, resume() { paused = false; }, abort(err) { if (aborted) return; aborted = true; setImmediate(() => handler.onResponseError(controller, err)); }, get paused() { return paused; }, get aborted() { return aborted; } };
      handler.onRequestStart(controller, {});
      setImmediate(() => { if (!aborted) answer(handler, controller, options); });
      return true;
    },
  };
}
const says = (text, status = 200, headers = ['Content-Type', 'text/plain', 'Set-Cookie', 'a', 'Set-Cookie', 'b']) => mock((handler, controller) => {
  controller.rawHeaders = headers.map((h) => Buffer.from(h));
  handler.onResponseStart(controller, 100, {}, 'Continue');
  handler.onResponseStart(controller, status, {}, 'Fine');
  for (const c of text) handler.onResponseData(controller, Buffer.from(c));
  handler.onResponseEnd(controller, {});
});

async function dispatchers() {
  const r = await fetch('http://far.example/a?b#c', { dispatcher: says('hello', 201), headers: { 'X-One': '1' } });
  assert.deepStrictEqual([r.status, r.statusText, r.url, r.headers.getSetCookie(), await r.text()], [201, 'Fine', 'http://far.example/a?b', ['a', 'b'], 'hello']);
  const o = seen.pop();
  assert.deepStrictEqual([o.origin, o.path, o.method, o.body, o.headers['X-One'], o.headers.host, o.headers['sec-fetch-mode']], ['http://far.example', '/a?b', 'GET', null, '1', undefined, undefined]);

  // a body, and a request that keeps its dispatcher
  let sent = '';
  const takes = mock(async (handler, controller, { body }) => { for await (const c of body) sent += Buffer.from(c); handler.onResponseStart(controller, 204, {}, ''); handler.onResponseEnd(controller, {}); });
  const request = new Request('https://far.example/', { dispatcher: takes, method: 'POST', body: 'abc' });
  assert.strictEqual((await fetch(request.clone())).status, 204);
  assert.strictEqual(sent, 'abc');
  assert.strictEqual(seen.pop().headers['content-length'], '3');

  // redirects ask again, and errors are the cause
  let n = 0;
  const moves = mock((handler, controller, { path }) => { controller.rawHeaders = path === '/end' ? [] : ['location', '/end']; n++; handler.onResponseStart(controller, path === '/end' ? 200 : 302, {}, ''); handler.onResponseEnd(controller, {}); });
  const moved = await fetch('http://far.example/', { dispatcher: moves });
  assert.deepStrictEqual([n, moved.redirected, moved.url], [2, true, 'http://far.example/end']);
  await assert.rejects(fetch('http://far.example/', { dispatcher: mock((handler, controller) => handler.onResponseError(controller, new Error('boom'))) }), (e) => e.message === 'fetch failed' && e.cause.message === 'boom');
  await assert.rejects(fetch('http://far.example/', { dispatcher: { dispatch() { throw new Error('thrown'); } } }), (e) => e.cause.message === 'thrown');
  await assert.rejects(async () => fetch('http://far.example/', { dispatcher: null }), { name: 'AssertionError' });
  const broken = await fetch('http://far.example/', { dispatcher: mock((handler, controller) => { handler.onResponseStart(controller, 200, {}, ''); handler.onResponseData(controller, Buffer.from('x')); setImmediate(() => handler.onResponseError(controller, new Error('cut'))); }) });
  await assert.rejects(broken.text(), (e) => e.message === 'terminated' && e.cause.message === 'cut');

  // an abort reaches the dispatcher
  const stop = new AbortController();
  let last;
  const waits = { dispatch(options, handler) { last = { abort(err) { last.err = err; } }; handler.onRequestStart(last, {}); return true; } };
  const waiting = fetch('http://far.example/', { dispatcher: waits, signal: stop.signal });
  await new Promise(setImmediate);
  stop.abort(new Error('enough'));
  await assert.rejects(waiting, { message: 'enough' });
  assert.strictEqual(last.err.message, 'enough');

  // for all: fetch and WebSocket
  const kAll = Symbol.for('undici.globalDispatcher.2'), before = globalThis[kAll];
  globalThis[kAll] = says('all');
  assert.strictEqual(await (await fetch('http://far.example/')).text(), 'all');
  const wire = [];
  globalThis[kAll] = mock((handler, controller, { headers, upgrade }) => {
    assert.strictEqual(upgrade, 'websocket');
    const key = Object.entries(headers).find(([k]) => k.toLowerCase() === 'sec-websocket-key')[1];
    controller.rawHeaders = ['Upgrade', 'websocket', 'Connection', 'Upgrade', 'Sec-WebSocket-Accept', require('crypto').hash('sha1', `${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`, 'base64')];
    const socket = Object.assign(new Duplex({ read() {}, write(c, e, callback) { wire.push(c); callback(); } }), { setNoDelay() {}, setTimeout() {}, ref() {}, unref() {} });
    handler.onRequestUpgrade(controller, 101, {}, socket);
    socket.push(Buffer.from([0x81, 2, 0x68, 0x69]));
  });
  await new Promise((resolve) => { const w = new WebSocket('ws://far.example/'); w.onmessage = (m) => { assert.strictEqual(m.data, 'hi'); w.send('yo'); setImmediate(() => { assert.ok(wire.length > 0); resolve(); }); }; });
  globalThis[kAll] = before;
}

/** The heads that fetch() sends for a method without a body. */
async function heads() {
  const got = {};
  const server = net.createServer((c) => c.once('data', (d) => { const s = `${d}`; got[s.split(' ')[0]] = [/content-length: 0\r\n/i.test(s), /transfer-encoding/i.test(s)]; c.end('HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n'); }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const methods = ['GET', 'DELETE', 'REPORT', 'SEARCH', 'LOCK', 'PUT', 'POST', 'PATCH', 'QUERY', 'PROPFIND', 'PROPPATCH'];
  for (const method of methods) await (await fetch(`http://127.0.0.1:${server.address().port}/`, { method })).text();
  server.close();
  assert.deepStrictEqual(got, Object.fromEntries(methods.map((m, i) => [m, [i >= 5, false]])));
}

// a program may freeze the state of a stream, and what a test left to promises counts for its plan
function rest() {
  const { Writable } = require('stream'), w = new Writable({ write() {} });
  assert.ok(!Object.keys(w._writableState).includes('buffered'));
  w._writableState.buffered.length = 0;
  const { test } = require('node:test');
  test('planned', (t) => { t.plan(4); let p = Promise.resolve(); for (let i = 0; i < 4; i++) p = p.then(() => t.assert.ok(true)); });
}

dispatchers().then(heads).then(rest).then(() => console.log('ok'));
