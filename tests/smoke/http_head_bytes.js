// Every byte in the names and values of headers, at all places of a word: what the parser lets through, and what it makes of it.
const { HTTPParser } = require('_http_common');

function parse(bytes) {
  const parser = new HTTPParser();
  parser.initialize(HTTPParser.REQUEST, {});
  let seen = null;
  parser[HTTPParser.kOnHeadersComplete] = (major, minor, headers, method, url) => { seen = { headers, url }; return 0; };
  const result = parser.execute(bytes);
  return { seen, error: result instanceof Error ? result.code : null };
}
const latin = (text) => Buffer.from(text, 'latin1');
const kinds = { value: (at, c) => `V: ${'v'.repeat(at)}${c}${'w'.repeat(11)}`, last: (at, c) => `V: ${'v'.repeat(at + 1)}${c}`, name: (at, c) => `${'n'.repeat(at + 1)}${c}m: 1` };
for (const [kind, line] of Object.entries(kinds)) {
  const good = new Map();
  for (let at = 0; at < 19; at++) {
    let taken = '';
    for (let c = 0; c < 256; c++) {
      const char = String.fromCharCode(c), text = line(at, char), { seen, error } = parse(latin(`GET /a HTTP/1.1\r\nHost: h\r\n${text}\r\n\r\n`));
      if (error !== null) { taken += error === 'HPE_INVALID_HEADER_TOKEN' ? '' : `${c}:${error} `; continue; }
      const colon = text.indexOf(':'), name = text.slice(0, colon), value = text.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/g, '');
      const right = seen.url === '/a' && seen.headers.length === 4 && seen.headers[2] === name && seen.headers[3] === value;
      taken += right ? `${c} ` : `${c}:${JSON.stringify(seen.headers.slice(2))} `;
    }
    good.set(taken, [...good.get(taken) ?? [], at]);
  }
  for (const [taken, places] of good) console.log(kind, places.join(), taken);
}
// Texts of all lengths, twice: once new, once as those of a message before; and neighbours that differ in one place only.
let wrong = 0;
for (let round = 0; round < 2; round++) {
  for (let n = 1; n < 150; n++) {
    for (const at of [0, n >> 1, n - 1]) {
      for (const c of ['a', 'b', 'é']) {
        const value = 'x'.repeat(at) + c + 'x'.repeat(n - at - 1), { seen } = parse(latin(`GET /${value.replace('é', 'e')} HTTP/1.1\r\nHost: h\r\nV: ${value}\r\n\r\n`));
        if (seen?.headers[3] !== value || seen.url !== `/${value.replace('é', 'e')}`) wrong++;
      }
    }
  }
}
console.log('wrong:', wrong);
