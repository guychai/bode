'use strict';
// Language tags (BCP 47, UTS 35), the choice of a locale, and Intl.Locale.
const shared = require('internal/intl/shared');
const { sort } = require('internal/queue');

const { opaque } = require('internal/worker/js_transferable');
const kinds = new WeakMap(); // Intl objects -> { kind, ...slots }
/** Makes `object`, from `new target()`, an Intl object with slots. All realms share the classes, so one whose target has no prototype gets that of its class. */
function keep(object, slots) { kinds.set(object, slots); opaque.add(object); }
function adopt(object, target, constructor, slots) {
  if (target !== constructor && target !== undefined) { const { prototype } = target; if (prototype === null || (typeof prototype !== 'object' && typeof prototype !== 'function')) Object.setPrototypeOf(object, constructor.prototype); }
  keep(object, slots);
}
const { toString: dateText } = Date.prototype;
/** The error for a method that is called on something else. A method of the engine knows how that is shown. */
function incompatible(method, value) {
  try { Reflect.apply(dateText, value, []); } catch (err) { return new TypeError(err.message.replace('Date.prototype.toString', () => method)); }
  return new TypeError(`Method ${method} called on incompatible receiver [object Date]`);
}
/** The slots of an Intl object of some kind; throws for anything else. */
function slotsOf(value, kind, method) {
  const s = value !== null && typeof value === 'object' ? kinds.get(value) : undefined;
  if (s === undefined || s.kind !== kind) throw incompatible(method.startsWith('get ') ? `get Intl.${kind}.prototype.${method.slice(4)}` : `Intl.${kind}.prototype.${method}`, value);
  return s;
}
/** Adds properties as those of built-in classes are: methods hidden and without prototypes. */
function define(target, members) {
  for (const key of Reflect.ownKeys(members)) {
    const d = Object.getOwnPropertyDescriptor(members, key);
    d.enumerable = false;
    if (typeof key === 'symbol' && 'value' in d) d.writable = false;
    Object.defineProperty(target, key, d);
  }
  return target;
}

// ---- options

let asking = '', within; // what the options are for, as errors name it
/** Names the method that makes an object of Intl for itself. */
const during = (name) => { within = name; };
function getOption(options, name, type, values, fallback) {
  let value = options[name];
  if (value === undefined) return fallback;
  value = type === 'boolean' ? Boolean(value) : `${typeof value === 'symbol' ? fail(value) : value}`;
  if (values !== undefined && !values.includes(value)) throw new RangeError(`Value ${value} out of range for ${asking} options property ${name}`);
  return value;
}
const fail = () => { throw new TypeError('Cannot convert a Symbol value to a string'); };
function numberOption(value, min, max, fallback, name) {
  if (value === undefined) return fallback;
  value = Number(value);
  if (!(value >= min && value <= max)) throw new RangeError(`${name} value is out of range.`);
  return Math.floor(value);
}
/** Options of newer classes have to be objects. */
function optionsObject(options) {
  if (options === undefined) return { __proto__: null };
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) throw new TypeError('Incorrect options information provided');
  return options;
}
const coerceOptions = (options) => {
  if (options === undefined) return { __proto__: null };
  if (options === null) throw new TypeError(`${asking} called on null or undefined`);
  return Object(options);
};

// ---- tags

// What programs do to the methods of arrays does not matter to these.
const dash = (text, part) => (text === '' ? part : `${text}-${part}`);
function dashed(parts, from, to) { let out = ''; for (let i = from; i < to; i++) out = dash(out, parts[i]); return out; }
const append = (list, value) => { Object.defineProperty(list, list.length, { __proto__: null, value, writable: true, enumerable: true, configurable: true }); };

const isLanguage = /^(?:[a-z]{2,3}|[a-z]{5,8})$/, isScript = /^[a-z]{4}$/, isRegion = /^(?:[a-z]{2}|\d{3})$/, isVariant = /^(?:[a-z\d]{5,8}|\d[a-z\d]{3})$/;
const table = (text) => new Map(text.split(' ').map((p) => p.split(':')));
/** What tools/gen_intl.mjs found out about tags. */
const about = require('internal/intl/tags'), languageAliases = table(about.languages), regionAliases = table(about.regions), signLanguages = table(about.signs), subdivisions = table(about.subdivisions);
// The parts of regions that fell apart.
const partsOfRegions = new Map(about.several.split(' ').map((p) => [p.split(':')[0], p.split(':')[1].split('+')]));
// Languages that were a variant of another, and variants that mean nothing any more.
const variantLanguages = table('art-lojban:jbo cel-gaulish:xtg zh-guoyu:zh zh-hakka:hak zh-xiang:hsn aa-saaho:ssy no-bokmal:nb no-nynorsk:nn hy-arevela:hy hy-arevmda:hyw');
const oldVariants = new Set(['lojban', 'saaho', 'bokmal', 'nynorsk', 'arevela', 'arevmda']);
const typeAliases = {
  __proto__: null, ca: table('islamicc:islamic-civil ethiopic-amete-alem:ethioaa gregorian:gregory'), ks: table('primary:level1 tertiary:level3'), ms: table('imperial:uksystem'),
  m0: table('names:prprname'), tz: table('cnckg:cnsha eire:iedub est:papty gmt0:gmt uct:utc zulu:utc usnavajo:usden aqams:nzakl cnhrb:cnsha cuba:cuhav egypt:egcai'), rg: subdivisions, sd: subdivisions,
};
const boolish = new Set(['kb', 'kc', 'kh', 'kk', 'kn']);

/** Splits a tag into its parts, all in lower case; undefined if it is not well formed. */
function parse(tag) {
  const parts = tag.toLowerCase().split('-');
  let i = 0;
  if (!isLanguage.test(parts[i])) return undefined;
  const out = { language: parts[i++], script: undefined, region: undefined, variants: [], extensions: [], keywords: undefined, attributes: [], transform: undefined, privateUse: undefined };
  if (i < parts.length && isScript.test(parts[i])) out.script = parts[i++];
  if (i < parts.length && isRegion.test(parts[i])) out.region = parts[i++];
  while (i < parts.length && isVariant.test(parts[i])) { if (out.variants.includes(parts[i])) return undefined; append(out.variants, parts[i++]); }
  const seen = new Set();
  while (i < parts.length) {
    const singleton = parts[i++];
    if (singleton.length !== 1 || !/[a-z\d]/.test(singleton) || seen.has(singleton)) return undefined;
    seen.add(singleton);
    const from = i;
    if (singleton === 'x') {
      while (i < parts.length && /^[a-z\d]{1,8}$/.test(parts[i])) i++;
      if (i === from || i < parts.length) return undefined;
      out.privateUse = parts.slice(from);
      break;
    }
    if (singleton === 'u') {
      while (i < parts.length && /^[a-z\d]{3,8}$/.test(parts[i])) append(out.attributes, parts[i++]);
      out.keywords = new Map();
      while (i < parts.length && /^[a-z\d][a-z]$/.test(parts[i])) {
        const key = parts[i++], at = i;
        while (i < parts.length && /^[a-z\d]{3,8}$/.test(parts[i])) i++;
        if (!out.keywords.has(key)) out.keywords.set(key, dashed(parts, at, i));
      }
      if (i === from) return undefined;
    } else if (singleton === 't') {
      const t = { language: undefined, fields: new Map() };
      if (i < parts.length && isLanguage.test(parts[i])) {
        const at = i++, variants = [];
        if (i < parts.length && isScript.test(parts[i])) i++;
        if (i < parts.length && isRegion.test(parts[i])) i++;
        while (i < parts.length && isVariant.test(parts[i])) { if (variants.includes(parts[i])) return undefined; append(variants, parts[i++]); }
        t.language = dashed(parts, at, i);
      }
      while (i < parts.length && /^[a-z]\d$/.test(parts[i])) {
        const key = parts[i++], at = i;
        while (i < parts.length && /^[a-z\d]{3,8}$/.test(parts[i])) i++;
        if (i === at) return undefined;
        if (!t.fields.has(key)) t.fields.set(key, dashed(parts, at, i));
      }
      if (i === from) return undefined;
      out.transform = t;
    } else {
      while (i < parts.length && /^[a-z\d]{2,8}$/.test(parts[i])) i++;
      if (i === from) return undefined;
      append(out.extensions, [singleton, dashed(parts, from, i)]);
    }
  }
  return out;
}
const title = (s) => s[0].toUpperCase() + s.slice(1);
/** Replaces what is out of date in a tag's language part. */
function update(p) {
  const alias = languageAliases.get(p.language);
  if (alias !== undefined) { const [language, more] = alias.split('-'); p.language = language; if (more?.length === 4) p.script ??= more; else if (more) p.region ??= more; }
  const sign = p.language === 'sgn' ? signLanguages.get(p.region) : undefined;
  if (sign !== undefined) { p.language = sign; p.region = undefined; }
  if (p.variants.length > 0) {
    const kept = new Set();
    for (const v of p.variants) {
      const language = variantLanguages.get(`${p.language}-${v}`);
      if (language !== undefined) p.language = language;
      else if (v === 'aaland') p.region ??= 'ax';
      else if (!oldVariants.has(v)) kept.add(v === 'heploc' ? 'alalc97' : v === 'polytoni' ? 'polyton' : v);
    }
    if (p.variants.includes('heploc')) kept.delete('hepburn');
    p.variants = sort([...kept]);
  }
  if (p.region !== undefined) {
    const parts = partsOfRegions.get(p.region);
    if (parts !== undefined) { const { region } = maximal({ language: p.language, script: p.script }); p.region = parts.includes(region) ? region : parts[0]; }
    else p.region = regionAliases.get(p.region) ?? p.region;
  }
  return p;
}
const plainTag = (p) => [p.language, p.script && title(p.script), p.region?.toUpperCase(), ...p.variants].filter(Boolean).reduce(dash, '');
const byKey = ([a], [b]) => (a < b ? -1 : 1);
/** The tag for parts, in canonical form. */
function build(p) {
  const extensions = p.extensions.map(([s, text]) => [s, `${s}-${text}`]);
  if (p.transform) {
    const { language, fields } = p.transform;
    append(extensions, ['t', ['t', language && plainTag(update(parse(language))).toLowerCase(), ...sort([...fields], byKey).map(([k, v]) => `${k}-${typeAliases[k]?.get(v) ?? v}`)].filter(Boolean).reduce(dash, '')]);
  }
  if (p.keywords && (p.keywords.size > 0 || p.attributes.length > 0)) {
    const words = sort([...p.keywords], byKey).map(([k, v]) => {
      v = typeAliases[k]?.get(v) ?? v;
      if (v === 'yes' && boolish.has(k)) v = 'true';
      return v === '' || v === 'true' ? k : `${k}-${v}`;
    });
    append(extensions, ['u', ['u', ...sort([...new Set(p.attributes)]), ...words].reduce(dash, '')]);
  }
  sort(extensions, byKey);
  return [plainTag(p), ...extensions.map(([, text]) => text), ...(p.privateUse ? ['x', ...p.privateUse] : [])].reduce(dash, '');
}
const badTag = () => new RangeError('Incorrect locale information provided');
function canonicalize(tag, bad = badTag) {
  // (V8 looks at some tags of two letters only)
  if (tag === 'bh' || tag === 'tw') return tag;
  const p = parse(tag);
  if (p === undefined) throw bad(tag);
  return build(update(p));
}
const badInList = (tag) => new RangeError(`Invalid language tag: ${tag}`);
/** `purpose` is the class that gets them, for errors. */
function canonicalizeList(locales, purpose = '') {
  asking = within ?? purpose; within = undefined;
  if (locales === undefined) return [];
  const out = [];
  if (typeof locales === 'string' || kinds.get(locales)?.kind === 'Locale') locales = [locales];
  if (locales === null) throw new TypeError('Cannot convert undefined or null to object');
  const list = Object(locales), length = Math.min(Math.max(Math.trunc(Number(list.length)) || 0, 0), Number.MAX_SAFE_INTEGER);
  for (let i = 0; i < length; i++) {
    if (!(i in list)) continue;
    const value = list[i];
    if (typeof value !== 'string' && (typeof value !== 'object' || value === null)) throw new TypeError('Language ID should be string or object.');
    const known = kinds.get(value), tag = known?.kind === 'Locale' ? known.tag : canonicalize(`${value}`, badInList);
    if (!out.includes(tag)) append(out, tag);
  }
  return out;
}

// ---- choosing

const available = new Set();
for (const line of shared.locales.split('|')) { const [language, ...more] = line.split(' '); available.add(language); for (const m of more) available.add(`${language}-${m}`); }
/** The locale of the environment, if there is data for it. */
let standard;
function defaultLocale() {
  if (standard === undefined) {
    const { env } = process, name = /^([a-z]{2,3})(?:[_-]([A-Z]{2}))?(?![A-Za-z])/.exec(env.LC_ALL || env.LC_MESSAGES || env.LANG || '');
    const tag = name && `${name[1]}${name[2] ? `-${name[2]}` : ''}`;
    standard = tag && bestAvailable(tag) === tag ? tag : 'en-US';
  }
  return standard;
}
/** What each class does not know of that: tags, or languages with all their tags. */
const missing = new Map(Object.entries(about.missing).map(([kind, list]) => [kind, new Set(list.split(' '))]));
const languageOf = (tag) => { const at = tag.indexOf('-'); return at === -1 ? tag : tag.slice(0, at); };
function isAvailable(tag, kind) {
  if (!available.has(tag)) return kind === 'PluralRules' && Object.hasOwn(about.plurals, tag);
  const without = missing.get(kind);
  return without === undefined || !(without.has(tag) || without.has(`${languageOf(tag)}*`));
}
/** The longest prefix of a tag (without extensions) that is available to a class. */
function bestAvailable(tag, kind) {
  for (let t = tag; ;) {
    if (isAvailable(t, kind)) return t;
    const at = t.lastIndexOf('-');
    if (at === -1) return t === 'no' ? 'nb' : undefined;
    t = t.slice(0, at);
  }
}
const withoutExtensions = (tag) => tag.replace(/-(?:[a-z\d]-.*)$/, '');
const loaded = new Map();
/** Names and patterns for a locale chosen by resolveLocale(). */
function dataFor(locale) {
  locale = withoutExtensions(locale);
  let data = loaded.get(locale);
  if (data !== undefined) return data;
  if (!available.has(locale)) return { ...dataFor('en'), language: locale, plurals: about.plurals[locale] };
  const language = locale.split('-')[0], [base, variants] = require('internal/builtins')(`internal/intl/locales/${language}`);
  if (locale === language) data = typeof base === 'string' ? unpack(base) : base;
  else {
    // 0 for the same as the language, =other for the same as another, or other^changes
    const text = variants[locale] || '=', at = text.indexOf('^');
    data = text[0] === '=' ? dataFor(text.slice(1) || language) : merge(dataFor(text.slice(0, at) || language), unpack(text.slice(at + 1)));
  }
  loaded.set(locale, data);
  return data;
}
/** Data is kept as JSON, deflated, as base64, after its length. */
const unpack = (text) => { const at = text.indexOf(':'); return JSON.parse(require('internal/intl/system').inflate(text.slice(at + 1), +text.slice(0, at))); };
/** Data with changes: null takes something away, and entries of a list such as "de:German|fr:French" go before the others (see lookup()). */
function merge(data, changes) {
  if (typeof changes === 'string' && changes[0] === '\x02' && typeof data === 'string') return `${changes.slice(1)}|${data}`;
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes) || data === null || typeof data !== 'object' || Array.isArray(data)) return changes;
  const out = { ...data };
  for (const k of Object.keys(changes)) if (changes[k] === null) delete out[k]; else out[k] = merge(data[k] ?? null, changes[k]);
  return out;
}
/**
 * Chooses a locale for a class of Intl. `keys` maps extension keys that count to a function (value, locale) saying
 * whether a value is supported; `options` holds values given as options, which win.
 */
function resolveLocale(kind, requested, options = {}, keys = {}) {
  let found, tag;
  for (const each of requested) if ((found = bestAvailable(withoutExtensions(each), kind)) !== undefined) { tag = each; break; }
  found ??= defaultLocale();
  const result = { __proto__: null, locale: found, dataLocale: found }, given = tag === undefined ? undefined : parse(tag).keywords, kept = [];
  for (const [key, supports] of Object.entries(keys)) {
    let value;
    if (given?.has(key)) {
      const v = canonicalType(key, given.get(key) || 'true');
      if (supports(v, found)) { value = v; append(kept, [key, v]); }
    }
    const option = options[key] === undefined ? undefined : canonicalType(key, options[key]);
    if (option !== undefined && option !== value && supports(option, found)) { value = option; const at = kept.findIndex(([k]) => k === key); if (at !== -1) kept.splice(at, 1); }
    result[key] = value;
  }
  if (kept.length > 0) result.locale = `${found}-u-${sort(kept, byKey).map(([k, v]) => (v === 'true' ? k : `${k}-${v}`)).reduce(dash, '')}`;
  return result;
}
const canonicalType = (key, value) => { value = value.toLowerCase(); return typeAliases[key]?.get(value) ?? value; };
const isType = (text) => /^[a-z\d]{3,8}(?:-[a-z\d]{3,8})*$/i.test(text);
function supportedLocalesOf(kind, locales, options) {
  const list = canonicalizeList(locales, `Intl.${kind}.supportedLocalesOf`);
  if (options !== undefined) getOption(coerceOptions(options), 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  return list.filter((tag) => bestAvailable(withoutExtensions(tag), kind) !== undefined);
}
/** Numbering systems whose digits are ten characters in a row, by the first. */
const digitSets = {
  __proto__: null, latn: 0x30, arab: 0x660, arabext: 0x6f0, adlm: 0x1e950, ahom: 0x11730, bali: 0x1b50, beng: 0x9e6, bhks: 0x11c50, brah: 0x11066, cakm: 0x11136, cham: 0xaa50, deva: 0x966, diak: 0x11950, fullwide: 0xff10, gara: 0x10d40, gong: 0x11da0, gonm: 0x11d50, gujr: 0xae6, gukh: 0x16130, guru: 0xa66, hmng: 0x16b50,
  hmnp: 0x1e140, java: 0xa9d0, kali: 0xa900, kawi: 0x11f50, khmr: 0x17e0, knda: 0xce6, krai: 0x16d70, lana: 0x1a80, lanatham: 0x1a90, laoo: 0xed0, lepc: 0x1c40, limb: 0x1946, mathbold: 0x1d7ce, mathdbl: 0x1d7d8, mathmono: 0x1d7f6, mathsanb: 0x1d7ec, mathsans: 0x1d7e2, mlym: 0xd66, modi: 0x11650, mong: 0x1810, mroo: 0x16a60, mtei: 0xabf0,
  mymr: 0x1040, mymrepka: 0x116da, mymrpao: 0x116d0, mymrshan: 0x1090, mymrtlng: 0xa9f0, nagm: 0x1e4f0, newa: 0x11450, nkoo: 0x7c0, olck: 0x1c50, onao: 0x1e5f1, orya: 0xb66, osma: 0x104a0, outlined: 0x1ccf0, rohg: 0x10d30, saur: 0xa8d0, segment: 0x1fbf0, shrd: 0x111d0, sind: 0x112f0, sinh: 0xde6, sora: 0x110f0, sund: 0x1bb0, sunu: 0x11bf0,
  takr: 0x116c0, talu: 0x19d0, tamldec: 0xbe6, telu: 0xc66, thai: 0xe50, tibt: 0xf20, tirh: 0x114d0, tnsa: 0x16ac0, tols: 0x11de0, vaii: 0xa620, wara: 0x118e0, wcho: 0x1e2f0, hanidec: -1,
};
const hanidec = [...'〇一二三四五六七八九'];
const isNumberingSystem = (name) => name in digitSets;
const digitsOf = (system) => (system === 'latn' ? undefined : system === 'hanidec' ? hanidec : Array.from({ length: 10 }, (_, i) => String.fromCodePoint(digitSets[system] + i)));

// ---- Intl.Locale

// The likely script and region of a language, for maximize() and minimize().
let likely;
function maximal(p) {
  const { language: l } = p, r = p.region === 'zz' && (l === 'und' || l === 'en') ? undefined : p.region, s = p.script === 'zzzz' ? undefined : p.script;
  if (s && r && l !== 'und') return p;
  if (likely === undefined) {
    const [groups, more] = unpack(require('internal/intl/likely'));
    likely = new Map(Object.entries(more).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]));
    for (const group of groups.split(';')) { const [rest, languages] = group.toLowerCase().split(':'); for (const x of languages.split(' ')) likely.set(x, `${x}-${rest}`); }
  }
  const hit = (s && r && likely.get(`${l}-${s}-${r}`)) ?? (s && (likely.get(`${l}-${s}`) ?? (l === 'und' ? `en-${s}-us` : undefined))) ?? (r && likely.get(`${l}-${r}`)) ?? (l === 'und' ? 'en-latn-us' : likely.get(l));
  if (hit === undefined) return p;
  const [language, script, region] = hit.split('-');
  return { ...p, language, script: s ?? script, region: r ?? region };
}
const sameLanguage = (a, b) => a.language === b.language && a.script === b.script && a.region === b.region;

const badKey = (name, value) => new RangeError(`Value ${value} out of range for Intl.Locale options property ${name}`);
const weekday = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
class Locale {
  constructor(tag, options = undefined) {
    if (typeof tag !== 'string' && (typeof tag !== 'object' || tag === null)) throw new TypeError('First argument to Intl.Locale constructor can\'t be empty or missing');
    const known = kinds.get(tag);
    asking = 'locale';
    tag = known?.kind === 'Locale' ? known.tag : `${tag}`;
    if (tag === '') throw new RangeError('First argument to Intl.Locale constructor can\'t be empty or missing');
    const o = coerceOptions(options), p = parse(tag);
    if (p === undefined) throw badTag(tag);
    const read = (name, test, fix = (v) => v.toLowerCase()) => { const v = getOption(o, name, 'string'); if (v === undefined) return undefined; if (!test(v)) throw badKey(name, v); return fix(v); };
    const language = read('language', (v) => isLanguage.test(v.toLowerCase())), script = read('script', (v) => isScript.test(v.toLowerCase())), region = read('region', (v) => isRegion.test(v.toLowerCase()));
    const variants = read('variants', (v) => { const l = v.toLowerCase().split('-'); return l.every((x) => isVariant.test(x)) && new Set(l).size === l.length; });
    update(p);
    if (language) p.language = language;
    if (script) p.script = script;
    if (region) p.region = region;
    if (variants) p.variants = variants.split('-');
    update(p);
    const set = (key, value) => { if (value !== undefined) (p.keywords ??= new Map()).set(key, value); };
    set('ca', read('calendar', isType));
    set('co', read('collation', isType));
    let first = o.firstDayOfWeek;
    if (first !== undefined) {
      first = `${first}`;
      first = { 0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat', 7: 'sun' }[first] ?? first;
      if (!isType(first)) throw badKey('firstDayOfWeek', first);
      set('fw', first.toLowerCase());
    }
    set('hc', getOption(o, 'hourCycle', 'string', ['h11', 'h12', 'h23', 'h24']));
    set('kf', getOption(o, 'caseFirst', 'string', ['upper', 'lower', 'false']));
    const numeric = getOption(o, 'numeric', 'boolean');
    set('kn', numeric === undefined ? undefined : `${numeric}`);
    set('nu', read('numberingSystem', isType));
    const final = build(p);
    adopt(this, new.target, Locale, { kind: 'Locale', tag: final, parts: parse(final) });
  }
}
const partsOf = (locale, name) => slotsOf(locale, 'Locale', name).parts;
const keyword = (locale, name, key) => { const v = partsOf(locale, name).keywords?.get(key); return v === '' ? (key === 'kn' ? 'true' : v) : v; };
const make = (parts) => new Locale(build(parts));
/** The region that counts for customs: that of rg, of the tag, of sd, or the likely one. */
const noRegions = new Set(['eu', 'ez', 'qo', 'un', 'xa', 'xb', 'zz']);
const regionOf = (p) => { const part = (key) => { const r = /^[a-z]{2}/.exec(p.keywords?.get(key) ?? '')?.[0]; return noRegions.has(r) || regionAliases.has(r) || partsOfRegions.has(r) ? undefined : r; }; return part('rg') ?? p.region ?? part('sd') ?? maximal(p).region ?? '001'; };
/** What a region has of `groups`: { "": what most have, other: "xx yy" }. */
const ofRegion = (groups, region) => { for (const k of Object.keys(groups)) if (k !== '' && ` ${groups[k]} `.includes(` ${region} `)) return k; return groups['']; };
/** What `table` has for a tag, or for the longest prefix of it. */
const ofTag = (table, tag) => { for (let t = tag; ;) { if (Object.hasOwn(table, t)) return table[t]; const at = t.lastIndexOf('-'); if (at === -1) return undefined; t = t.slice(0, at); } };
const collationsOf = (tag) => (ofTag(about.collations, tag) ?? about.rootCollations).split('+');
const ownHours = table(about.hoursOwn), rightToLeft = new Set(about.rightToLeft.split(' '));
const isPunctuationIgnored = (locale) => ` ${about.punctuation} `.includes(` ${locale} `);
define(Locale.prototype, {
  toString() { return slotsOf(this, 'Locale', 'toString').tag; },
  maximize() { return make(maximal(partsOf(this, 'maximize'))); },
  minimize() {
    const p = partsOf(this, 'minimize'), full = maximal(p), base = { ...full };
    for (const trial of [{ ...base, script: undefined, region: undefined }, { ...base, script: undefined }, { ...base, region: undefined }]) if (sameLanguage(maximal(trial), full)) return make(trial);
    return make(full);
  },
  get language() { return partsOf(this, 'language').language; },
  get script() { const { script } = partsOf(this, 'script'); return script && title(script); },
  get region() { return partsOf(this, 'region').region?.toUpperCase(); },
  get baseName() { return plainTag(partsOf(this, 'baseName')); },
  get calendar() { return keyword(this, 'calendar', 'ca'); },
  get caseFirst() { return keyword(this, 'caseFirst', 'kf'); },
  get collation() { return keyword(this, 'collation', 'co'); },
  get firstDayOfWeek() { return keyword(this, 'firstDayOfWeek', 'fw'); },
  get hourCycle() { return keyword(this, 'hourCycle', 'hc'); },
  get numeric() { return keyword(this, 'numeric', 'kn') === 'true'; },
  get numberingSystem() { return keyword(this, 'numberingSystem', 'nu'); },
  get variants() { const { variants } = partsOf(this, 'variants'); return variants.length > 0 ? variants.join('-') : undefined; },
  getCalendars() { const v = keyword(this, 'getCalendars', 'ca'); return v ? [canonicalType('ca', v)] : require('internal/intl/calendar').calendarsOfRegion(regionOf(partsOf(this, 'getCalendars')).toUpperCase()); },
  getCollations() { const v = keyword(this, 'getCollations', 'co'); return v ? [v] : collationsOf(plainTag(partsOf(this, 'getCollations'))); },
  getHourCycles() {
    const v = keyword(this, 'getHourCycles', 'hc');
    if (v) return [v];
    const p = partsOf(this, 'getHourCycles'), region = p.region === 'zz' && p.language === 'und' ? 'us' : regionOf(p);
    return (ownHours.get(`${maximal(p).language}-${region}`) ?? ofRegion(about.hours, region.toUpperCase())).split('+');
  },
  getNumberingSystems() { const v = keyword(this, 'getNumberingSystems', 'nu'), found = v !== undefined ? undefined : bestAvailable(plainTag(partsOf(this, 'getNumberingSystems')), 'NumberFormat'); return [v ?? (found === undefined ? 'latn' : dataFor(found).numberingSystem)]; },
  getTimeZones() { const { region } = partsOf(this, 'getTimeZones'); return region === undefined ? undefined : region === '001' ? about.worldZones.split(' ') : require('internal/intl/zones').zonesOfRegion(region.toUpperCase()); },
  getTextInfo() { return { direction: rightToLeft.has(maximal(partsOf(this, 'getTextInfo')).script) ? 'rtl' : 'ltr' }; },
  getWeekInfo() {
    const p = partsOf(this, 'getWeekInfo'), given = weekday[p.keywords?.get('fw')], [first, weekend] = ofRegion(about.weeks, regionOf(p).toUpperCase()).split('/');
    return { firstDay: given ?? Number(first), weekend: weekend.split('+').map(Number) };
  },
  [Symbol.toStringTag]: 'Intl.Locale',
});

module.exports = { append, adopt, keep, kinds, incompatible, slotsOf, define, getOption, numberOption, optionsObject, coerceOptions, parse, canonicalize, canonicalizeList, during, resolveLocale, dataFor, unpack, merge, supportedLocalesOf, isType, isNumberingSystem, digitsOf, digitSets, defaultLocale, Locale, title, isLanguage, isScript, isRegion, isPunctuationIgnored, collationsOf, about };
