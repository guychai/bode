'use strict';
// Language tags (BCP 47, UTS 35), the choice of a locale, and Intl.Locale.
const shared = require('internal/intl/shared');

const kinds = new WeakMap(); // Intl objects -> { kind, ...slots }
/** The slots of an Intl object of some kind; throws for anything else. */
function slotsOf(value, kind, method) {
  const s = value !== null && typeof value === 'object' ? kinds.get(value) : undefined;
  if (s === undefined || s.kind !== kind) throw new TypeError(`Method Intl.${kind}.prototype.${method} called on incompatible receiver ${typeof value === 'symbol' ? value.toString() : typeof value === 'object' && value !== null ? '#<Object>' : String(value)}`);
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

function getOption(options, name, type, values, fallback) {
  let value = options[name];
  if (value === undefined) return fallback;
  value = type === 'boolean' ? Boolean(value) : `${typeof value === 'symbol' ? fail(value) : value}`;
  if (values !== undefined && !values.includes(value)) throw new RangeError(`Value ${value} out of range for Intl options property ${name}`);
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
  if (options === null) throw new TypeError('Cannot convert undefined or null to object');
  return Object(options);
};

// ---- tags

// What programs do to the methods of arrays does not matter to these.
const dash = (text, part) => (text === '' ? part : `${text}-${part}`);
function dashed(parts, from, to) { let out = ''; for (let i = from; i < to; i++) out = dash(out, parts[i]); return out; }
const append = (list, value) => { Object.defineProperty(list, list.length, { __proto__: null, value, writable: true, enumerable: true, configurable: true }); };

const isLanguage = /^(?:[a-z]{2,3}|[a-z]{5,8})$/, isScript = /^[a-z]{4}$/, isRegion = /^(?:[a-z]{2}|\d{3})$/, isVariant = /^(?:[a-z\d]{5,8}|\d[a-z\d]{3})$/;
const table = (text) => new Map(text.split(' ').map((p) => p.split(':')));
const languageAliases = table('aar:aa abk:ab afr:af aka:ak alb:sq amh:am ara:ar arg:an arm:hy asm:as ava:av ave:ae aym:ay aze:az bak:ba bam:bm baq:eu bel:be ben:bn bis:bi bod:bo bos:bs bre:br bul:bg bur:my cat:ca ces:cs cha:ch che:ce chi:zh chu:cu chv:cv cor:kw cos:co cre:cr cym:cy cze:cs dan:da div:dv dut:nl dzo:dz ell:el epo:eo est:et eus:eu ewe:ee fao:fo fas:fa fij:fj fin:fi fre:fr fry:fy ful:ff geo:ka ger:de gla:gd gle:ga glg:gl glv:gv gre:el grn:gn guj:gu hat:ht hau:ha her:hz hin:hi hmo:ho hrv:hr hun:hu hye:hy ibo:ig ice:is ido:io iii:ii iku:iu ile:ie ina:ia ind:id ipk:ik isl:is jav:jv kal:kl kan:kn kas:ks kat:ka kau:kr kaz:kk khm:km kik:ki kin:rw kir:ky kom:kv kon:kg kor:ko kua:kj kur:ku lao:lo lat:la lav:lv lim:li lin:ln lit:lt ltz:lb lub:lu lug:lg mac:mk mah:mh mal:ml mao:mi mar:mr may:ms mkd:mk mlg:mg mlt:mt mon:mn mri:mi msa:ms mya:my nau:na nav:nv nbl:nr nde:nd ndo:ng nep:ne nld:nl nno:nn nob:nb nor:no nya:ny oci:oc oji:oj ori:or orm:om oss:os pan:pa per:fa pli:pi pol:pl pus:ps que:qu roh:rm ron:ro rum:ro run:rn sag:sg san:sa sin:si slk:sk slo:sk slv:sl sme:se smo:sm sna:sn snd:sd som:so sot:st sqi:sq srd:sc srp:sr ssw:ss sun:su swa:sw swe:sv tah:ty tam:ta tat:tt tel:te tgk:tg tgl:fil tha:th tib:bo tir:ti ton:to tsn:tn tso:ts tuk:tk tur:tr uig:ug ukr:uk urd:ur ven:ve vie:vi vol:vo wel:cy wln:wa wol:wo xho:xh yid:yi yor:yo zha:za zul:zu iw:he in:id ji:yi jw:jv mo:ro tl:fil sh:sr-latn cmn:zh aju:jrb als:sq arb:ar ayr:ay azj:az bcc:bal bcl:bik bxk:luy bxr:bua cld:syr dgo:doi dhd:mwr dik:din diq:zza lbk:bnc ekk:et emk:man esk:ik fat:ak fuc:ff gaz:om gbo:grb gno:gon gug:gn gya:gba hdn:hai hea:hmn ike:iu kmr:ku knc:kr kng:kg knn:kok kpv:kv lvs:lv mhr:chm mup:raj khk:mn npi:ne ojg:oj ory:or pbu:ps pes:fa plt:mg pnb:lah quz:qu rmy:rom spy:kln src:sc swh:sw ttq:tmh tw:ak twi:ak umu:del uzn:uz xpe:kpe xsl:den ydd:yi zai:zap zsm:ms zyb:za eng:en deu:de fra:fr spa:es ita:it rus:ru jpn:ja zho:zh por:pt aar:aa heb:he prs:fa-af tnf:fa-af swc:sw-cd cnr:sr-me drh:mn hbs:sr-latn');
const regionAliases = table('bu:mm dd:de fx:fr tp:tl yd:ye zr:cd uk:gb ct:ki dy:bj fq:aq hv:bf jt:um mi:um nh:vu nq:aq pu:um pz:pa qu:eu rh:zw vd:vn wk:um 840:us 276:de 250:fr 826:gb 724:es 380:it 392:jp 156:cn 643:ru 076:br 124:ca 036:au 356:in 484:mx 554:nz 040:at 756:ch 056:be 528:nl 752:se 578:no 208:dk 246:fi 616:pl 203:cz 703:sk 348:hu 642:ro 300:gr 792:tr 376:il 818:eg 682:sa 410:kr 158:tw 344:hk 702:sg 704:vn 360:id 764:th 458:my 608:ph 710:za 566:ng 404:ke 032:ar 152:cl 170:co 604:pe 862:ve 372:ie 620:pt 804:ua 112:by 172:ru 200:cz 530:cw 532:cw 582:fm 810:ru 830:je 833:im 890:rs 891:rs 280:de 278:de 736:sd 230:et 249:fr 062:034 720:ye 886:ye 958:aa an:cw cs:rs yu:rs su:ru nt:sa pc:fm');
const variantAliases = table('heploc:alalc97 polytoni:polyton');
// Tags whose meaning is not that of their parts.
const wholeTags = table('art-lojban:jbo cel-gaulish:xtg zh-guoyu:zh zh-hakka:hak zh-xiang:hsn sgn-gr:gss ja-latn-hepburn-heploc:ja-Latn-alalc97 hy-arevela:hy hy-arevmda:hyw');
const typeAliases = {
  __proto__: null, ca: table('islamicc:islamic-civil ethiopic-amete-alem:ethioaa gregorian:gregory'), ks: table('primary:level1 tertiary:level3'), ms: table('imperial:uksystem'),
  m0: table('names:prprname'), tz: table('cnckg:cnsha eire:iedub est:papty gmt0:gmt uct:utc zulu:utc usnavajo:usden aqams:nzakl cnhrb:cnsha cuba:cuhav egypt:egcai'), rg: undefined, sd: undefined,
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
  while (i < parts.length && isVariant.test(parts[i])) { if (out.variants.includes(parts[i])) return undefined; out.variants.push(parts[i++]); }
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
      while (i < parts.length && /^[a-z\d]{3,8}$/.test(parts[i])) out.attributes.push(parts[i++]);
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
        while (i < parts.length && isVariant.test(parts[i])) { if (variants.includes(parts[i])) return undefined; variants.push(parts[i++]); }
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
      out.extensions.push([singleton, dashed(parts, from, i)]);
    }
  }
  return out;
}
const title = (s) => s[0].toUpperCase() + s.slice(1);
/** Replaces what is out of date in a tag's language part. */
function update(p) {
  const plain = [p.language, p.script, p.region, ...p.variants].filter(Boolean).reduce(dash, ''), whole = wholeTags.get(plain) ?? (p.variants.length > 0 ? wholeTags.get([p.language, ...p.variants].join('-')) : undefined);
  if (whole !== undefined) { const q = parse(whole); p.language = q.language; p.script = q.script ?? p.script; p.region = p.language === 'gss' ? undefined : q.region ?? p.region; p.variants = q.variants; }
  const alias = languageAliases.get(p.language);
  if (alias !== undefined) { const [language, more] = alias.split('-'); p.language = language; if (more?.length === 4) p.script ??= more; else if (more) p.region ??= more; }
  if (p.region !== undefined) {
    if (p.region === 'su' || p.region === '810') { const { region } = maximal({ language: p.language, script: p.script }); p.region = ['am', 'az', 'by', 'ee', 'ge', 'kz', 'kg', 'lv', 'lt', 'md', 'tj', 'tm', 'ua', 'uz'].includes(region) ? region : 'ru'; }
    else p.region = regionAliases.get(p.region) ?? p.region;
  }
  p.variants = p.variants.map((v) => variantAliases.get(v) ?? v).sort();
  return p;
}
const plainTag = (p) => [p.language, p.script && title(p.script), p.region?.toUpperCase(), ...p.variants].filter(Boolean).reduce(dash, '');
/** The tag for parts, in canonical form. */
function build(p) {
  const extensions = p.extensions.map(([s, text]) => [s, `${s}-${text}`]);
  if (p.transform) {
    const { language, fields } = p.transform;
    extensions.push(['t', ['t', language && plainTag(update(parse(language))).toLowerCase(), ...[...fields].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}-${typeAliases[k]?.get(v) ?? v}`)].filter(Boolean).reduce(dash, '')]);
  }
  if (p.keywords && (p.keywords.size > 0 || p.attributes.length > 0)) {
    const words = [...p.keywords].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => {
      v = typeAliases[k]?.get(v) ?? v;
      if (v === 'yes' && boolish.has(k)) v = 'true';
      return v === '' || v === 'true' ? k : `${k}-${v}`;
    });
    extensions.push(['u', ['u', ...[...new Set(p.attributes)].sort(), ...words].reduce(dash, '')]);
  }
  extensions.sort(([a], [b]) => (a < b ? -1 : 1));
  return [plainTag(p), ...extensions.map(([, text]) => text), ...(p.privateUse ? ['x', ...p.privateUse] : [])].reduce(dash, '');
}
const badTag = (tag) => new RangeError(`Incorrect locale information provided${tag === undefined ? '' : ''}`);
function canonicalize(tag) {
  const p = parse(tag);
  if (p === undefined) throw badTag(tag);
  return build(update(p));
}
function canonicalizeList(locales) {
  if (locales === undefined) return [];
  const out = [];
  if (typeof locales === 'string' || kinds.get(locales)?.kind === 'Locale') locales = [locales];
  if (locales === null) throw new TypeError('Cannot convert undefined or null to object');
  const list = Object(locales), length = Math.min(Math.max(Math.trunc(Number(list.length)) || 0, 0), Number.MAX_SAFE_INTEGER);
  for (let i = 0; i < length; i++) {
    if (!(i in list)) continue;
    const value = list[i];
    if (typeof value !== 'string' && (typeof value !== 'object' || value === null)) throw new TypeError('Incorrect locale information provided');
    const known = kinds.get(value), tag = known?.kind === 'Locale' ? known.tag : canonicalize(`${value}`);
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
/** The longest prefix of a tag (without extensions) that is available. */
function bestAvailable(tag) {
  for (let t = tag; ;) {
    if (available.has(t)) return t;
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
/** Data with changes: null takes something away. */
function merge(data, changes) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes) || data === null || typeof data !== 'object' || Array.isArray(data)) return changes;
  const out = { ...data };
  for (const k of Object.keys(changes)) if (changes[k] === null) delete out[k]; else out[k] = merge(data[k] ?? null, changes[k]);
  return out;
}
/**
 * Chooses a locale. `keys` maps extension keys that count to a function (value, locale) saying
 * whether a value is supported; `options` holds values given as options, which win.
 */
function resolveLocale(requested, options = {}, keys = {}) {
  let found, tag;
  for (const each of requested) if ((found = bestAvailable(withoutExtensions(each))) !== undefined) { tag = each; break; }
  found ??= defaultLocale();
  const result = { __proto__: null, locale: found, dataLocale: found }, given = tag === undefined ? undefined : parse(tag).keywords, kept = [];
  for (const [key, supports] of Object.entries(keys)) {
    let value;
    if (given?.has(key)) {
      const v = canonicalType(key, given.get(key) || 'true');
      if (supports(v, found)) { value = v; kept.push([key, v]); }
    }
    const option = options[key] === undefined ? undefined : canonicalType(key, options[key]);
    if (option !== undefined && option !== value && supports(option, found)) { value = option; const at = kept.findIndex(([k]) => k === key); if (at !== -1) kept.splice(at, 1); }
    result[key] = value;
  }
  if (kept.length > 0) result.locale = `${found}-u-${kept.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => (v === 'true' ? k : `${k}-${v}`)).reduce(dash, '')}`;
  return result;
}
const canonicalType = (key, value) => { value = value.toLowerCase(); return typeAliases[key]?.get(value) ?? value; };
const isType = (text) => /^[a-z\d]{3,8}(?:-[a-z\d]{3,8})*$/i.test(text);
function supportedLocalesOf(locales, options) {
  const list = canonicalizeList(locales);
  if (options !== undefined) getOption(coerceOptions(options), 'localeMatcher', 'string', ['lookup', 'best fit'], 'best fit');
  return list.filter((tag) => bestAvailable(withoutExtensions(tag)) !== undefined);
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
const likely = table('aa:Latn-ET af:Latn-ZA ak:Latn-GH am:Ethi-ET ar:Arab-EG as:Beng-IN ast:Latn-ES az:Latn-AZ be:Cyrl-BY bg:Cyrl-BG bm:Latn-ML bn:Beng-BD bo:Tibt-CN br:Latn-FR bs:Latn-BA ca:Latn-ES ceb:Latn-PH chr:Cher-US cs:Latn-CZ cy:Latn-GB da:Latn-DK de:Latn-DE dv:Thaa-MV dz:Tibt-BT ee:Latn-GH el:Grek-GR en:Latn-US eo:Latn-001 es:Latn-ES et:Latn-EE eu:Latn-ES fa:Arab-IR ff:Latn-SN fi:Latn-FI fil:Latn-PH fo:Latn-FO fr:Latn-FR fur:Latn-IT fy:Latn-NL ga:Latn-IE gd:Latn-GB gl:Latn-ES gsw:Latn-CH gu:Gujr-IN ha:Latn-NG haw:Latn-US he:Hebr-IL hi:Deva-IN hr:Latn-HR hu:Latn-HU hy:Armn-AM ia:Latn-001 id:Latn-ID ig:Latn-NG is:Latn-IS it:Latn-IT ja:Jpan-JP jv:Latn-ID ka:Geor-GE kk:Cyrl-KZ km:Khmr-KH kn:Knda-IN ko:Kore-KR ku:Latn-TR ky:Cyrl-KG lb:Latn-LU lo:Laoo-LA lt:Latn-LT lv:Latn-LV mg:Latn-MG mi:Latn-NZ mk:Cyrl-MK ml:Mlym-IN mn:Cyrl-MN mr:Deva-IN ms:Latn-MY mt:Latn-MT my:Mymr-MM nb:Latn-NO ne:Deva-NP nl:Latn-NL nn:Latn-NO no:Latn-NO om:Latn-ET or:Orya-IN pa:Guru-IN pl:Latn-PL ps:Arab-AF pt:Latn-BR qu:Latn-PE rm:Latn-CH ro:Latn-RO ru:Cyrl-RU rw:Latn-RW sd:Arab-PK se:Latn-NO si:Sinh-LK sk:Latn-SK sl:Latn-SI sn:Latn-ZW so:Latn-SO sq:Latn-AL sr:Cyrl-RS sv:Latn-SE sw:Latn-TZ ta:Taml-IN te:Telu-IN tg:Cyrl-TJ th:Thai-TH ti:Ethi-ET tk:Latn-TM to:Latn-TO tr:Latn-TR tt:Cyrl-RU ug:Arab-CN uk:Cyrl-UA ur:Arab-PK uz:Latn-UZ vi:Latn-VN wo:Latn-SN xh:Latn-ZA yi:Hebr-UA yo:Latn-NG yue:Hant-HK zh:Hans-CN zu:Latn-ZA zh-tw:Hant-TW zh-hk:Hant-HK zh-mo:Hant-MO zh-hant:Hant-TW az-ir:Arab-IR az-arab:Arab-IR sr-me:Latn-ME sr-latn:Latn-RS pa-pk:Arab-PK pa-arab:Arab-PK uz-af:Arab-AF uz-cyrl:Cyrl-UZ mn-cn:Mong-CN mn-mong:Mong-CN kk-cn:Arab-CN ku-iq:Arab-IQ yue-cn:Hans-CN yue-hans:Hans-CN jbo:Latn-001 en-shaw:Shaw-GB und:en-Latn-US und-armn:hy-Armn-AM und-geor:ka-Geor-GE und-hebr:he-Hebr-IL und-grek:el-Grek-GR und-deva:hi-Deva-IN und-hang:ko-Hang-KR und-kore:ko-Kore-KR und-jpan:ja-Jpan-JP und-beng:bn-Beng-BD und-taml:ta-Taml-IN und-latn:en-Latn-US und-cyrl:ru-Cyrl-RU und-arab:ar-Arab-EG und-hant:zh-Hant-TW und-hans:zh-Hans-CN und-thai:th-Thai-TH und-419:es-Latn-419 und-150:en-Latn-150 und-at:de-Latn-AT und-de:de-Latn-DE und-fr:fr-Latn-FR und-jp:ja-Jpan-JP und-cn:zh-Hans-CN und-tw:zh-Hant-TW und-ru:ru-Cyrl-RU und-br:pt-Latn-BR und-es:es-Latn-ES und-it:it-Latn-IT und-us:en-Latn-US und-gb:en-Latn-GB und-in:hi-Deva-IN');
function maximal(p) {
  const { language: l, script: s, region: r } = p;
  const hit = (r && likely.get(`${l}-${r}`)) ?? (s && likely.get(`${l}-${s}`)) ?? (s && likely.get(l) && !likely.get(l).toLowerCase().startsWith(s) ? likely.get(`und-${s}`) : undefined) ?? likely.get(l);
  if (hit === undefined) return p;
  const parts = hit.toLowerCase().split('-'), [language, script, region] = parts.length === 3 ? parts : [l, ...parts];
  return { ...p, language: l === 'und' ? language : l, script: s ?? script, region: r ?? region };
}
const sameLanguage = (a, b) => a.language === b.language && a.script === b.script && a.region === b.region;

const badKey = (name, value) => new RangeError(`Value ${value} out of range for Intl.Locale options property ${name}`);
const weekday = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
class Locale {
  constructor(tag, options = undefined) {
    if (typeof tag !== 'string' && (typeof tag !== 'object' || tag === null)) throw new TypeError('First argument to Intl.Locale constructor can\'t be empty or missing');
    const known = kinds.get(tag);
    tag = known?.kind === 'Locale' ? known.tag : `${tag}`;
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
    kinds.set(this, { kind: 'Locale', tag: final, parts: parse(final) });
  }
}
const partsOf = (locale, name) => slotsOf(locale, 'Locale', name).parts;
const keyword = (locale, name, key) => { const v = partsOf(locale, name).keywords?.get(key); return v === '' ? (key === 'kn' ? 'true' : v) : v; };
const make = (parts) => new Locale(build(parts));
/** The region that counts for customs: that of rg, of the tag, of sd, or the likely one. */
const regionOf = (p) => { const part = (key) => /^([a-z]{2}|\d{3})/.exec(p.keywords?.get(key) ?? '')?.[1]; return part('rg') ?? p.region ?? part('sd') ?? maximal(p).region ?? '001'; };
const sundayFirst = new Set('ag as au bd br bs bt bw bz ca cn co dm do et gt gu hk hn id il in jm jp ke kh kr la mh mm mo mt mx mz ni np pa pe ph pk pr pt py sa sg sv th tt tw um us ve vi ws ye za zw'.split(' ')), saturdayFirst = new Set('ae af bh dj dz eg iq ir jo kw ly om qa sd sy'.split(' '));
define(Locale.prototype, {
  maximize() { return make(maximal(partsOf(this, 'maximize'))); },
  minimize() {
    const p = partsOf(this, 'minimize'), full = maximal(p), base = { ...full };
    for (const trial of [{ ...base, script: undefined, region: undefined }, { ...base, script: undefined }, { ...base, region: undefined }]) if (sameLanguage(maximal(trial), full)) return make(trial);
    return make(full);
  },
  toString() { return slotsOf(this, 'Locale', 'toString').tag; },
  get baseName() { return plainTag(partsOf(this, 'baseName')); },
  get calendar() { return keyword(this, 'calendar', 'ca'); },
  get caseFirst() { return keyword(this, 'caseFirst', 'kf'); },
  get collation() { return keyword(this, 'collation', 'co'); },
  get firstDayOfWeek() { return keyword(this, 'firstDayOfWeek', 'fw'); },
  get hourCycle() { return keyword(this, 'hourCycle', 'hc'); },
  get numeric() { return keyword(this, 'numeric', 'kn') === 'true'; },
  get numberingSystem() { return keyword(this, 'numberingSystem', 'nu'); },
  get language() { return partsOf(this, 'language').language; },
  get script() { const { script } = partsOf(this, 'script'); return script && title(script); },
  get region() { return partsOf(this, 'region').region?.toUpperCase(); },
  get variants() { const { variants } = partsOf(this, 'variants'); return variants.length > 0 ? variants.join('-') : undefined; },
  getCalendars() { const v = keyword(this, 'getCalendars', 'ca'); return [v ?? 'gregory']; },
  getCollations() { const v = keyword(this, 'getCollations', 'co'); return v ? [v] : ['emoji', 'eor']; },
  getHourCycles() { const v = keyword(this, 'getHourCycles', 'hc'); if (v) return [v]; const p = partsOf(this, 'getHourCycles'), found = bestAvailable(plainTag({ ...p, variants: [], region: regionOf(p) })); return [found && dataFor(found).dates.h12 ? 'h12' : 'h23']; },
  getNumberingSystems() { const v = keyword(this, 'getNumberingSystems', 'nu'); return [v ?? 'latn']; },
  getTimeZones() { const { region } = partsOf(this, 'getTimeZones'); return region === undefined ? undefined : require('internal/intl/zones').zonesOfRegion(region.toUpperCase()); },
  getTextInfo() { return { direction: new Set(['arab', 'hebr', 'thaa', 'syrc', 'nkoo', 'adlm', 'rohg']).has(maximal(partsOf(this, 'getTextInfo')).script) ? 'rtl' : 'ltr' }; },
  getWeekInfo() {
    const p = partsOf(this, 'getWeekInfo'), region = regionOf(p), given = weekday[p.keywords?.get('fw')];
    const weekend = saturdayFirst.has(region) && region !== 'dj' ? [5, 6] : region === 'il' || region === 'sa' || region === 'ye' ? [5, 6] : region === 'in' || region === 'ug' ? [7] : [6, 7];
    return { firstDay: given ?? (sundayFirst.has(region) ? 7 : saturdayFirst.has(region) ? 6 : region === 'mv' ? 5 : 1), weekend };
  },
  [Symbol.toStringTag]: 'Intl.Locale',
});

module.exports = { kinds, slotsOf, define, getOption, numberOption, optionsObject, coerceOptions, parse, canonicalize, canonicalizeList, resolveLocale, dataFor, supportedLocalesOf, isType, isNumberingSystem, digitsOf, digitSets, defaultLocale, Locale, title, isLanguage, isScript, isRegion };
