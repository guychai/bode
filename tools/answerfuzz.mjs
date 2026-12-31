#!/usr/bin/env node
// Differential fuzzing of the clients of HTTP/1.1 against Node: `fetch` and `http.request` with an agent that keeps connections ask a server for one thing after the other,
// and that server answers as a hostile or a broken one would: too much, too little, twice, too early, with lengths that lie, in pieces, or it goes away. What each request
// gets, on which connection, and what the server saw must be the same as with Node. Above all no request may get what is not meant for it: `WRONG` is what was behind an
// answer in the same packet, which nobody may ever get. (`MIXED` is what came a moment later. Whether that finds another request there is a matter of chance, in Node too.)
//
//   node tools/answerfuzz.mjs [--client fetch|http] and the options of tools/fuzz_cases.mjs
import { Random, compare, option } from './fuzz_cases.mjs';

const client = option('--client', '');
const HEAD = `
const net = require('node:net'), http = require('node:http');
const sleep = (ms) => new Promise((done) => (ms ? setTimeout(done, ms) : setImmediate(done)));
/** Answers: for each request that arrives, its number tells what to write. A piece is a text in latin1, a number (ms to wait) or 'END', 'KILL', 'RESET'. */
globalThis.play = async (kind, plan, early, asks, together) => {
  const seen = [], results = [], sockets = new Set(); let connections = 0;
  const server = net.createServer(async (s) => {
    const mine = connections++; let text = '', busy = Promise.resolve();
    sockets.add(s); s.on('error', () => {}); s.setNoDelay(true); s.on('close', () => sockets.delete(s));
    const write = async (pieces) => { for (const p of pieces) { if (s.destroyed) return; if (typeof p === 'number') await sleep(p); else if (p === 'END') s.end(); else if (p === 'KILL') s.destroy(); else if (p === 'RESET') s.resetAndDestroy(); else s.write(p, 'latin1'); } };
    if (early[mine]) write(early[mine]);
    s.on('data', (d) => {
      text += d.toString('latin1');
      for (;;) {
        const m = /^([A-Z]+) \\/(\\d+)[^]*?\\r\\n\\r\\n/.exec(text);
        if (!m) { if (/\\r\\n\\r\\n/.test(text) && !/^[A-Z]+ /.test(text)) text = ''; break; }
        const n = Number(m[2]), length = /\\r\\ncontent-length: (\\d+)/i.exec(m[0]), coded = /\\r\\ntransfer-encoding: chunked/i.test(m[0]);
        const answer = () => { seen.push(m[1] + n + '@' + mine); busy = busy.then(() => write(plan[n] ?? ['HTTP/1.1 500 none\\r\\ncontent-length: 0\\r\\n\\r\\n'])); };
        let end = m[0].length;
        if (length) end += Number(length[1]); else if (coded) { const at = text.indexOf('0\\r\\n\\r\\n', end); end = at < 0 ? Infinity : at + 5; }
        if (text.length < end) { if (!s.told && plan[n]?.hasty) { s.told = true; answer(); } break; }
        text = text.slice(end);
        if (s.told) s.told = false; else answer();
      }
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), base = 'http://127.0.0.1:' + port;
  const why = (e) => { const c = e?.cause ?? e; return (e?.name ?? typeof e) + ':' + (c === e ? '' : c?.name + ':') + (c?.code ?? '') + '<' + String(c?.message).replaceAll(String(port), 'PORT').slice(0, 90) + '>'; };
  const slow = (body, ms) => (async function* () { for (const c of body) { await sleep(ms); yield Buffer.from(c); } })();
  const own = (n, res, tag, body) => (tag === 'SURE' || /SURE/.test(res.statusText ?? res.statusMessage) || /^SURE/.test(body)) ? ' WRONG' : (tag !== null && tag !== undefined && String(tag) !== String(n)) || /EVIL/.test(body) || (/#(\\d+)#/.exec(body)?.[1] ?? String(n)) !== String(n) ? ' MIXED' : '';
  const agent = new http.Agent({ keepAlive: true, maxSockets: kind.sockets, scheduling: kind.scheduling });
  const ask = async (n, a) => {
    if (a.wait >= 0) await sleep(a.wait);
    let out = '';
    try {
      if (kind.name === 'fetch') {
        const stop = a.abort >= 0 ? new AbortController() : null;
        if (stop) setTimeout(() => stop.abort(), a.abort);
        const body = a.body === null ? undefined : a.slow >= 0 ? slow(a.body, a.slow) : a.body.join('');
        const res = await fetch(base + '/' + n, { method: a.method, body, duplex: 'half', signal: stop?.signal, headers: { 'x-n': String(n) }, redirect: 'manual' });
        out = res.status + ' ' + res.statusText + ' ' + res.headers.get('x-tag');
        const tag = res.headers.get('x-tag');
        if (a.read === 'none') { out += own(n, res, tag, ''); return; }
        if (a.read === 'cancel') { await res.body?.cancel(); out += ' cancelled' + own(n, res, tag, ''); return; }
        let got = '';
        try { if (a.read === 'late') await sleep(15); if (res.body) for await (const c of res.body) got += Buffer.from(c).toString('latin1'); } catch (e) { out += ' body ' + why(e); }
        out += ' ' + JSON.stringify(got.slice(0, 80)) + got.length + own(n, res, tag, got);
      } else {
        await new Promise((done) => {
          const req = http.request(base + '/' + n, { method: a.method, agent, insecureHTTPParser: kind.loose, headers: { 'x-n': n, ...(a.body && a.slow < 0 ? { 'content-length': Buffer.byteLength(a.body.join('')) } : {}) } });
          const stop = a.abort >= 0 ? setTimeout(() => req.destroy(), a.abort) : 0;
          req.on('information', (i) => { out += '(' + i.statusCode + ')'; }).on('upgrade', (res, s) => { out += ' upgrade ' + res.statusCode; s.destroy(); done(); });
          req.on('error', (e) => { out += ' error ' + why(e); }).on('close', () => { clearTimeout(stop); done(); });
          setTimeout(done, 400).unref();
          req.on('response', (res) => {
            const tag = res.headers['x-tag']; let got = '';
            out += res.statusCode + ' ' + res.statusMessage + ' ' + tag;
            if (a.read === 'cancel') { res.destroy(); return; }
            if (a.read === 'late') { res.pause(); setTimeout(() => res.resume(), 15); }
            res.on('error', (e) => { out += ' body ' + why(e); }).on('data', (c) => { got += c.toString('latin1'); }).on('close', () => { out += ' ' + JSON.stringify(got.slice(0, 80)) + got.length + (res.complete ? '' : ' incomplete') + own(n, res, tag, got); });
          });
          if (a.body === null) req.end(); else if (a.slow < 0) req.end(a.body.join('')); else (async () => { for await (const c of slow(a.body, a.slow)) { if (req.destroyed) return; req.write(c); } req.end(); })();
        });
      }
    } catch (e) { out += ' error ' + why(e); } finally { results[n] ??= out; }
  };
  const limit = (p) => Promise.race([p, sleep(700)]);
  if (together) await Promise.all(asks.map((a, n) => limit(ask(n, a)))); else for (let n = 0; n < asks.length; n++) await limit(ask(n, asks[n]));
  agent.destroy(); server.close(); for (const s of sockets) s.destroy();
  await sleep(5);
  for (let n = 0; n < asks.length; n++) log.push(n + ': ' + (results[n] ?? 'nothing'));
  // (which of its connections fetch takes is a matter of moments)
  log.push('server: ' + (kind.name === 'fetch' ? seen.map((t) => t.replace(/@.*/, '')).sort() : [...seen, 'of ' + connections]).join(' '));
};
`;

const evil = 'HTTP/1.1 200 EVIL\r\nx-tag: EVIL\r\ncontent-length: 4\r\n\r\nEVIL';
/** What the server writes for request n. */
function answer(r, n, method, tame) {
  const text = `#${n}#` + 'abcdefghij'.repeat(r.of([0, 0, 1, 7, 7, 9000])), len = text.length, tag = `x-tag: ${n}\r\n`;
  const chunked = (t) => { let out = ''; for (let at = 0; at < t.length;) { const k = Math.max(1 + r.int(t.length - at), Math.floor(t.length / 20)); const c = t.slice(at, at + k); out += `${c.length.toString(16)}\r\n${c}\r\n`; at += k; } return `${out}0\r\n\r\n`; };
  const good = () => (r.chance(0.6) ? `HTTP/1.1 200 OK\r\n${tag}content-length: ${len}\r\n\r\n${text}` : `HTTP/1.1 200 OK\r\n${tag}transfer-encoding: chunked\r\n\r\n${chunked(text)}`);
  if (method === 'HEAD') return cut(r, [r.of([`HTTP/1.1 200 OK\r\n${tag}content-length: ${len}\r\n\r\n`, `HTTP/1.1 200 OK\r\n${tag}connection: keep-alive\r\ncontent-length: ${len}\r\n\r\n${tame ? '' : text}`, `HTTP/1.1 200 OK\r\n${tag}transfer-encoding: chunked\r\nconnection: keep-alive\r\n\r\n`])]);
  if (tame) return cut(r, [good()]);
  const wait = () => r.of([0, 0, 1, 5, 20]), after = () => (r.chance(0.5) ? [] : [wait()]);
  const any = () => r.of([evil, evil, evil.slice(0, 1 + r.int(evil.length)), '\r\n', '\r\n\r\n', '\n', 'x', '0\r\n\r\n', '\0', evil + evil, 'HTTP/1.1 100 Continue\r\n\r\n', 'HTTP/1.1 103 Hints\r\nx-tag: EVIL\r\n\r\n', `HTTP/1.1 200 EVIL\r\nx-tag: EVIL\r\n\r\nEVIL`, 'HTTP/1.1 200 EVIL\r\nx-tag: EVIL\r\nx: ', 'HTTP/1.1 408 Request Timeout\r\nconnection: close\r\n\r\n']);
  const extra = () => any(), sure = () => (r.chance(0.5) ? any() : r.of(['HTTP/1.1 200 EVIL\r\nx-tag: EVIL\r\nx: ', 'HTTP/1.1 200 EVIL', `HTTP/1.1 200 EVIL\r\n${'x: y\r\n'.repeat(40)}x: `])).replaceAll('EVIL', 'SURE'); // in the packet that ends the answer
  const lengths = [String(len + 3), String(Math.max(0, len - 2)), '0', '', `+${len}`, `-${len}`, `0x${len}`, ` ${len} `, `${len}, ${len}`, `${len},${len + 1}`, `${len} ${len}`, `0${len}`, `${len}.0`, `${len}abc`, '99999999999999999999', '18446744073709551616', '9007199254740993', `${len}\r\ncontent-length: ${len}`, `${len}\r\ncontent-length: ${len + 1}`];
  const codings = ['chunked', 'Chunked', 'gzip, chunked', 'chunked, gzip', 'identity', 'chunked, identity', ' chunked ', 'xchunked', 'chunked\r\ntransfer-encoding: chunked', '', 'chunked;q=1', '\x0bchunked', 'chunked, chunked'];
  const heads = [`HTTP/1.0 200 OK\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.0 200 OK\r\nconnection: keep-alive\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 200\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 200 \r\n${tag}content-length: ${len}\r\n`, `HTTP/2.0 200 OK\r\n${tag}content-length: ${len}\r\n`,
    `HTTP/1.2 200 OK\r\n${tag}content-length: ${len}\r\n`, `http/1.1 200 OK\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1  200 OK\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 99 Low\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 600 High\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 2000 OK\r\n${tag}content-length: ${len}\r\n`,
    `HTTP/1.1 200 OK\n${tag}content-length: ${len}\n`, `HTTP/1.1 200 OK\r\n${tag}content-length : ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag} content-length: ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag}x: a\r\n b\r\ncontent-length: ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag}x: a\0b\r\ncontent-length: ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag}x: a\rb\r\ncontent-length: ${len}\r\n`,
    `HTTP/1.1 200 OK\r\n${tag}: x\r\ncontent-length: ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag}nocolon\r\ncontent-length: ${len}\r\n`, `HTTP/1.1 200 O\0K\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 200 O\xe9K\r\n${tag}x: \xe9\r\ncontent-length: ${len}\r\n`, `\r\n\r\nHTTP/1.1 200 OK\r\n${tag}content-length: ${len}\r\n`, `HTTP/1.1 200 OK\r\n${tag}${'x: y\r\n'.repeat(r.of([100, 1990, 3000]))}content-length: ${len}\r\n`,
    `HTTP/1.1 200 OK\r\n${tag}x: ${'y'.repeat(r.of([8000, 16100, 17000, 70000]))}\r\ncontent-length: ${len}\r\n`];
  const bodies = [`5\r\n#${n}#ab\r\n0\r\n`, `5;x=y\r\n#${n}#ab\r\n0\r\n\r\n`, `5 \r\n#${n}#ab\r\n0\r\n\r\n`, `5\n#${n}#ab\r\n0\r\n\r\n`, `4\r\n#${n}#ab\r\n0\r\n\r\n`, `6\r\n#${n}#ab\r\n0\r\n\r\n`, `fffffffffffffffff\r\n#${n}#`, `7fffffffffffffff\r\n#${n}#`, `-5\r\n#${n}#ab\r\n0\r\n\r\n`, `0x5\r\n#${n}#ab\r\n0\r\n\r\n`, `5\r\n#${n}#ab\r\n0\r\nx-late: 1\r\ncontent-length: 7\r\n\r\n`,
    `5\r\n#${n}#ab\r\n0\r\nx-tag: EVIL\r\n\r\n`, `5\r\n#${n}#ab\r\n00000\r\n\r\n`, `\r\n5\r\n#${n}#ab\r\n0\r\n\r\n`, `5\r\n#${n}#ab0\r\n\r\n`, `5\r\n#${n}#ab\r\n0\r\n\r\n0\r\n\r\n`, `5;${'x'.repeat(20000)}\r\n#${n}#ab\r\n0\r\n\r\n`, `5\r\n#${n}#ab\r\n0\r\n${'x: y\r\n'.repeat(3000)}\r\n`];
  const conn = r.of(['', '', '', 'connection: close\r\n', 'connection: keep-alive\r\n', 'connection: keep-alive\r\nkeep-alive: timeout=0\r\n', 'connection: keep-alive\r\nkeep-alive: timeout=1\r\n', 'keep-alive: timeout=99999999999999999999\r\n', 'keep-alive: max=1\r\n', 'connection: upgrade\r\nupgrade: x\r\n', 'connection: close, keep-alive\r\n', 'proxy-connection: close\r\n']);
  let out;
  switch (r.int(14)) {
    case 0: case 1: { const t = good(); return cut(r, [t + sure()], t.length); }
    case 2: case 3: out = [good(), ...after(), extra()]; break;
    case 4: out = [good(), wait(), extra(), ...after(), r.of([evil, 'END', 'RESET', extra()])]; break;
    case 5: out = [`HTTP/1.1 200 OK\r\n${tag}${conn}content-length: ${r.of(lengths)}\r\n\r\n${text}`, ...after(), r.of(['', 'END', 'KILL', evil])]; break;
    case 6: out = [`HTTP/1.1 200 OK\r\n${tag}${conn}transfer-encoding: ${r.of(codings)}\r\n${r.chance(0.4) ? `content-length: ${r.of(['1', '0', String(len)])}\r\n` : ''}\r\n${chunked(text)}`, ...after(), r.of(['', 'END', evil])]; break;
    case 7: out = [`HTTP/1.1 200 OK\r\n${tag}${conn}transfer-encoding: chunked\r\n\r\n${r.of(bodies)}`, ...after(), r.of(['', '', 'END', evil])]; break;
    case 8: out = [`${r.of(heads)}${conn}\r\n${text}`, ...after(), r.of(['', '', 'END', evil])]; break;
    case 9: { const code = r.of([204, 304, 205, 101, 100, 102, 103, 199, 407, 408, 421, 426]); out = [`HTTP/1.1 ${code} Odd\r\n${tag}${conn}${r.of(['', `content-length: ${len}\r\n`, 'content-length: 0\r\n', 'transfer-encoding: chunked\r\n'])}\r\n${r.of(['', text])}`, ...after(), r.of(['', good(), 'END'])]; break; }
    case 10: { const t = good(); out = [t.slice(0, r.int(t.length)), ...after(), r.of(['END', 'KILL', 'RESET'])]; break; }
    case 11: out = [`HTTP/1.1 200 OK\r\n${tag}${conn}\r\n${text}`, ...after(), r.of(['END', 'KILL', 'RESET', evil]), 5, 'END']; break;
    case 12: { const t = good(), at = r.int(t.length), c = r.of(['\0', '\r', '\n', ' ', ':', '\x7f', '\xff', 'HTTP/1.1 200 EVIL\r\n', '\r\n\r\n', '']); out = [t.slice(0, at) + c + t.slice(at + r.int(3)), ...after(), r.of(['', 'END'])]; break; }
    default: { const code = r.of([100, 102, 103, 103]); out = [`HTTP/1.1 ${code} Early\r\nx-tag: ${n}\r\n\r\n`.repeat(r.of([1, 2, 30])), ...after(), good()]; }
  }
  return cut(r, out);
}
/** The same bytes in other pieces, but none that ends at `not`. */
function cut(r, list, not = -1) {
  if (r.chance(0.6)) return list;
  const out = [];
  for (const p of list) {
    if (typeof p !== 'string' || p.length < 2 || ['END', 'KILL', 'RESET'].includes(p)) { out.push(p); continue; }
    let at = 1 + r.int(p.length - 1);
    if (at === not) at--;
    out.push(p.slice(0, at), r.of([0, 1, 5]), p.slice(at));
  }
  return out;
}

function sources(seed, cases) {
  const r = new Random(seed);
  return Array.from({ length: cases }, () => {
    const count = 2 + r.int(5), name = client || r.of(['fetch', 'http']), together = r.chance(0.25), asks = [], plan = [];
    for (let n = 0; n < count; n++) {
      const method = r.of(['GET', 'GET', 'GET', 'HEAD', 'POST', 'PUT', 'DELETE']), body = method === 'POST' || method === 'PUT' ? r.of([['some'], ['a', 'bc', 'def'], []]) : null;
      asks.push({ method, body, slow: r.chance(0.4) ? r.of([0, 1, 10]) : -1, wait: r.of([-1, -1, -1, 0, 0, 1, 10, 30]), abort: r.chance(0.12) ? r.of([0, 1, 3, 10]) : -1, read: r.chance(0.7) ? 'all' : r.of(['cancel', 'none', 'late', 'late', 'late']) });
      plan.push(answer(r, n, method, r.chance(0.35)));
    }
    const early = [];
    if (r.chance(0.08)) early[r.int(2)] = [r.of([evil, '\r\n', 'HTTP/1.1 408 Request Timeout\r\n\r\n', 'x', 'HTTP/1.1 200 EVIL\r\nx-']), ...(r.chance(0.5) ? ['END'] : [])];
    const hasty = plan.flatMap((_, n) => (asks[n].slow >= 0 && r.chance(0.5) ? [n] : []));
    return `const plan = ${JSON.stringify(plan)}; for (const n of ${JSON.stringify(hasty)}) plan[n].hasty = true;\nreturn play(${JSON.stringify({ name, sockets: r.of([1, 1, 2, 8]), loose: r.chance(0.1), scheduling: r.of(['lifo', 'fifo']) })}, plan, ${JSON.stringify(early)}, ${JSON.stringify(asks)}, ${together});`;
  });
}
/** Where each request that got something else has one of these reasons. What the server saw must be the same. */
const stays = (source, node, bode) => {
  const a = node.split('\n'), b = bode.split('\n'), whys = new Set();
  if (a.length !== b.length) return undefined;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (/ERR_ASSERTION<[^]*assert\(upgrade\)/.test(a[i]) && b[i].includes('UND_ERR_SOCKET<bad upgrade>')) whys.add('undici fails at a 101 by an assertion of its own');
    else if (a[i].replace(/(\d: (?:\(\d+\))*\d{3}) \S*/, '$1') === b[i].replace(/(\d: (?:\(\d+\))*\d{3}) \S*/, '$1')) whys.add('undici keeps only the last piece of a reason that came in several');
    else if (a[i].includes('UND_ERR_RES_CONTENT_LENGTH_MISMATCH') && /content-length: (?: \d+|\d+ )/i.test(source) && !b[i].includes(' error ')) whys.add('undici compares the length with the spaces around it');
    else return undefined;
  }
  return [...whys].join(', ') || undefined;
};
await compare({ name: 'answerfuzz', sources, head: HEAD, again: 3, stays });
