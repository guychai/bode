'use strict';
// FormData (https://xhr.spec.whatwg.org/#interface-formdata) and its two wire formats.
const { Blob, File, isBlob } = require('internal/blob');
const { TextDecoder } = require('internal/encoding');
const { customInspectSymbol, randomBelow, trimOf } = require('internal/util');
const { markClass } = require('internal/worker/js_transferable');
const { token, wrongThis, needArgs, fail, shown, show, expose, makeIterable } = require('internal/fetch/headers');

const usv = (v) => `${v}`.toWellFormed();
let entriesOf, isFormData;
class FormData {
  #entries = [];
  static { isFormData = (f) => f !== null && typeof f === 'object' && #entries in f; markClass((o) => #entries in o); entriesOf = (f) => { if (!isFormData(f)) throw wrongThis(); return f.#entries; }; }
  constructor(form = undefined) { if (form !== undefined) throw fail('FormData constructor', "Argument 1 could not be converted to: undefined."); }
  append(name, value, filename = undefined) { const l = entriesOf(this); l.push(makeEntry('FormData.append', arguments, name, value, filename)); }
  delete(name) { const l = entriesOf(this); needArgs('FormData.delete', arguments.length, 1); name = usv(name); for (let i = l.length - 1; i >= 0; i--) if (l[i][0] === name) l.splice(i, 1); }
  get(name) { const l = entriesOf(this); needArgs('FormData.get', arguments.length, 1); name = usv(name); return l.find((e) => e[0] === name)?.[1] ?? null; }
  getAll(name) { const l = entriesOf(this); needArgs('FormData.getAll', arguments.length, 1); name = usv(name); return l.filter((e) => e[0] === name).map((e) => e[1]); }
  has(name) { const l = entriesOf(this); needArgs('FormData.has', arguments.length, 1); name = usv(name); return l.some((e) => e[0] === name); }
  set(name, value, filename = undefined) {
    const l = entriesOf(this), entry = makeEntry('FormData.set', arguments, name, value, filename);
    const at = l.findIndex((e) => e[0] === entry[0]);
    if (at === -1) { l.push(entry); return; }
    l[at] = entry;
    for (let i = l.length - 1; i > at; i--) if (l[i][0] === entry[0]) l.splice(i, 1);
  }
  [customInspectSymbol](depth, options) {
    const values = {};
    for (const [k, v] of entriesOf(this)) { if (Object.hasOwn(values, k)) values[k] = [].concat(values[k], v); else values[k] = v; }
    return show('FormData', values, depth, options);
  }
}
makeIterable(FormData, (f) => entriesOf(f));
expose(FormData, 'append', 'set', 'delete', 'get', 'getAll', 'has');

function makeEntry(where, args, name, value, filename) {
  needArgs(where, args.length, 2);
  name = usv(name);
  if (!isBlob(value)) {
    if (args.length > 2 && filename !== undefined) throw fail(where, `Expected value ("${shown(value)}") to be an instance of Blob.`);
    return [name, usv(value)];
  }
  if (!(value instanceof File) || filename !== undefined) value = new File([value], filename === undefined ? (value instanceof File ? value.name : 'blob') : usv(filename), { type: value.type, lastModified: value.lastModified });
  return [name, value];
}

// ---- multipart/form-data

const lines = (s) => s.replace(/\r\n|\r|\n/g, '\r\n');
const quote = (s) => s.replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/"/g, '%22');
/** The body as a Blob, and its content type. */
function encodeMultipart(form) {
  // A form keeps its boundary. It must not be foreseen: whoever chooses a value could end its part and add others.
  const entries = entriesOf(form), boundary = entries.boundary ??= `----formdata-undici-0${String(randomBelow(1e11)).padStart(11, '0')}`;
  const parts = [];
  for (const [name, value] of entries) {
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${quote(lines(name))}"`;
    if (typeof value === 'string') parts.push(`${head}\r\n\r\n${lines(value)}\r\n`);
    else parts.push(`${head}; filename="${quote(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`, value, '\r\n');
  }
  parts.push(`--${boundary}--\r\n`);
  // (without files it is there at once, where a Blob takes turns of the event loop)
  const files = parts.some((part) => typeof part !== 'string'), bytes = files ? new Blob(parts) : Buffer.from(parts.join(''));
  return { bytes, length: files ? bytes.size : bytes.length, type: `multipart/form-data; boundary=${boundary}` };
}

const utf8 = new TextDecoder(), utf8All = new TextDecoder('utf-8', { ignoreBOM: true });
const failed = (why) => new TypeError('Failed to parse body as FormData.', { cause: new TypeError(why) });
/** The attributes of a Content-Disposition header, given with one character per byte. */
function parseDisposition(line) {
  const word = /[^\0-\x20\x7f-\xff()<>@,;:\\"/[\]?=]*/y, out = { name: null, filename: null }, decode = (s) => utf8.decode(Buffer.from(s, 'latin1'));
  if (word.exec(line)[0].toLowerCase() !== 'form-data') throw failed('expected form-data for content-disposition header');
  let at = word.lastIndex, extended = false;
  const take = (pattern) => { pattern.lastIndex = at; const m = pattern.exec(line); if (m !== null) at = pattern.lastIndex; return m; };
  for (;;) {
    const m = take(/;?[ \t]*([^\0-\x20\x7f-\xff()<>@,;:\\"/[\]?=*]+)(\*?)=[ \t]*/y);
    if (m === null) break;
    const key = m[1].toLowerCase();
    let value;
    if (m[2] !== '') { // RFC 8187
      const [, charset, text] = /^([^']*)'[^']*'(.*)$/s.exec(take(/[^ ;]*/y)[0]) ?? [];
      if (charset === undefined) throw failed('expected charset and language separators in extended value');
      if (charset.toLowerCase() !== 'utf-8') throw failed('unknown charset, expected utf-8');
      value = decodeURIComponent(decode(text));
    } else if (line[at] === '"') {
      const quoted = take(/"([^"]*)"/y);
      if (quoted === null) throw failed('Closing quote not found');
      value = decode(quoted[1]).replace(/%0A/gi, '\n').replace(/%0D/gi, '\r').replace(/%22/g, '"');
    } else value = take(word)[0];
    if (key === 'name') out.name = value; else if (key === 'filename' && (m[2] !== '' || !extended)) { out.filename = value; extended = m[2] !== ''; }
  }
  if (out.name === null) throw failed('name attribute is required in content-disposition header');
  if (!/^;?[ \t]*$/.test(line.slice(at))) throw failed('expected CRLF');
  return out;
}
/** Reads a multipart body; throws a TypeError for one that is malformed. */
function parseMultipart(bytes, boundary) {
  if (!boundary) throw failed('missing boundary in content-type header');
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), form = new FormData();
  const mark = Buffer.from(`--${boundary}`).latin1Slice(), text = buffer.latin1Slice(); // one character per byte
  let at = text.indexOf(mark);
  if (at === -1) throw failed('no boundary found in multipart body');
  const newline = () => { if (!text.startsWith('\r\n', at)) throw failed('expected CRLF'); at += 2; };
  for (;;) {
    at += mark.length;
    if (text.startsWith('--', at)) return form;
    newline();
    let place = null, type = 'text/plain', encoding = '';
    while (!text.startsWith('\r\n', at)) {
      const [line] = (lineAt.lastIndex = at, lineAt.exec(text)), colon = line.indexOf(':'), name = trimOf(colon === -1 ? line : line.slice(0, colon), '\t ').toLowerCase();
      if (!token.test(name)) throw failed('header name does not match the field-name token production');
      if (colon === -1) throw failed('expected :');
      const value = line.slice(colon + 1).replace(/^[\t ]+/, '');
      if (name === 'content-disposition') place = parseDisposition(value); else if (name === 'content-type') type = value.trimEnd(); else if (name === 'content-transfer-encoding') encoding = value.trimEnd();
      at += line.length;
      newline();
    }
    if (place === null) throw failed('header name is null');
    at += 2;
    const end = text.indexOf(`\r\n${mark}`, at);
    if (end === -1) throw failed('expected boundary after body');
    const data = encoding === 'base64' ? Buffer.from(text.slice(at, end), 'base64') : buffer.subarray(at, end);
    entriesOf(form).push([place.name, place.filename === null ? utf8All.decode(data) : new File([data], place.filename, { type: /[\x80-\xff]/.test(type) ? '' : type })]);
    at = end + 2;
  }
}
const lineAt = /[^\r\n]*/y;

module.exports = { FormData, isFormData, encodeMultipart, parseMultipart };
