'use strict';
// FormData (https://xhr.spec.whatwg.org/#interface-formdata) and its two wire formats.
const { Blob, File, isBlob } = require('internal/blob');
const { customInspectSymbol } = require('internal/util');
const { markTransferMode } = require('internal/worker/js_transferable');
const { wrongThis, needArgs, fail, show, expose, makeIterable } = require('internal/fetch/headers');

const usv = (v) => `${v}`.toWellFormed();
let entriesOf;
class FormData {
  #entries = [];
  static { entriesOf = (f) => { if (f === null || typeof f !== 'object' || !(#entries in f)) throw wrongThis(); return f.#entries; }; }
  constructor(form = undefined) { markTransferMode(this, false, false); if (form !== undefined) throw fail('FormData constructor', "Argument 1 could not be converted to: undefined."); }
  append(name, value, filename = undefined) { const l = entriesOf(this); l.push(makeEntry('FormData.append', arguments, name, value, filename)); }
  set(name, value, filename = undefined) {
    const l = entriesOf(this), entry = makeEntry('FormData.set', arguments, name, value, filename);
    const at = l.findIndex((e) => e[0] === entry[0]);
    if (at === -1) { l.push(entry); return; }
    l[at] = entry;
    for (let i = l.length - 1; i > at; i--) if (l[i][0] === entry[0]) l.splice(i, 1);
  }
  delete(name) { const l = entriesOf(this); needArgs('FormData.delete', arguments.length, 1); name = usv(name); for (let i = l.length - 1; i >= 0; i--) if (l[i][0] === name) l.splice(i, 1); }
  get(name) { const l = entriesOf(this); needArgs('FormData.get', arguments.length, 1); name = usv(name); return l.find((e) => e[0] === name)?.[1] ?? null; }
  getAll(name) { const l = entriesOf(this); needArgs('FormData.getAll', arguments.length, 1); name = usv(name); return l.filter((e) => e[0] === name).map((e) => e[1]); }
  has(name) { const l = entriesOf(this); needArgs('FormData.has', arguments.length, 1); name = usv(name); return l.some((e) => e[0] === name); }
  [customInspectSymbol](depth, options, inspect) {
    const values = {};
    for (const [k, v] of entriesOf(this)) { if (Object.hasOwn(values, k)) values[k] = [].concat(values[k], v); else values[k] = v; }
    return show('FormData', values, depth, options, inspect);
  }
}
expose(FormData, 'append', 'set', 'delete', 'get', 'getAll', 'has');
makeIterable(FormData, (f) => entriesOf(f));

function makeEntry(where, args, name, value, filename) {
  needArgs(where, args.length, 2);
  name = usv(name);
  if (!isBlob(value)) {
    if (args.length > 2 && filename !== undefined) throw fail(where, `parameter 2 ("${String(value)}") is not of type 'Blob'.`);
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
  const boundary = `----formdata-bode-0${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const parts = [];
  for (const [name, value] of entriesOf(form)) {
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${quote(lines(name))}"`;
    if (typeof value === 'string') parts.push(`${head}\r\n\r\n${lines(value)}\r\n`);
    else parts.push(`${head}; filename="${quote(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`, value, '\r\n');
  }
  parts.push(`--${boundary}--\r\n`);
  return { blob: new Blob(parts), type: `multipart/form-data; boundary=${boundary}` };
}

/** Reads a multipart body; throws a TypeError for one that is malformed. */
function parseMultipart(bytes, boundary) {
  const bad = () => new TypeError('Failed to parse body as FormData.');
  if (!boundary) throw bad();
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), form = new FormData();
  const mark = `--${boundary}`, text = buffer.latin1Slice(); // one character per byte
  const decode = (from, to) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(buffer.subarray(from, to));
  let at = text.startsWith('\r\n') ? 2 : 0;
  if (!text.startsWith(mark, at)) throw bad();
  for (;;) {
    at += mark.length;
    if (text.startsWith('--', at)) return form;
    if (!text.startsWith('\r\n', at)) throw bad();
    at += 2;
    let name, filename, type = 'text/plain', encoding = '';
    while (!text.startsWith('\r\n', at)) {
      const end = text.indexOf('\r\n', at), colon = text.indexOf(':', at);
      if (end === -1 || colon === -1 || colon > end) throw bad();
      const key = text.slice(at, colon).toLowerCase();
      if (key === 'content-disposition') {
        const value = decode(colon + 1, end);
        if (!/^[ \t]*form-data[ \t]*;/i.test(value)) throw bad();
        const field = (k) => { const m = new RegExp(`;[ \\t]*${k}="((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(value); return m?.[1].replace(/%0A/gi, '\n').replace(/%0D/gi, '\r').replace(/%22/g, '"'); };
        name = field('name');
        filename = field('filename');
      } else if (key === 'content-type') type = text.slice(colon + 1, end).trim();
      else if (key === 'content-transfer-encoding') encoding = text.slice(colon + 1, end).trim().toLowerCase();
      at = end + 2;
    }
    at += 2;
    const end = text.startsWith(mark, at) ? at : text.indexOf(`\r\n${mark}`, at);
    if (name === undefined || end === -1) throw bad();
    const data = encoding === 'base64' ? Buffer.from(text.slice(at, end), 'base64') : buffer.subarray(at, end);
    form.append(name, filename === undefined ? decode(at, end) : new File([data], filename, { type }));
    at = end + (end === at ? 0 : 2);
  }
}

module.exports = { FormData, isFormData: (f) => { try { entriesOf(f); return true; } catch { return false; } }, encodeMultipart, parseMultipart };
