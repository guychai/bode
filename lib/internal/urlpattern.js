'use strict';
// URLPattern (https://urlpattern.spec.whatwg.org/): a pattern string becomes a list of parts, and the
// parts become both a regular expression and the normalized pattern string.
const { codes: { ERR_INVALID_URL_PATTERN } } = require('internal/errors');
const { markTransferMode } = require('internal/worker/js_transferable');
const { basicParse, listed, serializePath, percentEncode, userinfoSet, special } = require('internal/url');

const COMPONENTS = ['protocol', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash'];
const SORTED = ['hash', 'hostname', 'password', 'pathname', 'port', 'protocol', 'search', 'username']; // the order WebIDL reads and writes a dictionary in
const bad = (why = 'Failed to construct URLPattern') => new ERR_INVALID_URL_PATTERN(why);
const isSpecial = (scheme) => `${scheme}:` in special;
const nameStart = /[$_\p{ID_Start}]/u, nameRest = /[$_\u200c\u200d\p{ID_Continue}]/u;
const escapeRegexp = (s) => s.replace(/[.+*?^${}()[\]|/\\]/g, '\\$&');
const escapePattern = (s) => s.replace(/[+*?:{}()\\]/g, '\\$&');

// ---- patterns to parts

/** The tokens of a pattern: { type, index, value }. What makes no sense throws, or when `lenient` is an 'invalid' token. */
function tokenize(input, lenient) {
  const tokens = [];
  const at = (i) => (i < input.length ? String.fromCodePoint(input.codePointAt(i)) : '');
  let i = 0;
  while (i < input.length) {
    const c = at(i);
    const add = (type, next, value) => { tokens.push({ type, index: i, value }); i = next; };
    const invalid = (next) => { if (!lenient) throw bad(); add('invalid', next, input.slice(i, next)); };
    if (c === '*') add('asterisk', i + 1, c);
    else if (c === '+' || c === '?') add('modifier', i + 1, c);
    else if (c === '{') add('open', i + 1, c);
    else if (c === '}') add('close', i + 1, c);
    else if (c === '\\') { const next = at(i + 1); if (next === '') invalid(i + 1); else add('escaped', i + 1 + next.length, next); } else if (c === ':') {
      let end = i + 1;
      for (let n; (n = at(end)) !== '' && (end === i + 1 ? nameStart : nameRest).test(n);) end += n.length;
      if (end === i + 1) invalid(end); else add('name', end, input.slice(i + 1, end));
    } else if (c === '(') {
      let depth = 1, p = i + 1, ok = input[p] !== '?';
      for (; ok && p < input.length && depth > 0; p++) {
        if (input.charCodeAt(p) > 127) ok = false;
        else if (input[p] === '\\') { p++; if (p >= input.length || input.charCodeAt(p) > 127) ok = false; } else if (input[p] === ')') depth--;
        else if (input[p] === '(') { depth++; if (input[p + 1] !== '?') ok = false; } // only the pattern's own groups capture
      }
      if (!ok || depth > 0 || p === i + 2) invalid(i + 1); else add('regexp', p, input.slice(i + 1, p - 1));
    } else add('char', i + c.length, c);
  }
  tokens.push({ type: 'end', index: input.length, value: '' });
  return tokens;
}

// A part: { type: 'text' | 'regexp' | 'segment' | 'wildcard', value, modifier, name, prefix, suffix }
const segmentOf = (options) => `[^${escapeRegexp(options.delimiter)}]+?`;

function parseParts(input, options, encode) {
  const tokens = tokenize(input, false);
  const parts = [], names = new Set();
  let index = 0, unnamed = 0, pending = '';
  const take = (...types) => (types.includes(tokens[index].type) ? tokens[index++] : undefined);
  const need = (type) => { if (!take(type)) throw bad(); };
  const flush = () => { if (pending !== '') { parts.push({ type: 'text', value: encode(pending), modifier: '', name: '', prefix: '', suffix: '' }); pending = ''; } };
  const text = () => { let s = ''; for (let t; (t = take('char', 'escaped')) !== undefined;) s += t.value; return s; };
  const matcher = (name) => take('regexp') ?? (name ? undefined : take('asterisk'));
  const add = (prefix, name, match, suffix) => {
    const modifier = take('modifier', 'asterisk')?.value ?? '';
    if (!name && !match && modifier === '') { pending += prefix; return; }
    flush();
    if (!name && !match) { if (prefix !== '') parts.push({ type: 'text', value: encode(prefix), modifier, name: '', prefix: '', suffix: '' }); return; }
    let value = match === undefined ? segmentOf(options) : match.type === 'asterisk' ? '.*' : match.value;
    const type = value === segmentOf(options) ? 'segment' : value === '.*' ? 'wildcard' : 'regexp';
    if (type !== 'regexp') value = '';
    const id = name ? name.value : `${unnamed++}`;
    if (names.has(id)) throw bad();
    names.add(id);
    parts.push({ type, value, modifier, name: id, prefix: encode(prefix), suffix: encode(suffix) });
  };
  for (;;) {
    const char = take('char'), name = take('name'), match = matcher(name);
    if (name || match) {
      let prefix = char?.value ?? '';
      if (prefix !== '' && prefix !== options.prefix) { pending += prefix; prefix = ''; }
      flush();
      add(prefix, name, match, '');
      continue;
    }
    const fixed = char ?? take('escaped');
    if (fixed) { pending += fixed.value; continue; }
    if (take('open')) {
      const prefix = text(), inner = take('name'), innerMatch = matcher(inner), suffix = text();
      need('close');
      add(prefix, inner, innerMatch, suffix);
      continue;
    }
    flush();
    need('end');
    return parts;
  }
}

// ---- parts to a regular expression, and back to a pattern

function toRegexp(parts, options) {
  let source = '^';
  for (const { type, value, modifier: mod, prefix, suffix } of parts) {
    if (type === 'text') { source += mod === '' ? escapeRegexp(value) : `(?:${escapeRegexp(value)})${mod}`; continue; }
    const v = type === 'segment' ? segmentOf(options) : type === 'wildcard' ? '.*' : value;
    const p = escapeRegexp(prefix), s = escapeRegexp(suffix), once = mod === '' || mod === '?';
    if (p === '' && s === '') source += once ? `(${v})${mod}` : `((?:${v})${mod})`;
    else source += once ? `(?:${p}(${v})${s})${mod}` : `(?:${p}((?:${v})(?:${s}${p}(?:${v}))*)${s})${mod === '*' ? '?' : ''}`;
  }
  try { return new RegExp(`${source}$`, options.ignoreCase ? 'vi' : 'v'); } catch { throw bad(); }
}

function toPattern(parts, options) {
  let out = '';
  const digit = (s) => /^[0-9]/.test(s);
  const continues = (s) => s !== '' && nameRest.test(String.fromCodePoint(s.codePointAt(0)));
  parts.forEach((part, i) => {
    const { type, value, modifier, name, prefix, suffix } = part, before = parts[i - 1], after = parts[i + 1];
    if (type === 'text') { out += modifier === '' ? escapePattern(value) : `{${escapePattern(value)}}${modifier}`; return; }
    const named = !digit(name);
    let group = suffix !== '' || (prefix !== '' && prefix !== options.prefix);
    if (!group && named && type === 'segment' && modifier === '' && after && after.prefix === '' && after.suffix === '') group = after.type === 'text' ? continues(after.value) : digit(after.name);
    if (!group && prefix === '' && before?.type === 'text' && options.prefix !== '' && before.value.endsWith(options.prefix)) group = true;
    if (group) out += '{';
    out += escapePattern(prefix);
    if (named) out += `:${name}`;
    if (type === 'regexp') out += `(${value})`;
    else if (type === 'segment') { if (!named) out += `(${segmentOf(options)})`; else if (continues(suffix)) out += '\\'; } else out += !named && (!before || before.type === 'text' || before.modifier !== '' || group || prefix !== '') ? '*' : '(.*)';
    out += escapePattern(suffix);
    if (group) out += '}';
    out += modifier;
  });
  return out;
}

const plain = { delimiter: '', prefix: '', ignoreCase: false };
function compile(input, encode, options) {
  const parts = parseParts(input, options, encode);
  return { pattern: toPattern(parts, options), regexp: toRegexp(parts, options), names: parts.filter((p) => p.type !== 'text').map((p) => p.name), custom: parts.some((p) => p.type === 'regexp') };
}
const matchesSpecial = (protocol) => Object.keys(special).some((s) => protocol.regexp.test(s.slice(0, -1)));

// ---- canonical forms: each runs the URL parser over just that component

const dummy = (scheme = 'https') => { const u = basicParse(`${scheme}://dummy.invalid/`); return u && listed(u); };
const via = (state, value, url) => { const r = basicParse(value, undefined, url, state); if (r === undefined) throw bad(); return r; };
const nonEmpty = (f) => (value, ...rest) => (value === '' ? '' : f(value, ...rest));
const canonical = {
  // (a parser of URLs would leave out line breaks, and spaces at the front)
  protocol: nonEmpty((v) => { const u = /[\0- ]/.test(v) ? undefined : dummy(v); if (u === undefined) throw bad(); return u.scheme.slice(0, -1); }),
  username: (v) => percentEncode(v, userinfoSet),
  password: (v) => percentEncode(v, userinfoSet),
  hostname: nonEmpty((v) => via('hostname', v, dummy()).host),
  hostname6: (v) => { if (/[^0-9a-fA-F[\]:]/.test(v)) throw bad(); return v.toLowerCase(); },
  port: nonEmpty((v, protocol) => { return via('port', v, Object.assign(dummy(), { scheme: `${protocol ?? 'none'}:` })).port; }),
  pathname: nonEmpty((v) => { const u = dummy(); u.path = []; const s = serializePath(via('path start', v[0] === '/' ? v : `/-${v}`, u)); return v[0] === '/' ? s : s.slice(2); }),
  opaque: nonEmpty((v) => { const u = dummy('data'); u.path = ''; u.opaque = true; return via('opaque path', v, u).path; }),
  search: nonEmpty((v) => { const u = dummy(); u.query = ''; return via('query', v, u).query; }),
  hash: nonEmpty((v) => { const u = dummy(); u.fragment = ''; return via('fragment', v, u).fragment; }),
};

// ---- URLPatternInit

/** The components an init gives, with what it inherits from its baseURL; as patterns, or canonical for matching. */
function processInit(init, isPattern, result = {}) {
  const has = (...keys) => keys.some((k) => init[k] !== undefined);
  const inherited = isPattern ? escapePattern : (s) => s;
  let base;
  if (init.baseURL !== undefined) {
    base = basicParse(init.baseURL);
    if (base === undefined) throw bad();
    if (!has('protocol')) result.protocol = inherited(base.scheme.slice(0, -1));
    if (!isPattern && !has('protocol', 'hostname', 'port', 'username')) { result.username = base.username; if (!has('password')) result.password = base.password; }
    // a component is inherited while nothing before it in the URL was given
    const seen = ['protocol'];
    for (const [key, value] of [['hostname', base.host ?? ''], ['port', base.port], ['pathname', serializePath(base)], ['search', base.query ?? ''], ['hash', base.fragment ?? '']]) {
      seen.push(key);
      if (has(...seen)) break;
      result[key] = inherited(value);
    }
  }
  const set = (key, value, canon) => { result[key] = isPattern ? value : canon(value); };
  if (has('protocol')) set('protocol', init.protocol.replace(/:$/, ''), canonical.protocol);
  if (has('username')) set('username', init.username, canonical.username);
  if (has('password')) set('password', init.password, canonical.password);
  const { protocol } = result;
  if (has('hostname')) set('hostname', init.hostname, canonical.hostname);
  if (has('port')) set('port', init.port, (v) => canonical.port(v, protocol));
  if (has('pathname')) {
    let p = init.pathname;
    const absolute = p[0] === '/' || (isPattern && (p.startsWith('\\/') || p.startsWith('{/')));
    if (base !== undefined && !base.opaque && !absolute) { const dir = inherited(serializePath(base)); p = dir.slice(0, dir.lastIndexOf('/') + 1) + p; }
    set('pathname', p, !protocol || isSpecial(protocol) ? canonical.pathname : canonical.opaque);
  }
  if (has('search')) set('search', init.search.replace(/^\?/, ''), canonical.search);
  if (has('hash')) set('hash', init.hash.replace(/^#/, ''), canonical.hash);
  return result;
}

/** Splits a pattern such as "https://*.example.com/:id?q" into the components it covers. */
function parseConstructorString(input) {
  const tokens = tokenize(input, true), result = {};
  let index = 0, start = 0, step = 1, depth = 0, brackets = 0, specialProtocol = false, state = 'init';
  const token = (i) => tokens[Math.min(i, tokens.length - 1)];
  const is = (value, i = index) => { const t = token(i); return t.value === value && (t.type === 'char' || t.type === 'escaped' || t.type === 'invalid'); };
  const isSearch = () => is('?') || (tokens[index].value === '?' && (index === 0 || !['name', 'regexp', 'close', 'asterisk'].includes(tokens[index - 1].type)));
  const part = () => input.slice(token(start).index, tokens[index].index);
  const order = ['protocol', 'authority', 'username', 'password', 'hostname', 'port', 'pathname', 'search', 'hash', 'done'];
  const go = (next, skip) => {
    if (state !== 'init' && state !== 'authority') result[state] = part();
    if (state !== 'init' && next !== 'done') {
      // the components stepped over are empty rather than wildcards
      const from = order.indexOf(state), to = order.indexOf(next);
      if (from < 4 && to > 4) result.hostname ??= '';
      if (from < 6 && to > 6) result.pathname ??= specialProtocol ? '/' : '';
      if (from < 7 && to > 7) result.search ??= '';
    }
    state = next; index += skip; start = index; step = 0;
  };
  const rewind = (next) => { index = start; step = 0; state = next; };
  const tail = () => { if (isSearch()) go('search', 1); else if (is('#')) go('hash', 1); };
  for (; index < tokens.length; index += step) {
    step = 1;
    const { type } = tokens[index];
    if (type === 'end') {
      if (state === 'init') { rewind('init'); if (is('#')) go('hash', 1); else if (isSearch()) go('search', 1); else go('pathname', 0); continue; }
      if (state === 'authority') { rewind('hostname'); continue; }
      go('done', 0);
      break;
    }
    if (type === 'open') { depth++; continue; }
    if (depth > 0) { if (type !== 'close') continue; depth--; }
    switch (state) {
      case 'init': if (is(':')) rewind('protocol'); break;
      case 'protocol':
        if (!is(':')) break;
        specialProtocol = matchesSpecial(compile(part(), canonical.protocol, plain));
        if (is('/', index + 1) && is('/', index + 2)) go('authority', 3); else go(specialProtocol ? 'authority' : 'pathname', 1);
        break;
      case 'authority': if (is('@')) rewind('username'); else if (is('/') || isSearch() || is('#')) rewind('hostname'); break;
      case 'username': if (is(':')) go('password', 1); else if (is('@')) go('hostname', 1); break;
      case 'password': if (is('@')) go('hostname', 1); break;
      case 'hostname': if (is('[')) { brackets++; break; } if (is(']')) { brackets--; break; } if (is(':') && brackets === 0) { go('port', 1); break; } // falls through
      case 'port': if (is('/')) go('pathname', 0); else tail(); break;
      case 'pathname': tail(); break;
      case 'search': if (is('#')) go('hash', 1); break;
      default:
    }
  }
  if (result.hostname !== undefined) result.port ??= '';
  return result;
}

// ---- the class

const usv = (v) => `${v}`.toWellFormed();
/** Converts an init dictionary; a member that is undefined is left out. */
function toInit(value) {
  const init = { __proto__: null };
  for (const k of ['baseURL', ...SORTED]) { const v = value[k]; if (v !== undefined) init[k] = usv(v); }
  return init;
}
const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
const toInput = (v) => { if (v === undefined || v === null) return toInit({}); return isObject(v) ? toInit(v) : usv(v); };

/** An error as Node's native code makes it, without the code in its first line. */
const failed = (message, code = 'ERR_INVALID_ARG_TYPE') => Object.assign(new TypeError(message), { code });
const checkInput = (input, message) => { if (input !== undefined && input !== null && typeof input !== 'string' && !isObject(input)) throw failed(message); };
/** A base URL given as null counts as the string, which is no URL. */
const checkBase = (base, message) => { if (base === null) return 'null'; if (base !== undefined && typeof base !== 'string') throw failed(message); return base?.toWellFormed(); };

function build(input, baseURL, options) {
  let init = toInput(input);
  const ignoreCase = Boolean(options?.ignoreCase);
  if (typeof init === 'string') {
    init = parseConstructorString(init);
    if (baseURL === undefined && init.protocol === undefined) throw bad();
    init.baseURL = baseURL;
  } else if (baseURL !== undefined) throw bad();
  const p = processInit(init, true);
  for (const k of COMPONENTS) p[k] ??= '*';
  if (isSpecial(p.protocol) && p.port === special[`${p.protocol}:`]) p.port = '';
  const protocol = compile(p.protocol, canonical.protocol, plain), folding = { ...plain, ignoreCase };
  return {
    protocol, username: compile(p.username, canonical.username, plain), password: compile(p.password, canonical.password, plain),
    hostname: compile(p.hostname, /^(\[|\{\[|\\\[)/.test(p.hostname) ? canonical.hostname6 : canonical.hostname, { ...plain, delimiter: '.' }),
    port: compile(p.port, canonical.port, plain),
    pathname: matchesSpecial(protocol) ? compile(p.pathname, canonical.pathname, { delimiter: '/', prefix: '/', ignoreCase }) : compile(p.pathname, canonical.opaque, folding),
    search: compile(p.search, canonical.search, folding), hash: compile(p.hash, canonical.hash, folding),
  };
}

function match(parts, input, baseURL, verb) {
  checkInput(input, 'URLPattern input needs to be a string or an object');
  baseURL = checkBase(baseURL, 'baseURL must be a string');
  const value = toInput(input), inputs = [value];
  let url;
  if (typeof value === 'string') {
    let base;
    if (baseURL !== undefined) { inputs.push(baseURL); if ((base = basicParse(baseURL)) === undefined) return null; }
    const u = basicParse(value, base);
    if (u === undefined) return null;
    url = { protocol: u.scheme.slice(0, -1), username: u.username, password: u.password, hostname: u.host ?? '', port: u.port, pathname: serializePath(u), search: u.query ?? '', hash: u.fragment ?? '' };
  } else {
    if (baseURL !== undefined) throw failed(`Failed to ${verb} URLPattern`, 'ERR_OPERATION_FAILED');
    try { url = processInit(value, false, Object.fromEntries(COMPONENTS.map((k) => [k, '']))); } catch { return null; }
  }
  const result = { __proto__: null, hash: undefined, hostname: undefined, inputs };
  for (const k of SORTED) {
    const m = parts[k].regexp.exec(url[k]);
    if (m === null) return null;
    result[k] = { groups: Object.fromEntries(parts[k].names.map((name, i) => [name, m[i + 1]])), input: url[k] };
  }
  return result;
}

const compiled = new WeakMap(); // URLPattern -> its components
const partsOf = (self) => { const parts = isObject(self) ? compiled.get(self) : undefined; if (parts === undefined) throw new TypeError('Illegal invocation'); return parts; };

/** A function and not a class, so that a call without `new` fails with Node's error. */
function URLPattern(...args) {
  if (new.target === undefined) throw failed('Cannot call constructor without `new`', 'ERR_CONSTRUCT_CALL_REQUIRED');
  let [input, baseURL, options] = args;
  checkInput(input, 'Input must be an object or a string');
  if (args.length < 3 && (isObject(baseURL) || baseURL === null)) { options = baseURL; baseURL = undefined; }
  if (args.length > 2) baseURL ??= 'null';
  baseURL = checkBase(baseURL, `second argument must be a string${args.length > 2 ? '' : ' or object'}`);
  if (options !== undefined && options !== null && !isObject(options)) throw failed('options must be an object');
  markTransferMode(this, false, false);
  compiled.set(this, build(input, baseURL, options));
}
const attribute = (get) => ({ __proto__: null, enumerable: true, get });
for (const k of COMPONENTS) Object.defineProperty(URLPattern.prototype, k, attribute([function() { return partsOf(this)[k].pattern; }][0]));
Object.defineProperty(URLPattern.prototype, 'hasRegExpGroups', attribute([function() { const parts = partsOf(this); return COMPONENTS.some((k) => parts[k].custom); }][0]));
Object.assign(URLPattern.prototype, {
  exec(input = undefined, baseURL = undefined) { return match(partsOf(this), input, baseURL, 'exec'); },
  test(input = undefined, baseURL = undefined) { return match(partsOf(this), input, baseURL, 'test') !== null; },
});
// last, as in Node
delete URLPattern.prototype.constructor;
Object.defineProperties(URLPattern.prototype, {
  constructor: { __proto__: null, configurable: true, writable: true, value: URLPattern },
  [Symbol.toStringTag]: { __proto__: null, configurable: true, value: 'URLPattern' },
});

module.exports = { URLPattern };
