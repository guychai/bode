'use strict';
// How the languages write dates: the data that tools/gen_dates.mjs takes from ICU's bundles, the choice of a pattern for the fields that are wanted, and of
// one for two times. Both follow ICU's DateTimePatternGenerator and DateIntervalFormat closely (see NOTICE), as only then the same comes out in every case.
const { append } = require('internal/intl/locale');

// ---- data

const root = require('internal/builtins')('internal/intl/dates/root'), files = new Map();
/** One of the two parts of a language's file, unpacked: { bundle: what it says }. */
function part(language, which) {
  let file = files.get(language);
  if (file === undefined) files.set(language, file = { __proto__: null, ...(language === 'root' ? root : require('internal/builtins')(`internal/intl/dates/${language}`)) });
  if (typeof file[which] === 'string') file[which] = require('internal/intl/locale').unpack(file[which]);
  return file[which];
}
/** What a bundle says itself about a calendar (or "fields"). */
function own(bundle, calendar) {
  const at = bundle.indexOf('_'), usual = calendar === 'gregorian' || calendar === 'fields' || calendar === 'default';
  return part(at === -1 ? bundle : bundle.slice(0, at), usual ? 'usual' : 'others')[bundle]?.[calendar];
}
let parents, bundles;
const chains = new Map();
/** The bundles that count for a locale, the nearest first. */
function chainOf(tag) {
  let chain = chains.get(tag);
  if (chain !== undefined) return chain;
  if (parents === undefined) {
    parents = new Map();
    for (const parent of Object.keys(root.parents)) for (const name of root.parents[parent].split(' ')) parents.set(name, parent);
  }
  chain = [];
  for (let name = tag.replace(/-/g, '_'); name !== 'root';) {
    const parent = parents.get(name);
    if (parent?.[0] === '=') { name = parent.slice(1); continue; }
    append(chain, name);
    const at = name.lastIndexOf('_');
    name = parent ?? (at === -1 ? 'root' : name.slice(0, at));
  }
  append(chain, 'root');
  chains.set(tag, chain);
  return chain;
}
const isAlias = (v) => typeof v === 'string' && v[0] === '@';
/** Where an alias leads to that stands in a table of `calendar`. Within a calendar it means the one that was asked for (`first`), which may have more than the one its names come from. */
const target = (alias, calendar, first) => (alias.startsWith(`@${calendar}/`) ? first + alias.slice(calendar.length + 1) : alias.slice(1));
/** The first thing that a bundle has at a place such as "gregorian/monthNames/format/wide". */
function find(chain, place, first = place.slice(0, place.indexOf('/'))) {
  const path = place.split('/');
  for (const bundle of chain) {
    let v = own(bundle, path[0]);
    for (let i = 1; i < path.length && v !== undefined; i++) {
      v = v[path[i]];
      if (isAlias(v)) return find(chain, [target(v, path[0], first), ...path.slice(i + 1)].join('/'), first);
    }
    if (v !== undefined) return v;
  }
  return undefined;
}
/** A table with what any of the bundles has in it. */
function merged(chain, place, first = place.slice(0, place.indexOf('/'))) {
  const out = { __proto__: null };
  const add = (from) => { for (const k of Object.keys(from)) out[k] ??= from[k]; }, path = place.split('/');
  for (const bundle of chain) {
    let v = own(bundle, path[0]);
    for (let i = 1; i < path.length && v !== undefined; i++) {
      v = v[path[i]];
      if (isAlias(v)) { v = merged(chain, [target(v, path[0], first), ...path.slice(i + 1)].join('/'), first); break; }
    }
    if (v !== undefined) add(v);
  }
  return out;
}
/** What all bundles have in a table of a calendar, the nearest first; and then those of the calendar that the root refers to. */
function levels(chain, calendar, table) {
  const out = [];
  for (let next = calendar; next !== undefined;) {
    let more;
    for (const bundle of chain) { const v = own(bundle, next)?.[table]; if (isAlias(v)) more = v.slice(1, v.indexOf('/')); else if (v !== undefined) append(out, v); }
    next = more;
  }
  return out;
}

// ---- skeletons: which fields there are, and how wide

const ERA = 0, YEAR = 1, MONTH = 3, WEEKDAY = 6, DAY_PERIOD = 10, HOUR = 11, MINUTE = 12, SECOND = 13, FRACTION = 14, FIELDS = 16, DATES = (1 << DAY_PERIOD) - 1, TIMES = (1 << FIELDS) - 1 - DATES;
const NARROW = -0x101, SHORTER = -0x102, SHORT = -0x103, LONG = -0x104, NUMERIC = 0x100;
const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const kindsOf = new Map();
/** The field of a run of a letter, its kind (numbers are above zero), and the run that stands for all of its kind; undefined for all else. */
function kindOf(piece) {
  let kind = kindsOf.get(piece);
  if (kind === undefined && !kindsOf.has(piece)) {
    kind = isLetter(piece[0]) ? newKind(piece[0], piece.length) : undefined;
    if (kind !== undefined) kind[2] = piece[0].repeat(kind[2]);
    kindsOf.set(piece, kind);
  }
  return kind;
}
function newKind(letter, count) {
  const name = (field, by, first = 1) => (count <= 3 ? [field, SHORT - by, first] : count === 4 ? [field, LONG - by, 4] : [field, NARROW - by, 5]), number = (field, by = 0) => [field, NUMERIC + by + count, 1];
  switch (letter) {
    case 'G': return name(ERA, 0);
    case 'y': return number(YEAR); case 'Y': return number(YEAR, 16); case 'u': return number(YEAR, 32); case 'r': return number(YEAR, 48); case 'U': return name(YEAR, 0);
    case 'M': return count < 3 ? number(MONTH) : name(MONTH, 0, 3);
    case 'L': return count < 3 ? number(MONTH, 16) : name(MONTH, 16, 3);
    case 'E': return count > 5 ? [WEEKDAY, SHORTER, 6] : name(WEEKDAY, 0);
    case 'c': return count < 3 ? number(WEEKDAY, 32) : name(WEEKDAY, 32, 3);
    case 'e': return count < 3 ? number(WEEKDAY, 16) : name(WEEKDAY, 16, 3);
    case 'd': return number(9);
    case 'a': return name(DAY_PERIOD, 0); case 'b': return name(DAY_PERIOD, 16); case 'B': return name(DAY_PERIOD, 48);
    case 'H': return number(HOUR, 160); case 'k': return number(HOUR, 176); case 'h': return number(HOUR); case 'K': return number(HOUR, 16);
    case 'm': return number(MINUTE);
    case 's': return number(SECOND);
    case 'S': return number(FRACTION);
    case 'v': return count < 4 ? [15, SHORT - 32, 1] : [15, LONG - 32, 4];
    case 'z': return count < 4 ? [15, SHORT, 1] : [15, LONG, 4];
    case 'Z': return count < 4 ? [15, NARROW - 16, 1] : count === 4 ? [15, LONG - 16, 4] : [15, SHORT - 16, 5]; // (some languages have it in a pattern)
    case 'O': return count < 4 ? [15, SHORT - 16, 1] : [15, LONG - 16, 4];
    default: return undefined;
  }
}
/** The pieces of a pattern: runs of a letter, quoted texts with their quotes, and everything else by the character. */
const piecesOf = (pattern) => pattern.match(/'(?:[^']|'')*'?|([A-Za-z])\1*|[^A-Za-z']/g) ?? [];
/** As much of a pattern as ICU looks at: 50 runs of a letter or other characters. (A long date of Toki Pona has more.) */
const seen = (pattern) => (pattern.length <= 50 ? pattern : pattern.match(/([A-Za-z])\1*|[^A-Za-z]/g).slice(0, 50).join(''));
/** The fields of a pattern or a skeleton: { kinds, texts, base }. The texts are what stands there for each field, and `base` is the same for all skeletons whose fields are of the same kinds. */
function skeleton(pattern) {
  const kinds = new Array(FIELDS).fill(0), texts = new Array(FIELDS).fill(''), bases = new Array(FIELDS).fill('');
  const put = (text) => { const kind = kindOf(text); if (kind !== undefined) { const field = kind[0]; kinds[field] = kind[1]; texts[field] = text; bases[field] = kind[2]; } };
  for (const piece of piecesOf(seen(pattern))) put(piece);
  let added = false;
  if (texts[MINUTE] !== '' && texts[FRACTION] !== '' && texts[SECOND] === '') put('s');
  if (texts[HOUR] !== '') {
    if (texts[HOUR][0] === 'h' || texts[HOUR][0] === 'K') { if (texts[DAY_PERIOD] === '') { put('a'); added = true; } } else { kinds[DAY_PERIOD] = 0; texts[DAY_PERIOD] = bases[DAY_PERIOD] = ''; }
  }
  return { kinds, texts, base: bases.join(''), text: texts.join(''), added };
}
/** The skeleton of a pattern as a text. */
function skeletonOf(pattern) {
  const s = skeleton(pattern);
  if (s.added) s.texts[DAY_PERIOD] = '';
  return s.texts.join('');
}

// ---- the choice of a pattern

/** Puts texts in the places {0}, {1} … of another. */
const fill = (text, ...values) => text.replace(/''|\{(\d)\}/g, (m, n) => (n === undefined ? "'" : values[n]));
const appendKeys = ['Era', 'Year', '', 'Month', '', '', 'Day-Of-Week', '', '', 'Day', '', 'Hour', 'Minute', 'Second', '', 'Timezone'];
const fieldKeys = ['era', 'year', '', 'month', '', '', 'weekday', '', '', 'day', 'dayperiod', 'hour', 'minute', 'second', '', 'zone'];
class Generator {
  chain; type; calendar; hour; decimal; entries = []; best = new Map();
  /**
   * `type` is the calendar whose patterns are used, `calendar` the one that dates are in, and `hour` the letter of the hours that are usual.
   * `standard` says whether the patterns of the styles count.
   */
  constructor(chain, type, calendar, hour, decimal, standard = true) {
    this.chain = chain; this.type = type; this.calendar = calendar; this.hour = hour; this.decimal = decimal;
    const buckets = new Map(), bases = new Map(), texts = new Map();
    const add = (pattern, given) => {
      const s = skeleton(given ?? pattern), { base, text } = s, known = bases.get(base);
      if (known !== undefined && given === undefined) return;
      const same = texts.get(text);
      if (same !== undefined && (given === undefined || same.given)) return;
      const entry = { kinds: s.kinds, texts: s.texts, base, pattern, given: given !== undefined };
      let bucket = buckets.get(base[0]);
      if (bucket === undefined) buckets.set(base[0], bucket = []);
      const at = bucket.findIndex((e) => e.base === base && e.kinds.every((k, i) => k === s.kinds[i]));
      if (at === -1) append(bucket, entry); else { entry.texts = bucket[at].texts; bucket[at] = entry; }
      if (known === undefined || at !== -1) bases.set(base, entry);
      texts.set(text, entry);
    };
    for (const letter of 'GyMEdaHmsSv') add(letter);
    if (standard) { const styles = find(chain, `${type}/DateTimePatterns`); for (let i = 0; i < 8; i++) add(typeof styles[i] === 'string' ? styles[i] : styles[i][0]); }
    const seen = new Set();
    for (const table of levels(chain, type, 'availableFormats')) for (const key of Object.keys(table)) if (!seen.has(key)) { seen.add(key); add(table[key], key); }
    for (const letter of [...buckets.keys()].sort()) for (const e of buckets.get(letter)) append(this.entries, e);
  }
  /** The pattern for some fields, of which those outside of `mask` do not count, that is nearest: { entry, missing, extra }. */
  nearest(wanted, mask) {
    let distance = Infinity, missing = -1, entry, extra;
    const { entries } = this;
    for (let n = 0; n < entries.length; n++) {
      const { kinds } = entries[n];
      let d = 0, lacks = 0, more = 0;
      for (let i = 0; i < FIELDS; i++) {
        const mine = (mask & (1 << i)) === 0 ? 0 : wanted.kinds[i], other = kinds[i];
        if (mine === other) continue;
        if (mine === 0) { d += 0x10000; more |= 1 << i; } else if (other === 0) { d += 0x1000; lacks |= 1 << i; } else d += Math.abs(mine - other);
      }
      if (d < distance || (d === distance && missing < lacks)) { distance = d; missing = lacks; extra = more; entry = entries[n]; if (d === 0) break; }
    }
    return { entry, missing, extra };
  }
  /** Gives the fields of a pattern the widths and the letters that were asked for. */
  adjust(pattern, given, wanted, exactHour, fraction, sameHour) {
    let out = '';
    for (const piece of piecesOf(seen(pattern))) {
      const kind = kindOf(piece);
      if (kind === undefined) { out += piece; continue; }
      const [field, type] = kind;
      if (fraction && field === SECOND) { out += piece + this.decimal + wanted.texts[FRACTION]; continue; }
      if (wanted.kinds[field] === 0) { out += piece; continue; }
      const asked = wanted.texts[field], letter = asked[0], length = letter === 'E' && asked.length < 3 ? 3 : asked.length;
      let count = length, c = piece[0];
      if ((field === HOUR && !exactHour) || field === MINUTE || field === SECOND) count = piece.length;
      else if (given !== undefined && letter !== 'c' && letter !== 'e' && (given[field].length === length || type > 0 !== wanted.kinds[field] > 0)) count = piece.length;
      if (field !== HOUR && field !== MONTH && field !== WEEKDAY && (field !== YEAR || letter === 'Y')) c = letter;
      if (c === 'E' && count < 3) c = 'e';
      if (field === HOUR) {
        const { hour } = this;
        if (sameHour || letter === hour) c = hour;
        else if ((letter === 'h' && hour === 'K') || (letter === 'H' && hour === 'k') || (letter === 'k' && hour === 'H') || (letter === 'K' && hour === 'h')) c = hour;
      }
      out += c.repeat(count);
    }
    return out;
  }
  /** The pattern for a skeleton. In it, j stands for the hours that are usual. The hours have the width asked for only if `exactHour` says so. */
  pattern(text, exactHour = false) {
    const key = exactHour ? `=${text}` : text;
    let best = this.best.get(key);
    if (best === undefined) this.best.set(key, best = this.choose(text, exactHour));
    return best;
  }
  choose(text, exactHour) {
    const { hour } = this;
    const wanted = skeleton(text.replace(/j+/g, ({ length: n }) => (hour === 'H' || hour === 'k' ? '' : 'a'.repeat(n < 3 ? 1 : 3 + ((n - 1) >> 1))) + hour.repeat(1 + ((n - 1) & 1))));
    const whole = this.nearest(wanted, -1);
    if (whole.missing === 0 && whole.extra === 0) return this.adjust(whole.entry.pattern, whole.entry.given ? whole.entry.texts : undefined, wanted, exactHour);
    const date = this.joined(wanted, DATES, exactHour), time = this.joined(wanted, TIMES, exactHour);
    if (date === '' || time === '') return date + time;
    const month = wanted.kinds[MONTH] === 0 ? 0 : wanted.texts[MONTH].length > 2 ? Math.min(wanted.texts[MONTH].length, 5) : 1;
    return fill(this.glue(month === 4 ? (wanted.kinds[WEEKDAY] !== 0 ? 0 : 1) : month === 3 ? 2 : 3), time, date);
  }
  /** What joins the date and the time of a style. */
  glue(style) { return glueOf(this.chain, this.calendar, style); }
  /** The pattern for a part of the fields, made of several if need be. */
  joined(wanted, mask, exactHour) {
    let fields = 0;
    for (let i = 0; i < FIELDS; i++) if (wanted.kinds[i] !== 0) fields |= 1 << i;
    fields &= mask;
    if (fields === 0) return '';
    let { entry, missing } = this.nearest(wanted, fields), last = 0;
    const adjusted = (pattern, fraction) => this.adjust(pattern, entry.given ? entry.texts : undefined, wanted, exactHour, fraction);
    let out = adjusted(entry.pattern);
    while (missing !== 0 && missing !== last) {
      if ((missing & 0x6000) === 1 << FRACTION && (fields & 0x6000) === 0x6000) { out = adjusted(out, true); missing &= ~(1 << FRACTION); continue; }
      const before = missing;
      ({ entry, missing } = this.nearest(wanted, before));
      const found = 31 - Math.clz32(before & ~missing), key = appendKeys[found];
      if (found >= 0) out = fill((key && find(this.chain, `${this.type}/appendItems/${key}`)) || '{0} ├{2}: {1}┤', out, adjusted(entry.pattern), `'${(fieldKeys[found] && find(this.chain, `fields/${fieldKeys[found]}`)) || `F${found}`}'`);
      last = missing;
    }
    return out;
  }
}
/** What joins the date and the time of a style (full, long, medium, short): the time is {0}. */
function glueOf(chain, calendar, style) {
  return (find(chain, `${calendar}/DateTimePatterns%atTime`) ?? find(chain, 'gregorian/DateTimePatterns%atTime'))?.[style] ?? (find(chain, `${calendar}/DateTimePatterns`) ?? find(chain, 'gregorian/DateTimePatterns'))[9 + style];
}

// ---- two times

/** The order in which a hash table of ICU has some texts. */
function hashOrder(keys) {
  const primes = [127, 251, 509, 1021];
  let size = primes[0], slots = new Array(size), count = 0;
  const put = (key) => {
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 37) + key.charCodeAt(i)) | 0;
    if (hash === 0) hash = 1;
    hash &= 0x7fffffff;
    let at = (hash ^ 0x4000000) % size;
    const step = (hash % (size - 1)) + 1;
    while (slots[at] !== undefined) at = (at + step) % size;
    slots[at] = key;
  };
  for (const key of keys) {
    if (count > size >> 1) { const old = slots; size = primes[primes.indexOf(size) + 1]; slots = new Array(size); for (let i = old.length - 1; i >= 0; i--) if (old[i] !== undefined) put(old[i]); }
    put(key); count++;
  }
  return slots.filter((key) => key !== undefined);
}
const partOf = { __proto__: null, G: 'G', y: 'y', M: 'M', d: 'd', a: 'a', B: 'a', h: 'h', H: 'h', m: 'm' };
const knownRanges = new Map();
/** The patterns for two times of a calendar, by skeleton and largest field that differs, and what stands between others. */
function rangesOf(chain, type) {
  const key = `${chain[0]} ${type}`;
  let ranges = knownRanges.get(key);
  if (ranges !== undefined) return ranges;
  const table = new Map();
  for (const level of levels(chain, type, 'intervalFormats')) {
    for (const skeleton of Object.keys(level)) {
      if (typeof level[skeleton] === 'string') continue;
      let patterns = table.get(skeleton);
      if (patterns === undefined) table.set(skeleton, patterns = { __proto__: null });
      for (const letter of Object.keys(level[skeleton])) if (partOf[letter] !== undefined) patterns[partOf[letter]] ??= level[skeleton][letter];
    }
  }
  ranges = { table, order: hashOrder(table.keys()), fallback: find(chain, `${type}/intervalFormats/fallback`) };
  knownRanges.set(key, ranges);
  return ranges;
}
/** How often each letter is in a text. */
function countLetters(text) { const out = { __proto__: null }; for (let i = 0; i < text.length; i++) out[text[i]] = (out[text[i]] ?? 0) + 1; return out; }
const levelOf = { __proto__: null, G: 0, y: 10, M: 20, d: 30, a: 40, h: 50, m: 60, s: 70, S: 80 }, levelOfLetter = { __proto__: null, A: 40, D: 20, E: 30, F: 30, H: 50, K: 50, L: 20, M: 20, Q: 20, S: 80, U: 10, W: 30, Y: 10, a: 40, c: 30, d: 30, e: 30, h: 50, k: 50, m: 60, q: 20, r: 10, s: 70, u: 10, w: 20, y: 10 };
/** Whether a pattern has nothing as small as a field. */
function ignores(pattern, field) {
  for (const piece of piecesOf(pattern)) if (isLetter(piece[0]) && levelOf[field] <= (levelOfLetter[piece[0]] ?? 0)) return false;
  return true;
}
/** Replaces outside of quotes. */
const replaceIn = (pattern, from, to) => { let out = ''; for (const piece of piecesOf(pattern)) out += piece[0] === from ? to.repeat(piece.length) : piece; return out; };
class Range {
  table; order; fallback; generator; single; date; time; join; parts = { __proto__: null };
  /** `text` is the skeleton of the pattern for a single time. */
  constructor(generator, text) {
    const { chain, type } = generator, normal = this.normalHours(generator, text);
    ({ table: this.table, order: this.order, fallback: this.fallback } = rangesOf(chain, type)); this.generator = generator; this.single = generator.pattern(text);
    let date = '', time = '', plainDate = '', plainTime = '';
    const counts = countLetters(normal);
    let hour;
    for (const c of normal) {
      if ('EdMyGYuLceUr'.includes(c)) { date += c; if (!'EdMy'.includes(c)) plainDate += c; } else if (c !== 'O') { // (ICU forgets these)
        time += c;
        if ('hHkK'.includes(c)) hour ??= c; else if (!'mzv'.includes(c)) plainTime += c;
      }
    }
    plainDate += 'y'.repeat(counts.y ?? 0) + (counts.M < 3 ? 'M' : 'M'.repeat(Math.min(counts.M ?? 0, 5))) + (counts.E <= 3 ? 'E' : 'E'.repeat(Math.min(counts.E ?? 0, 5))) + (counts.d ? 'd' : '');
    plainTime += (hour ?? '') + (counts.m ? 'm' : '') + (counts.z ? 'z' : '') + (counts.v ? 'v' : '');
    if (date !== '' && time !== '') this.join = find(chain, 'gregorian/DateTimePatterns')[8];
    const found = this.setAll(plainDate, plainTime);
    if (time !== '' && date === '') {
      // times of different days need the days
      const whole = generator.pattern(`yMd${time}`);
      for (const field of 'dMy') this.parts[field] = [undefined, whole];
      this.parts.G = [undefined, generator.pattern(`GyMd${time}`)];
    } else if (found && time !== '') {
      let all = text;
      for (const field of 'dMyG') if (!date.includes(field)) { all = field + all; this.parts[field] = [undefined, generator.pattern(all)]; }
      const day = generator.pattern(date);
      for (const field of 'ahm') if (this.parts[field]?.[0]) this.set(field, fill(this.join, this.parts[field][0] + this.parts[field][1], day), this.parts[field][2]);
    }
  }
  /** A skeleton with the hours as the language has them. */
  normalHours(generator, text) {
    const hours = /[jJChHkK]+/.exec(text)?.[0];
    if (hours === undefined) return text;
    const periods = /[abB]+/.exec(text)?.[0] ?? '', letters = generator.pattern(hours[0]).replace(/'[^']*'/g, '');
    const hour = ['h', 'K', 'k'].find((c) => letters.includes(c)) ?? 'H', period = letters.includes('b') ? 'b' : letters.includes('B') ? 'B' : periods[0] ?? 'a', long = Math.max(hours.length, periods.length);
    return text.replace(periods, '').replace(hours, hour + (hour === 'h' || hour === 'K' ? period.repeat(long >= 5 ? 5 : long >= 3 ? 3 : 1) : ''));
  }
  /** The known skeleton nearest to one, and how they differ: 0 not at all, 1 in widths, 2 in letters for the same, -1 in fields. */
  nearest(text) {
    const other = /[zkKab]/.test(text), mine = countLetters(other ? text.replace(/z/g, 'v').replace(/k/g, 'H').replace(/K/g, 'h').replace(/[ab]/g, '') : text);
    let least = Infinity, best, info = 0;
    for (const key of this.order) {
      const theirs = countLetters(key);
      let distance = 0, how = 1;
      for (const c of Object.keys({ ...mine, ...theirs })) {
        const a = mine[c] ?? 0, b = theirs[c] ?? 0;
        if (a === b) continue;
        if (a === 0 || b === 0) { how = -1; distance += 0x1000; } else if (c === 'M' && a <= 2 !== b <= 2) distance += 0x100; else distance += Math.abs(a - b);
      }
      if (distance < least) { best = key; least = distance; info = how; }
      if (distance === 0) { info = 0; break; }
    }
    return [best, other && info !== -1 ? 2 : info];
  }
  setAll(date, time) {
    let text = time !== '' ? time : date, [best, info] = this.nearest(text);
    if (best === undefined) return false;
    if (date !== '') this.date = this.generator.pattern(date);
    if (time !== '') this.time = this.generator.pattern(time);
    if (info === -1) return false;
    if (time !== '') { for (const field of 'mha') this.setFrom(field, text, best, info); return true; }
    const longer = { __proto__: null, text: '', best: '' };
    this.setFrom('d', text, best, info, longer);
    const goesOn = this.setFrom('M', text, best, info, longer); // (from here on each field is added to the ones before, as ICU does it)
    for (const field of 'yG') { if (goesOn) ({ text, best } = longer); this.setFrom(field, text, best, info, longer); }
    return true;
  }
  /** Takes the pattern for a field from the known skeleton `best`; says whether it came from one with more fields. */
  setFrom(field, text, best, info, longer) {
    let pattern = this.table.get(best)?.[field];
    if (pattern === undefined) {
      if (ignores(best, field)) return false;
      if (field === 'a') { const hours = this.table.get(best)?.h; if (hours !== undefined) this.set('a', this.widen(text, best, hours, info)); return false; }
      if (longer !== undefined) {
        longer.text = field + text; longer.best = field + best;
        pattern = this.table.get(longer.best)?.[field];
        if (pattern === undefined && info === 0) {
          const [other, how] = this.nearest(longer.best);
          info = how;
          if (other !== undefined && how !== -1) { pattern = this.table.get(other)?.[field]; best = other; }
        }
      }
    }
    if (pattern === undefined) return false;
    this.set(field, info !== 0 ? this.widen(text, best, pattern, info) : pattern);
    return longer !== undefined && longer.text !== '';
  }
  /** Gives a pattern the widths of a skeleton that differs from its own. */
  widen(text, best, pattern, info) {
    if (info === 2) { if (text.includes('z')) pattern = replaceIn(pattern, 'v', 'z'); if (text.includes('K')) pattern = replaceIn(pattern, 'h', 'K'); if (text.includes('k')) pattern = replaceIn(pattern, 'H', 'k'); if (text.includes('b')) pattern = replaceIn(pattern, 'a', 'b'); }
    const mine = countLetters(text), theirs = countLetters(best);
    if (pattern.includes('a')) theirs.a ??= 1;
    if (pattern.includes('b')) theirs.b ??= 1;
    let out = '';
    for (const piece of piecesOf(pattern)) {
      const c = piece[0] === 'L' ? 'M' : piece[0];
      out += isLetter(c) && theirs[c] === piece.length && mine[c] > piece.length ? piece[0].repeat(mine[c]) : piece;
    }
    return out;
  }
  /** Keeps a pattern as its two halves: the second begins where a letter comes again. */
  set(field, pattern, later = this.fallback.indexOf('{1}') < this.fallback.indexOf('{0}')) {
    if (pattern.startsWith('latestFirst:')) { later = true; pattern = pattern.slice(12); } else if (pattern.startsWith('earliestFirst:')) { later = false; pattern = pattern.slice(14); }
    const seen = new Set();
    let at = 0, end = pattern.length;
    for (const piece of piecesOf(pattern)) {
      if (isLetter(piece[0])) { if (seen.has(piece[0])) { end = at; break; } seen.add(piece[0]); }
      at += piece.length;
    }
    this.parts[field] = [pattern.slice(0, end), pattern.slice(end), later];
  }
  /** What to show of two times that differ first in `field` (G y M d a h m s S, or undefined if in nothing): a list of [pattern, which of the times], or text, and undefined for a single time. */
  between(field) {
    if (field === undefined) return undefined;
    const known = this.parts[field], within = 'ahmsS'.includes(field);
    if (known?.[0]) return known[1] === '' ? [[known[0], known[2] ? 1 : 0]] : [[known[0], known[2] ? 1 : 0], [known[1], known[2] ? 0 : 1]];
    if (known === undefined && ignores(this.single, field)) return undefined;
    const both = (pattern) => this.around(this.fallback, [[pattern, 0]], [[pattern, 1]]);
    if (within && this.date !== undefined && this.time !== undefined) return this.around(this.join, both(this.time), [[this.date, 0]]);
    return both(known === undefined ? this.single : known[1]);
  }
  /** Lists in the places {0} and {1} of a text. */
  around(text, first, second) {
    const out = [];
    for (const piece of text.split(/(\{[01]\})/)) { if (piece === '{0}') for (const p of first) append(out, p); else if (piece === '{1}') for (const p of second) append(out, p); else if (piece !== '') append(out, [piece]); }
    return out;
  }
}

/** The parts of the day: a character for each hour, which is a place in `periods` or "-", and then m and n if midnight and noon count. */
const periods = ['morning1', 'morning2', 'afternoon1', 'afternoon2', 'evening1', 'evening2', 'night1', 'night2'];
function dayPeriodsOf(tag) {
  for (let name = tag.replace(/-/g, '_'); ;) {
    const set = root.periods.locales[name];
    if (set !== undefined) return root.periods.sets[set];
    const at = name.lastIndexOf('_');
    if (at === -1) return undefined;
    name = name.slice(0, at);
  }
}
/** The sign before a fraction (`which` is "decimals") or before a number below zero ("minus") that goes with some digits, or undefined if it is that of the Latin digits. */
function signOf(which, chain, digits) {
  for (const bundle of chain) { const sign = root[which][`${bundle}/${digits}`]; if (sign !== undefined) return sign; }
  return undefined;
}
/** Locales whose bundle is that of another place, so that their times come from the fields and not from the styles. */
const regenerated = new Set(root.regenerated.split(' '));
module.exports = { chainOf, find, merged, regenerated, own, eraStarts: root.eraStarts, fourDays: root.fourDays, signOf, Generator, Range, skeletonOf, glueOf, fill, piecesOf, isLetter, periods, dayPeriodsOf };
