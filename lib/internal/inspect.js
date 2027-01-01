'use strict';
const { keys: ObjectKeys } = Object; // programs may replace it
// util.inspect and util.format.
const { validateObject, validateOneOf } = require('internal/validators');
const { codes: { ERR_INVALID_ARG_TYPE } } = require('internal/errors');

const customInspect = Symbol.for('nodejs.util.inspect.custom');
const isView = ArrayBuffer.isView;
const kindOf = sys.kindOf;

const inspectDefaults = Object.seal({
  showHidden: false, depth: 2, colors: false, customInspect: true, showProxy: false, maxArrayLength: 100, maxStringLength: 10000,
  breakLength: 80, compact: 3, sorted: false, getters: false, numericSeparator: false,
});

const kObject = 0, kArray = 1, kArrayExtras = 2;
const kMinLineWidth = 16;

function getUserOptions(ctx, isCrossContext) {
  const ret = { stylize: ctx.stylize };
  for (const key of ObjectKeys(inspectDefaults)) ret[key] = ctx[key];
  Object.assign(ret, ctx.userOptions);
  if (isCrossContext) {
    // nothing of this context may reach the other one, not even an error
    Object.setPrototypeOf(ret, null);
    for (const key of ObjectKeys(ret)) if ((typeof ret[key] === 'object' || typeof ret[key] === 'function') && ret[key] !== null) delete ret[key];
    ret.stylize = Object.setPrototypeOf((value, flavour) => { try { return `${ctx.stylize(value, flavour)}`; } catch { return value; } }, null);
  }
  return ret;
}

function inspect(value, opts) {
  const d = inspectDefaults;
  if (opts === undefined && arguments.length < 3 && !d.colors) {
    if (typeof value === 'number' && !d.numericSeparator) return value === 0 && 1 / value < 0 ? '-0' : `${value}`;
    if (typeof value === 'boolean') return value ? 'true' : 'false';
  }
  const ctx = {
    budget: {}, indentationLvl: 0, seen: [], currentDepth: 0, stylize: stylizeNoColor,
    showHidden: d.showHidden, depth: d.depth, colors: d.colors, customInspect: d.customInspect, showProxy: d.showProxy, maxArrayLength: d.maxArrayLength, maxStringLength: d.maxStringLength,
    breakLength: d.breakLength, compact: d.compact, sorted: d.sorted, getters: d.getters, numericSeparator: d.numericSeparator, circular: undefined, userOptions: undefined,
  };
  if (arguments.length > 1) {
    if (arguments.length > 2) {
      if (arguments[2] !== undefined) ctx.depth = arguments[2];
      if (arguments.length > 3 && arguments[3] !== undefined) ctx.colors = arguments[3];
    }
    if (typeof opts === 'boolean') ctx.showHidden = opts;
    else if (opts) {
      for (const key of ObjectKeys(opts)) {
        if (Object.hasOwn(inspectDefaults, key) || key === 'stylize') ctx[key] = opts[key];
        else if (ctx.userOptions === undefined) ctx.userOptions = opts;
      }
    }
  }
  if (ctx.colors) ctx.stylize = stylizeWithColor;
  if (ctx.maxArrayLength === null) ctx.maxArrayLength = Infinity;
  if (ctx.maxStringLength === null) ctx.maxStringLength = Infinity;
  return `${formatValue(ctx, value, 0)}`;
}
inspect.custom = customInspect;

Object.defineProperty(inspect, 'defaultOptions', {
  get() { return inspectDefaults; },
  set(options) { validateObject(options, 'options'); return Object.assign(inspectDefaults, options); },
});

inspect.colors = Object.assign({ __proto__: null }, {
  reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], blink: [5, 25], inverse: [7, 27], hidden: [8, 28],
  strikethrough: [9, 29], doubleunderline: [21, 24],
  black: [30, 39], red: [31, 39], green: [32, 39], yellow: [33, 39], blue: [34, 39], magenta: [35, 39], cyan: [36, 39], white: [37, 39],
  bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49], bgBlue: [44, 49], bgMagenta: [45, 49], bgCyan: [46, 49], bgWhite: [47, 49],
  framed: [51, 54], overlined: [53, 55],
  gray: [90, 39], redBright: [91, 39], greenBright: [92, 39], yellowBright: [93, 39], blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39], whiteBright: [97, 39],
  bgGray: [100, 49], bgRedBright: [101, 49], bgGreenBright: [102, 49], bgYellowBright: [103, 49], bgBlueBright: [104, 49], bgMagentaBright: [105, 49], bgCyanBright: [106, 49], bgWhiteBright: [107, 49],
});
function defineColorAlias(target, alias) {
  Object.defineProperty(inspect.colors, alias, {
    get() { return this[target]; }, set(value) { this[target] = value; }, configurable: true, enumerable: false,
  });
}
for (const [t, a] of [['gray', 'grey'], ['gray', 'blackBright'], ['bgGray', 'bgGrey'], ['bgGray', 'bgBlackBright'], ['dim', 'faint'], ['strikethrough', 'crossedout'],
  ['strikethrough', 'strikeThrough'], ['strikethrough', 'crossedOut'], ['hidden', 'conceal'], ['inverse', 'swapColors'], ['inverse', 'swapcolors'], ['doubleunderline', 'doubleUnderline']]) defineColorAlias(t, a);

inspect.styles = Object.assign({ __proto__: null }, {
  special: 'cyan', number: 'yellow', bigint: 'yellow', boolean: 'yellow', undefined: 'grey', null: 'bold', string: 'green', symbol: 'green',
  date: 'magenta', regexp: highlightRegExp, module: 'underline',
});
highlightRegExp.colors = ['green', 'red', 'yellow', 'cyan', 'magenta'];

// Colours a regular expression by nesting depth: delimiters take the colour of the depth they
// open, operators one three steps further along the palette.
function highlightRegExp(source) {
  const palette = (highlightRegExp.colors?.length > 0 ? highlightRegExp.colors : ['green', 'red', 'yellow', 'cyan', 'magenta'])
    .map((name) => inspect.colors[name]).filter(Boolean);
  let out = '', i = 1, depth = 1, inClass = false;
  const put = (text, at) => {
    const [on, off] = palette[Math.max(at, 0) % palette.length];
    out += `\u001b[${on}m${text}\u001b[${off}m`;
  };
  const wrapped = (open, close, at) => {
    const start = i + open.length;
    const end = source.indexOf(close, start);
    if (end === -1) { token(open, at + 1); return; }
    put(open, at);
    put(source.slice(start, end), at + 1);
    put(close, at);
    i = end + 1;
  };
  const token = (text, at) => { put(text, at); i += text.length; };
  put('/', 0);
  while (i < source.length) {
    const c = source[i];
    const plain = inClass ? depth : depth + 1;
    if (c === '\\') {
      const next = source[i + 1];
      if ((next === 'p' || next === 'P' || next === 'u') && source[i + 2] === '{') wrapped(source.slice(i, i + 3), '}', depth);
      else if (next === 'k' && source[i + 2] === '<' && source.includes('>', i)) wrapped('\\k<', '>', depth - 1);
      else if (next === 'x') token(source.slice(i, i + 4), plain);
      else token(source.slice(i, i + 2), plain);
    } else if (inClass) {
      if (c === ']') { depth--; inClass = false; token(c, depth); }
      else if (c === '-' && source[i - 1] !== '[' && source[i + 1] !== ']') token(c, depth + 1);
      else token(c, depth);
    } else if (c === '[') { token(c, depth); depth++; inClass = true; }
    else if (c === '(') {
      token(c, depth);
      const head = /^\?(?:<(?![=!])|<?[=!]|:)/.exec(source.slice(i, i + 3))?.[0];
      if (head === '?<') wrapped(head, '>', depth);
      else if (head) token(head, depth);
      depth++;
      if (!head && source[i] === '?') token('?', depth);
    } else if (c === ')') { depth--; token(c, depth); }
    else if (c === '{') {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(source.slice(i));
      if (!m) { token(c, plain); continue; }
      put('{', depth); put(m[1], depth + 2);
      if (m[2]) { put(',', depth + 1); if (m[3]) put(m[3], depth + 2); }
      put('}', depth);
      i += m[0].length;
    } else if (c === '/') {
      token(c, 0);
      if (i < source.length) token(source.slice(i), 1);
    } else if (c === '.') token(c, depth + 2);
    else if ('*+?|^$,'.includes(c)) token(c, depth + 3);
    else token(c, plain);
  }
  return out;
}

function stylizeWithColor(str, styleType) {
  const style = inspect.styles[styleType];
  if (typeof style === 'function') return style(str);
  if (style !== undefined) {
    const color = inspect.colors[style];
    if (color !== undefined) return `\u001b[${color[0]}m${str}\u001b[${color[1]}m`;
  }
  return str;
}
function stylizeNoColor(str) { return str; }

// ---- strings

const meta = [];
for (let i = 0; i < 160; i++) meta.push(i < 32 || (i >= 127) ? `\\x${i.toString(16).toUpperCase().padStart(2, '0')}` : '');
Object.assign(meta, { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r', 39: "\\'", 92: '\\\\' });
const needsEscape = /[\x00-\x1f\x27\x5c\x7f-\x9f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const escapeAll = /[\x00-\x1f\x27\x5c\x7f-\x9f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const escapeNoQuote = /[\x00-\x1f\x5c\x7f-\x9f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
function escapeOne(c) {
  const code = c.charCodeAt(0);
  return code < 160 ? meta[code] : `\\u${code.toString(16)}`;
}
function strEscape(str) {
  if (str.length < 5000 && !needsEscape.test(str)) return `'${str}'`;
  let quote = "'", re = escapeAll;
  if (str.includes("'")) {
    if (!str.includes('"')) quote = '"';
    else if (!str.includes('`') && !str.includes('${')) quote = '`';
    if (quote !== "'") re = escapeNoQuote;
  }
  if (str.length < 5000 && !needsEscape.test(str)) return `${quote}${str}${quote}`;
  return `${quote}${str.replace(re, escapeOne)}${quote}`;
}

const strRegExp = /^[a-zA-Z_][a-zA-Z_0-9]*$/;
const stripAnsi = (s) => s.replace(/\u001b\[\d\d?m/g, '');

function formatNumber(fn, number, numericSeparator) {
  if (!numericSeparator) return fn(Object.is(number, -0) ? '-0' : `${number}`, 'number');
  if (`${number}`.includes('e')) return fn(`${number}`, 'number');
  const integer = Math.trunc(number);
  const string = String(integer);
  if (integer === number) {
    if (!isFinite(number) || string.includes('e')) return fn(string, 'number');
    return fn(Object.is(number, -0) ? '-0' : separateInt(string), 'number');
  }
  if (Number.isNaN(number)) return fn(string, 'number');
  const decimals = String(number).split('.')[1];
  return fn(`${integer === 0 && number < 0 ? '-0' : separateInt(string)}.${decimals.replace(/(\d{3})(?=\d)/g, '$1_')}`, 'number');
}
const separateInt = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '_');
function formatBigInt(fn, bigint, numericSeparator) {
  const s = String(bigint);
  return fn(`${numericSeparator ? separateInt(s) : s}n`, 'bigint');
}

function formatPrimitive(fn, value, ctx) {
  switch (typeof value) {
    case 'string': {
      let trailer = '';
      if (value.length > ctx.maxStringLength) {
        const remaining = value.length - ctx.maxStringLength;
        value = value.slice(0, ctx.maxStringLength);
        trailer = `... ${remaining} more character${remaining > 1 ? 's' : ''}`;
      }
      if (ctx.compact !== true && value.length > kMinLineWidth && value.length > ctx.breakLength - ctx.indentationLvl - 4) {
        return value.split(/(?<=\n)/).map((line) => fn(strEscape(line), 'string')).join(` +\n${' '.repeat(ctx.indentationLvl + 2)}`) + trailer;
      }
      return fn(strEscape(value), 'string') + trailer;
    }
    case 'number': return formatNumber(fn, value, ctx.numericSeparator);
    case 'bigint': return formatBigInt(fn, value, ctx.numericSeparator);
    case 'boolean': return fn(`${value}`, 'boolean');
    case 'undefined': return fn('undefined', 'undefined');
    default: return fn(Symbol.prototype.toString.call(value), 'symbol');
  }
}

const formatPrimitiveOrNull = (ctx, value) => (value === null ? ctx.stylize('null', 'null') : formatPrimitive(ctx.stylize, value, ctx));

// ---- objects

function formatValue(ctx, value, recurseTimes, typedArray) {
  if (typeof value !== 'object' && typeof value !== 'function') return formatPrimitive(ctx.stylize, value, ctx);
  if (value === null) return ctx.stylize('null', 'null');
  if (!ctx.showHidden) {
    const head = sys.plainHead(value, customInspect, 'href');
    if (head !== undefined) return formatPlain(ctx, value, recurseTimes, head);
  }
  const context = value;
  let proxy = sys.proxyDetails(value), proxies = 0;
  if (proxy !== undefined && ctx.showProxy) return proxy[0] === null ? ctx.stylize('<Revoked Proxy>', 'special') : formatProxy(ctx, proxy, recurseTimes);
  for (; proxy !== undefined; proxy = sys.proxyDetails(value)) {
    if (proxy[0] === null) return inProxies(ctx, ctx.stylize('<Revoked Proxy>', 'special'), proxies);
    value = proxy[0];
    proxies++;
  }
  if (ctx.customInspect) {
    const maybeCustom = value[customInspect];
    if (typeof maybeCustom === 'function' && maybeCustom !== inspect &&
        (Object.getOwnPropertyDescriptor(value, 'constructor')?.value?.prototype !== value)) {
      const depth = ctx.depth === null ? null : ctx.depth - recurseTimes;
      const isCrossContext = proxies > 0 || !(context instanceof Object);
      const ret = Reflect.apply(maybeCustom, context, [depth, getUserOptions(ctx, isCrossContext), inspect]);
      if (ret !== context) {
        if (typeof ret !== 'string') return formatValue(ctx, ret, recurseTimes);
        return ret.replaceAll('\n', `\n${' '.repeat(ctx.indentationLvl)}`);
      }
    }
  }
  if (ctx.seen.includes(value)) return formatCircular(ctx, value);
  const text = formatRaw(ctx, value, recurseTimes, typedArray);
  return proxies === 0 ? text : inProxies(ctx, text, proxies);
}
function formatCircular(ctx, value) {
  ctx.circular ??= new Map();
  let index = ctx.circular.get(value);
  if (index === undefined) { index = ctx.circular.size + 1; ctx.circular.set(value, index); }
  return ctx.stylize(`[Circular *${index}]`, 'special');
}
/** `formatRaw` for plain arrays (`head` is true), plain objects (false) and objects of a class without anything unusual (its name). */
function formatPlain(ctx, value, recurseTimes, head) {
  if (ctx.seen.length !== 0 && ctx.seen.includes(value)) return formatCircular(ctx, value);
  if (head === true) {
    const keys = getOwnNonIndexProperties(value, false);
    if (value.length === 0 && keys.length === 0) return '[]';
    return formatEntries(ctx, value, recurseTimes, 'Array', '', 'Array', keys, undefined, '', ['[', ']'], formatArray, kArrayExtras);
  }
  const keys = getKeys(value, false), name = head === false ? 'Object' : head, open = name === 'Object' ? '{' : `${name} {`;
  if (keys.length === 0) return `${open}}`;
  return formatEntries(ctx, value, recurseTimes, name, '', 'Object', keys, undefined, '', [open, '}'], undefined, kObject);
}
/** Stands for the proxies that were passed on the way to the target. */
function inProxies(ctx, text, proxies) {
  for (let i = 0; i < proxies; i++) text = `${ctx.stylize('Proxy(', 'special')}${text}${ctx.stylize(')', 'special')}`;
  return text;
}

function isInstanceof(object, proto) {
  try { return object instanceof proto; } catch { return false; }
}

// named without a look at their `constructor`, which --frozen-intrinsics makes an accessor and programs may replace
const wellKnown = new Map([
  Array, ArrayBuffer, Function, Map, Set, Object, Object.getPrototypeOf(Uint8Array), RegExp, Date, DataView, Error, AggregateError, RangeError, TypeError, Boolean, Number, String, Promise,
  WeakMap, WeakSet,
].map((C) => [C.prototype, { C, name: C.name }]));
const { [Symbol.hasInstance]: hasInstance } = Function.prototype, ObjectPrototype = Object.prototype;
/** Whatever the program made of Error[Symbol.hasInstance]. */
const isError = (e) => kindOf(Object(e)) === 'Error' || Reflect.apply(hasInstance, Error, [e]);
function getConstructorName(obj, ctx, recurseTimes, protoProps) {
  let firstProto;
  const tmp = obj;
  while (obj) {
    const known = wellKnown.get(obj);
    if (known !== undefined && (obj === firstProto || Reflect.apply(hasInstance, known.C, [tmp]))) {
      if (protoProps !== undefined && firstProto !== obj) addPrototypeProperties(ctx, tmp, firstProto || tmp, recurseTimes, protoProps);
      return known.name;
    }
    const descriptor = Object.getOwnPropertyDescriptor(obj, 'constructor');
    if (descriptor !== undefined && typeof descriptor.value === 'function' && descriptor.value.name !== '' && isInstanceof(tmp, descriptor.value)) {
      if (protoProps !== undefined && (firstProto !== obj || !builtInObjects.has(descriptor.value.name))) {
        addPrototypeProperties(ctx, tmp, firstProto || tmp, recurseTimes, protoProps);
      }
      return String(descriptor.value.name);
    }
    obj = Object.getPrototypeOf(obj);
    if (firstProto === undefined) firstProto = obj;
  }
  if (firstProto === null) return null;
  const res = sys.constructorName(tmp) || 'Object';
  if (recurseTimes > ctx.depth && ctx.depth !== null) return `${res} <Complex prototype>`;
  const protoConstr = getConstructorName(firstProto, ctx, recurseTimes + 1, protoProps);
  if (protoConstr === null) {
    return `${res} <${inspect(firstProto, { ...ctx, customInspect: false, depth: -1 })}>`;
  }
  return `${res} <${protoConstr}>`;
}
const builtInObjects = new Set(Object.getOwnPropertyNames(globalThis).filter((e) => /^[A-Z][a-zA-Z0-9]+$/.test(e)));

function addPrototypeProperties(ctx, main, obj, recurseTimes, output) {
  let depth = 0, keys, keySet;
  do {
    if (depth !== 0 || main === obj) {
      obj = Object.getPrototypeOf(obj);
      if (obj === null) break;
      const descriptor = Object.getOwnPropertyDescriptor(obj, 'constructor');
      if (descriptor !== undefined && typeof descriptor.value === 'function' && builtInObjects.has(descriptor.value.name)) break;
    }
    if (depth === 0) keySet = new Set();
    else keys.forEach((key) => keySet.add(key));
    keys = Reflect.ownKeys(obj);
    ctx.seen.push(main);
    for (const key of keys) {
      if (key === 'constructor' || Object.hasOwn(main, key) || (depth !== 0 && keySet.has(key))) continue;
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (typeof desc.value === 'function') continue;
      const value = formatProperty(ctx, obj, recurseTimes, key, kObject, desc, main);
      output.push(ctx.colors ? `\u001b[2m${value}\u001b[22m` : value);
    }
    ctx.seen.pop();
  } while (++depth !== 3);
}

function objectPrefix(value, constructor, tag) {
  let fallback = 'Object';
  if (constructor === null) { fallback = sys.constructorName(value) || 'Object'; if (fallback === tag) fallback = 'Object'; }
  return getPrefix(constructor, tag, fallback);
}
function getPrefix(constructor, tag, fallback, size = '') {
  if (constructor === null) {
    if (tag !== '' && fallback !== tag) return `[${fallback}${size}: null prototype] [${tag}] `;
    return `[${fallback}${size}: null prototype] `;
  }
  if (tag !== '') return constructor === tag.slice(tag.lastIndexOf('.', tag.length) + 1) ? `${tag}${size} ` : `${constructor}${size} [${tag}] `;
  return `${constructor}${size} `;
}

function getKeys(value, showHidden) {
  const names = showHidden ? undefined : sys.ownNames(value);
  if (names !== undefined) return names;
  const symbols = Object.getOwnPropertySymbols(value);
  if (showHidden) {
    const keys = Object.getOwnPropertyNames(value);
    if (symbols.length !== 0) keys.push(...symbols);
    return keys;
  }
  let keys;
  try { keys = ObjectKeys(value); } catch (err) {
    if (err instanceof ReferenceError && kindOf(value) === 'Module') keys = Object.getOwnPropertyNames(value);
    else throw err;
  }
  if (symbols.length !== 0) keys.push(...symbols.filter((key) => Object.prototype.propertyIsEnumerable.call(value, key)));
  return keys;
}

const isIndex = (k) => /^(0|[1-9][0-9]*)$/.test(k) && +k < 4294967295;
function getOwnNonIndexProperties(value, showHidden) {
  const direct = sys.ownNonIndex(value, showHidden);
  if (direct !== undefined) return direct;
  const out = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'string' && isIndex(key)) continue;
    if (showHidden || Object.prototype.propertyIsEnumerable.call(value, key)) out.push(key);
  }
  return out;
}

function getCtxName(ctx, value, constructor) {
  let tag = '';
  try { tag = value[Symbol.toStringTag]; } catch { /* ignored */ }
  if (typeof tag !== 'string' || (tag !== '' && (ctx.showHidden ? Object.hasOwn(value, Symbol.toStringTag) :
    Object.prototype.propertyIsEnumerable.call(value, Symbol.toStringTag)))) tag = '';
  return tag;
}

const typedArrayName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, Symbol.toStringTag).get;
const typedArrayLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array).prototype, 'length').get;

const { getInt8 } = DataView.prototype;
function isOutOfBounds(view) {
  try { Reflect.apply(getInt8, view, [0]); return false; } catch (err) { return err.name === 'TypeError'; }
}
function formatRaw(ctx, value, recurseTimes, typedArray) {
  let keys, protoProps;
  if (ctx.showHidden && (recurseTimes <= ctx.depth || ctx.depth === null)) protoProps = [];
  const constructor = getConstructorName(value, ctx, recurseTimes, protoProps);
  if (protoProps !== undefined && protoProps.length === 0) protoProps = undefined;
  const tag = getCtxName(ctx, value, constructor);
  let base = '', formatter, braces, noIterator = true, extrasType = kObject, pseudoKeys;
  const kind = kindOf(value);
  const hidden = ctx.showHidden;

  // without its iterator a list is shown by its properties
  const iterable = constructor === null || Symbol.iterator in value;
  if (iterable && Array.isArray(value)) {
    noIterator = false;
    const prefix = (constructor !== 'Array' || tag !== '') ? getPrefix(constructor, tag, 'Array', `(${value.length})`) : '';
    keys = getOwnNonIndexProperties(value, hidden);
    braces = [`${prefix}[`, ']'];
    if (value.length === 0 && keys.length === 0 && protoProps === undefined) return `${braces[0]}]`;
    extrasType = kArrayExtras;
    formatter = formatArray;
  } else if (iterable && (kind === 'Set' || kind === 'Map')) {
    noIterator = false;
    const proto = kind === 'Set' ? Set.prototype : Map.prototype;
    const size = Reflect.get(proto, 'size', value);
    const prefix = getPrefix(constructor, tag, kind, `(${size})`);
    keys = getKeys(value, hidden);
    formatter = constructor !== null ? (kind === 'Set' ? formatSet : formatMap).bind(null, value) :
      (kind === 'Set' ? formatSet : formatMap).bind(null, kind === 'Set' ? Set.prototype.values.call(value) : Map.prototype.entries.call(value));
    if (size === 0 && keys.length === 0 && protoProps === undefined) return `${prefix}{}`;
    braces = [`${prefix}{`, '}'];
  } else if (iterable && isView(value) && kind !== 'DataView') {
    noIterator = false;
    keys = getOwnNonIndexProperties(value, hidden);
    let bound = value, fallback = '';
    const size = typedArrayLength.call(value);
    if (constructor === null) { fallback = typedArrayName.call(value); bound = new globalThis[fallback](value); }
    const prefix = getPrefix(constructor, tag, fallback, `(${size})`);
    braces = [`${prefix}[`, ']'];
    if (value.length === 0 && keys.length === 0 && !ctx.showHidden) return `${braces[0]}]`;
    formatter = (c, v, r) => formatTypedArray(bound, size, c, v, r);
    extrasType = kArrayExtras;
  } else if (iterable && (kind === 'Map Iterator' || kind === 'Set Iterator')) {
    noIterator = false;
    keys = getKeys(value, hidden);
    braces = [`[${tag === kind ? kind : tag === '' ? kind : `${tag}] [${kind}`}] {`, '}'];
    formatter = formatIterator.bind(null, braces);
  }

  if (noIterator) {
    keys = getKeys(value, hidden);
    braces = ['{', '}'];
    if (kind === 'Arguments') {
      braces[0] = `${constructor === null ? '[Arguments: null prototype] ' : '[Arguments] '}{`;
      if (keys.length === 0 && protoProps === undefined) return `${braces[0]}}`;
    } else if (typeof value === 'function') {
      base = getFunctionBase(ctx, value, constructor, tag);
      if (keys.length === 0 && protoProps === undefined) return ctx.stylize(base, 'special');
    } else if (kind === 'RegExp') {
      base = RegExp.prototype.toString.call(constructor !== null ? value : new RegExp(value));
      const prefix = getPrefix(constructor, tag, 'RegExp');
      if (prefix !== 'RegExp ') base = `${prefix}${base}`;
      if ((keys.length === 0 && protoProps === undefined) || (recurseTimes > ctx.depth && ctx.depth !== null)) return ctx.stylize(base, 'regexp');
      base = ctx.stylize(base, 'regexp');
    } else if (kind === 'Date') {
      base = Number.isNaN(Date.prototype.getTime.call(value)) ? Date.prototype.toString.call(value) : Date.prototype.toISOString.call(value);
      const prefix = getPrefix(constructor, tag, 'Date');
      if (prefix !== 'Date ') base = `${prefix}${base}`;
      if (keys.length === 0 && protoProps === undefined) return ctx.stylize(base, 'date');
    } else if (kind === 'Object' && 'href' in value && require('internal/url').isURLInstance(value) && typeof value.href === 'string' && !(recurseTimes > ctx.depth && ctx.depth !== null)) {
      base = value.href;
      if (keys.length === 0 && protoProps === undefined) return base;
    } else if (kind === 'Error' || (Object.getPrototypeOf(value) !== ObjectPrototype && isError(value))) {
      base = formatError(value, constructor, tag, ctx, keys);
      if (keys.length === 0 && protoProps === undefined) return base;
    } else if (kind === 'ArrayBuffer' || kind === 'SharedArrayBuffer') {
      const prefix = getPrefix(constructor, tag, kind);
      if (typedArray === undefined) formatter = formatArrayBuffer;
      else if (keys.length === 0 && protoProps === undefined) return `${prefix}{ [byteLength]: ${formatNumber(ctx.stylize, value.byteLength, false)} }`;
      braces[0] = `${prefix}{`;
      pseudoKeys = ['byteLength'];
    } else if (kind === 'DataView') {
      braces[0] = `${getPrefix(constructor, tag, 'DataView')}{`;
      pseudoKeys = ['byteLength', 'byteOffset', 'buffer'];
    } else if (kind === 'Promise') {
      braces[0] = `${getPrefix(constructor, tag, 'Promise')}{`;
      formatter = formatPromise;
    } else if (kind === 'WeakSet' || kind === 'WeakMap') {
      braces[0] = `${getPrefix(constructor, tag, kind)}{`;
      formatter = ctx.showHidden ? formatWeak : formatUnknown;
    } else if (kind === 'WeakRef') {
      braces[0] = `${getPrefix(constructor, tag, 'WeakRef')}{`;
      if (keys.length === 0 && protoProps === undefined) return `${braces[0]}}`;
    } else if (kind === 'External') {
      return ctx.stylize(`[External: ${sys.addonAddress(value)}]`, 'special');
    } else if (kind === 'Module') {
      braces[0] = `${getPrefix(constructor, tag, 'Module')}{`;
      formatter = formatNamespaceObject.bind(null, keys);
    } else if (kind === 'Number' || kind === 'String' || kind === 'Boolean' || kind === 'BigInt' || kind === 'Symbol') {
      base = getBoxedBase(value, kind, ctx, keys, constructor, tag);
      if (keys.length === 0 && protoProps === undefined) return base;
    } else if (kind === 'Generator') {
      braces[0] = `${getPrefix(constructor, tag, tag || 'Generator')}{`;
      if (constructor !== null && tag === '') braces[0] = `Object [${value[Symbol.toStringTag]}] {`;
      if (keys.length === 0 && protoProps === undefined) return `${braces[0]}}`;
    } else if (constructor === 'Object' && tag === '') {
      if (keys.length === 0 && protoProps === undefined) return '{}';
    } else {
      if (keys.length === 0 && protoProps === undefined) return `${objectPrefix(value, constructor, tag)}{}`;
      braces[0] = `${objectPrefix(value, constructor, tag)}{`;
    }
  }
  return formatEntries(ctx, value, recurseTimes, constructor, tag, kind, keys, protoProps, base, braces, formatter, extrasType, pseudoKeys);
}

const formatUnknown = (ctx) => [ctx.stylize('<items unknown>', 'special')];
/** What is in an object, by `formatter`, then its properties, between the braces. */
function formatEntries(ctx, value, recurseTimes, constructor, tag, kind, keys, protoProps, base, braces, formatter, extrasType, pseudoKeys) {
  if (recurseTimes > ctx.depth && ctx.depth !== null) {
    const name = objectPrefix(value, constructor, tag).slice(0, -1);
    return ctx.stylize(constructor === null ? name : `[${name}]`, 'special');
  }
  recurseTimes += 1;
  ctx.seen.push(value);
  ctx.currentDepth = recurseTimes;
  let output;
  const indentationLvl = ctx.indentationLvl;
  try {
    output = formatter === undefined ? [] : formatter(ctx, value, recurseTimes);
    if (pseudoKeys !== undefined) {
      const from = kind === 'DataView' && isOutOfBounds(value) ? { byteLength: value.buffer.byteLength, byteOffset: undefined, buffer: value.buffer } : value; // as if the getters threw
      for (const key of pseudoKeys) output.push(`${ctx.stylize(`[${key}]`, 'string')}: ${formatInner(ctx, from[key], recurseTimes)}`);
    }
    for (let i = 0; i < keys.length; i++) output.push(formatProperty(ctx, value, recurseTimes, keys[i], extrasType));
    if (protoProps !== undefined) output.push(...protoProps);
  } catch (err) {
    if (err instanceof RangeError && /call stack/.test(err.message)) {
      ctx.seen.pop();
      ctx.indentationLvl = indentationLvl;
      return ctx.stylize(`[${objectPrefix(value, constructor, tag).slice(0, -1)}: Inspection interrupted prematurely. Maximum call stack size exceeded.]`, 'special');
    }
    throw err;
  }
  if (ctx.circular !== undefined) {
    const index = ctx.circular.get(value);
    if (index !== undefined) {
      const reference = ctx.stylize(`<ref *${index}>`, 'special');
      if (ctx.compact !== true) base = base === '' ? reference : `${reference} ${base}`;
      else braces[0] = `${reference} ${braces[0]}`;
    }
  }
  ctx.seen.pop();
  if (ctx.sorted) {
    output = plainTexts(output);
    const comparator = ctx.sorted === true ? undefined : ctx.sorted;
    if (extrasType === kObject) output.sort(comparator);
    else if (keys.length > 1) {
      const sorted = output.slice(output.length - keys.length).sort(comparator);
      output.splice(output.length - keys.length, keys.length, ...sorted);
    }
  }
  const res = reduceToSingleString(ctx, output, base, braces, extrasType, recurseTimes, value);
  const budget = ctx.budget[ctx.indentationLvl] || 0;
  const newLength = budget + res.length;
  ctx.budget[ctx.indentationLvl] = newLength;
  if (newLength > 2 ** 27) ctx.depth = -1;
  return res;
}

function formatInner(ctx, value, recurseTimes) {
  ctx.indentationLvl += 2;
  const str = formatValue(ctx, value, recurseTimes);
  ctx.indentationLvl -= 2;
  return str;
}

function getBoxedBase(value, kind, ctx, keys, constructor, tag) {
  const proto = { Number, String, Boolean, BigInt, Symbol }[kind].prototype;
  if (kind === 'String') keys.splice(0, value.length);
  let base = `[${kind}`;
  if (kind !== constructor) base += constructor === null ? ' (null prototype)' : ` (${constructor})`;
  base += `: ${formatPrimitive(stylizeNoColor, proto.valueOf.call(value), ctx)}]`;
  if (tag !== '' && tag !== constructor) base += ` [${tag}]`;
  if (keys.length !== 0 || ctx.stylize === stylizeNoColor) return base;
  return ctx.stylize(base, kind.toLowerCase());
}

const functionText = Function.prototype.toString;
/** Node tells classes by their text, and takes one whose head has a parenthesis, as in `class A extends mixin(B)`, for a function. */
function showsAsClass(value) {
  const text = Reflect.apply(functionText, value, []), end = text.indexOf('{');
  return !text.slice(0, end).includes('(') || /^class\s+[^(]*?\s*{/.test(text.replace(/(\/\/[^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029])|\/\*(?s:.*?)\*\/)/g, ''));
}

function getFunctionBase(ctx, value, constructor, tag) {
  const info = sys.functionInfo(value);
  if (info & 4 && showsAsClass(value)) {
    let base = Object.hasOwn(value, 'name') && value.name ? `[class ${value.name}` : '[class (anonymous)';
    if (constructor !== 'Function' && constructor !== null) base += ` [${constructor}]`;
    if (tag !== '' && constructor !== tag) base += ` [${tag}]`;
    if (constructor !== null) {
      const superName = Object.getPrototypeOf(value).name;
      if (superName) base += ` extends ${superName}`;
    } else base += ' extends [null prototype]';
    return `${base}]`;
  }
  const type = `${info & 1 ? 'Async' : ''}${info & 2 ? 'Generator' : ''}Function`;
  let base = `[${type}`;
  if (constructor === null) base += ' (null prototype)';
  if (value.name === '') base += ' (anonymous)';
  else base += `: ${typeof value.name === 'string' ? value.name : formatValue(ctx, value.name, 0)}`;
  base += ']';
  if (constructor !== type && constructor !== null) base += ` ${constructor}`;
  if (tag !== '' && constructor !== tag) base += ` [${tag}]`;
  return base;
}

// ---- errors

function getStackString(ctx, error) {
  let stack;
  try { stack = error.stack; } catch { /* a getter or Error.prepareStackTrace that throws */ }
  if (typeof stack === 'string' && stack !== '') return stack;
  if (stack) {
    ctx.seen.push(error);
    ctx.indentationLvl += 4;
    const result = formatValue(ctx, stack);
    ctx.indentationLvl -= 4;
    ctx.seen.pop();
    return `${Error.prototype.toString.call(error)}\n    ${result}`;
  }
  return Error.prototype.toString.call(error);
}

function improveStack(stack, constructor, name, tag) {
  let len = name.length;
  if (typeof name !== 'string') stack = stack.replace(`${name}`, () => `${name} [${getPrefix(constructor, tag, 'Error').slice(0, -1)}]`);
  if (constructor === null || (String(name).endsWith('Error') && stack.startsWith(name) && (stack.length === len || stack[len] === ':' || stack[len] === '\n'))) {
    let fallback = 'Error';
    if (constructor === null) {
      const start = /^([A-Z][a-z_ A-Z0-9[\]()-]+)(?::|\n\s+at)/.exec(stack) || /^([a-z_A-Z0-9-]*Error)$/.exec(stack);
      fallback = start?.[1] || '';
      len = fallback.length;
      fallback ||= 'Error';
    }
    const prefix = getPrefix(constructor, tag, fallback).slice(0, -1);
    if (name !== prefix) {
      if (prefix.includes(name)) stack = len === 0 ? `${prefix}: ${stack}` : `${prefix}${stack.slice(len)}`;
      else stack = `${prefix} [${name}]${stack.slice(len)}`;
    }
  }
  return stack;
}

/** Underlines the package names of a stack line. */
/** Whether a line of a trace is in a module of the runtime. */
let ownModules;
const isOwnFrame = (line) => {
  const name = /^ {4}at (?:[^/\\(]+ \(|)node:(.+):\d+:\d+\)?$/.exec(line)?.[1];
  return name !== undefined && (ownModules ??= new Set(sys.builtinNames())).has(name);
};
const markModules = (ctx, line) => line.replace(/([/\\]node_modules[/\\])((?:@[^/\\]*[/\\])?[^/\\]*)/g, (all, folder, name) => folder + ctx.stylize(name, 'module'));
/** Greys out the working directory, and the parentheses around the location with it. */
function markCwd(ctx, line, cwd) {
  let at = line.indexOf(cwd);
  if (at === -1) return line;
  let after = at + cwd.length + 1;
  if (line.slice(at - 7, at) === 'file://') at -= 7;
  const paren = line[at - 1] === '(';
  if (paren) at--;
  const closed = paren && line.endsWith(')');
  return line.slice(0, at) + ctx.stylize(line.slice(at, after), 'undefined') + line.slice(after, closed ? -1 : undefined) + (closed ? ctx.stylize(')', 'undefined') : '');
}

/** Leaves out frames that the cause has too, and repeated runs of a deep recursion. */
function shortenTrace(ctx, err, frames) {
  let cause;
  try { ({ cause } = err); } catch { /* a getter that throws */ }
  if (cause != null && isError(cause)) {
    const text = getStackString(ctx, cause), at = text.indexOf('\n    at');
    if (at !== -1) {
      const [length, from] = sharedRun(frames, text.slice(at + 1).split('\n'));
      if (length > 0) frames.splice(from + 1, length - 2, ctx.stylize(`    ... ${length - 2} lines matching cause stack trace ...`, 'undefined'));
    }
  }
  if (frames.length <= 10) return frames;
  for (const [from, length, times] of repeatedRuns(frames).reverse()) {
    frames.splice(from, length * times, ctx.stylize(`    ... collapsed ${length * times} duplicate lines matching above ${times > 1 ? `${length} lines ${times} times...` : 'lines ...'}`, 'undefined'));
  }
  return frames;
}
/** The first run of more than three lines of `a` that is in `b` too: [length, start]. */
function sharedRun(a, b) {
  for (let i = 0; i < a.length - 3; i++) {
    const at = b.indexOf(a[i]);
    if (at === -1) continue;
    let length = 1;
    while (i + length < a.length && at + length < b.length && a[i + length] === b[at + length]) length++;
    if (length > 3) return [length, i];
  }
  return [0, 0];
}
/** Runs of lines that come again right after themselves: [start of the copies, length, how many]. */
function repeatedRuns(frames) {
  const out = [], places = new Map();
  frames.forEach((line, i) => { const list = places.get(line); if (list) list.push(i); else places.set(line, [i]); });
  if (frames.length - places.size <= 3) return out;
  const copies = (from, length) => {
    let times = 0;
    for (let next = from + length; ; next += length, times++) for (let j = 0; j < length; j++) if (frames[from + j] !== frames[next + j]) return times;
  };
  for (let i = 0; i < frames.length - 3; i++) {
    const list = places.get(frames[i]), later = list.slice(list.indexOf(i) + 1);
    if (later.length === 0 || later.at(-1) - i < 3) continue;
    // lengths to try: the greatest common divisor of the distances, then those met on the way to it
    let length = later.at(-1) - i;
    const others = new Set();
    if (later.length > 1) {
      let divisor = 0;
      for (const at of later) {
        for (let rest = at - i; rest !== 0;) {
          const next = divisor % rest;
          if (divisor !== 0) others.add(divisor);
          divisor = rest;
          rest = next;
        }
        if (divisor === 1) break;
      }
      length = divisor;
      others.delete(length);
    }
    let times = copies(i, length);
    for (const other of [...others].reverse()) {
      const n = copies(i, other);
      if (n * other > times * length) { length = other; times = n; }
    }
    if (times * length >= 3) {
      out.push([i + length, length, times]);
      i += length * (times + 1) - 1;
    }
  }
  return out;
}

function formatError(err, constructor, tag, ctx, keys) {
  let stack;
  try { stack = getStackString(ctx, err); } catch { return Object.prototype.toString.call(err); }
  // a getter that throws is shown as such, among the properties
  const read = (key) => { try { return [err[key]]; } catch { return []; } };
  const [name] = read('name'), [message] = read('message');
  if (!ctx.showHidden && keys.length !== 0) {
    for (const [key, found] of [['stack', [stack]], ['message', read('message')], ['name', read('name')]]) {
      const index = keys.indexOf(key);
      if (index !== -1 && found.length === 1 && (typeof found[0] !== 'string' || stack.includes(found[0]))) keys.splice(index, 1);
    }
  }
  const [errors] = read('errors');
  for (const key of ['cause', ...(Array.isArray(errors) ? ['errors'] : []), 'error', 'suppressed']) if (Object.hasOwn(err, key) && !keys.includes(key)) keys.push(key);
  stack = improveStack(stack, constructor, name ?? 'Error', tag);
  let pos = (message && stack.indexOf(message)) || -1;
  if (pos !== -1) pos += message.length;
  const stackStart = stack.indexOf('\n    at', pos);
  if (stackStart === -1) stack = `[${stack}]`;
  else {
    let newStack = stack.slice(0, stackStart);
    const lines = shortenTrace(ctx, err, stack.slice(stackStart + 1).split('\n'));
    if (ctx.colors) {
      let cwd, cwdUrl;
      try { cwd = process.cwd(); } catch { /* it was removed */ }
      for (let line of lines) {
        if (isOwnFrame(line)) line = ctx.stylize(line, 'undefined');
        else {
          line = markModules(ctx, line);
          if (cwd !== undefined) {
            const marked = markCwd(ctx, line, cwd);
            line = marked !== line ? marked : markCwd(ctx, line, cwdUrl ??= require('internal/url').pathToFileURL(cwd).href);
          }
        }
        newStack += `\n${line}`;
      }
    } else newStack += `\n${lines.join('\n')}`;
    stack = newStack;
  }
  if (ctx.indentationLvl !== 0) stack = stack.replaceAll('\n', `\n${' '.repeat(ctx.indentationLvl)}`);
  return stack;
}

// ---- layout

function groupArrayElements(ctx, output, value) {
  let totalLength = 0, maxLength = 0, i = 0;
  let outputLength = output.length;
  if (ctx.maxArrayLength < output.length) outputLength--;
  const separatorSpace = 2;
  const dataLen = new Array(outputLength);
  for (; i < outputLength; i++) {
    const len = getStringWidth(output[i], ctx.colors);
    dataLen[i] = len;
    totalLength += len + separatorSpace;
    if (maxLength < len) maxLength = len;
  }
  const actualMax = maxLength + separatorSpace;
  if (actualMax * 3 + ctx.indentationLvl < ctx.breakLength && (totalLength / actualMax > 5 || maxLength <= 6)) {
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
    const columns = Math.min(Math.round(Math.sqrt(2.5 * biasedMax * outputLength) / biasedMax),
                             Math.floor((ctx.breakLength - ctx.indentationLvl) / actualMax), ctx.compact * 4, 15);
    if (columns <= 1) return output;
    const tmp = [], maxLineLength = [];
    for (let c = 0; c < columns; c++) {
      let lineLength = 0;
      for (let j = c; j < output.length; j += columns) if (dataLen[j] > lineLength) lineLength = dataLen[j];
      maxLineLength.push(lineLength + separatorSpace);
    }
    let start = true;
    if (value !== undefined) {
      for (let k = 0; k < output.length; k++) {
        if (typeof value[k] !== 'number' && typeof value[k] !== 'bigint') { start = false; break; }
      }
    }
    for (let k = 0; k < outputLength; k += columns) {
      const max = Math.min(k + columns, outputLength);
      let str = '', j = k;
      for (; j < max - 1; j++) {
        const padding = maxLineLength[j - k] + output[j].length - dataLen[j];
        str += start ? `${output[j]}, `.padStart(padding, ' ') : `${output[j]}, `.padEnd(padding, ' ');
      }
      if (start) str += output[j].padStart(maxLineLength[j - k] + output[j].length - dataLen[j] - separatorSpace, ' ');
      else str += output[j];
      tmp.push(str);
    }
    if (ctx.maxArrayLength < output.length) tmp.push(output[outputLength]);
    output = tmp;
  }
  return output;
}

/**
 * A long text of several lines in pieces. Every level of a deeply nested value puts text around that of the level
 * below, so with strings alone the work would grow with the cube of the depth.
 */
class LongText {
  constructor(parts, length) { this.parts = parts; this.length = length; }
  toString() {
    const out = [], work = [this];
    while (work.length > 0) {
      const x = work.pop();
      if (typeof x === 'string') out.push(x); else for (let i = x.parts.length; i-- > 0;) work.push(x.parts[i]);
    }
    const text = out.join('');
    this.parts = [text];
    return text;
  }
}
const kLongText = 8192;
const isLong = (x) => typeof x !== 'string';
const plainTexts = (output) => (output.some(isLong) ? output.map(String) : output);
/** Joins pieces; the result is a string unless one of them is a LongText. */
const glue = (a, b) => (isLong(a) || isLong(b) ? new LongText([a, b], a.length + b.length) : a + b);

function isBelowBreakLength(ctx, output, start, base) {
  if (ctx.breakLength === Infinity) return !base.includes('\n') && !output.some((x) => isLong(x) || x.includes('\n'));
  const plain = !ctx.colors;
  let totalLength = output.length + start;
  if (totalLength + output.length > ctx.breakLength) return false;
  for (let i = 0; i < output.length; i++) {
    totalLength += plain ? output[i].length : stripAnsi(`${output[i]}`).length;
    if (totalLength > ctx.breakLength) return false;
  }
  return base === '' || !base.includes('\n');
}

function reduceToSingleString(ctx, output, base, braces, extrasType, recurseTimes, value) {
  if (ctx.compact !== true) {
    if (typeof ctx.compact === 'number' && ctx.compact >= 1) {
      const entries = output.length;
      if (extrasType === kArrayExtras && entries > 6) output = groupArrayElements(ctx, plainTexts(output), value);
      if (ctx.currentDepth - recurseTimes < ctx.compact && entries === output.length) {
        const start = output.length + ctx.indentationLvl + braces[0].length + base.length + 10;
        if (isBelowBreakLength(ctx, output, start, base)) {
          const joined = output.length === 1 ? output[0] : output.length === 2 ? `${output[0]}, ${output[1]}` : output.join(', ');
          if (!joined.includes('\n')) return base === '' ? `${braces[0]} ${joined} ${braces[1]}` : `${base} ${braces[0]} ${joined} ${braces[1]}`;
        }
      }
    }
    const indentation = `\n${' '.repeat(ctx.indentationLvl)}`;
    const before = `${base ? `${base} ` : ''}${braces[0]}${indentation}  `, between = `,${indentation}  `, after = `${indentation}${braces[1]}`;
    let length = before.length + after.length + between.length * (output.length - 1);
    for (let i = 0; i < output.length; i++) length += output[i].length;
    if (length < kLongText) return `${before}${output.join(between)}${after}`;
    const parts = [before];
    for (let i = 0; i < output.length; i++) { if (i > 0) parts.push(between); parts.push(output[i]); }
    parts.push(after);
    return new LongText(parts, length);
  }
  if (isBelowBreakLength(ctx, output, 0, base)) return `${braces[0]}${base ? ` ${base}` : ''} ${output.join(', ')} ${braces[1]}`;
  const indentation = `\n${' '.repeat(ctx.indentationLvl)}`;
  const ln = base === '' && braces[0].length === 1 ? ' ' : `${base ? ` ${base}` : ''}${indentation}  `;
  return `${braces[0]}${ln}${output.join(`,${indentation}  `)} ${braces[1]}`;
}

// ---- entries

const remainingText = (n) => `... ${n} more item${n > 1 ? 's' : ''}`;

function formatProxy(ctx, proxy, recurseTimes) {
  if (recurseTimes > ctx.depth && ctx.depth !== null) return ctx.stylize('Proxy [Array]', 'special');
  recurseTimes += 1;
  ctx.indentationLvl += 2;
  const res = [formatValue(ctx, proxy[0], recurseTimes), formatValue(ctx, proxy[1], recurseTimes)];
  ctx.indentationLvl -= 2;
  return reduceToSingleString(ctx, res, '', ['Proxy [', ']'], kArrayExtras, recurseTimes);
}

function formatNamespaceObject(keys, ctx, value, recurseTimes) {
  const output = new Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    try { output[i] = formatProperty(ctx, value, recurseTimes, keys[i], kObject); } catch (err) {
      if (!(err instanceof ReferenceError)) throw err;
      const tmp = { [keys[i]]: '' };
      output[i] = formatProperty(ctx, tmp, recurseTimes, keys[i], kObject);
      const pos = output[i].lastIndexOf(' ');
      output[i] = output[i].slice(0, pos + 1) + ctx.stylize('<uninitialized>', 'special');
    }
  }
  keys.length = 0;
  return output;
}

function formatArrayBuffer(ctx, value) {
  let bytes;
  try { bytes = new Uint8Array(value); } catch { return [ctx.stylize('(detached)', 'special')]; }
  const n = Math.min(Math.max(0, ctx.maxArrayLength), bytes.length);
  let str = Array.from(bytes.subarray(0, n), (b) => b.toString(16).padStart(2, '0')).join(' ');
  const remaining = bytes.length - n;
  if (remaining > 0) str += ` ... ${remaining} more byte${remaining > 1 ? 's' : ''}`;
  return [`${ctx.stylize('[Uint8Contents]', 'special')}: <${str}>`];
}

function formatArray(ctx, value, recurseTimes) {
  const valLen = value.length;
  const len = Math.min(Math.max(0, ctx.maxArrayLength), valLen);
  const remaining = valLen - len;
  const output = [];
  let i = 0;
  if (ctx.stylize === stylizeNoColor || ctx.stylize === stylizeWithColor) { // no code of the program runs while these are formatted
    ctx.indentationLvl += 2;
    for (const run = sys.plainRun(value, len); i < run; i++) output.push(formatPrimitiveOrNull(ctx, value[i]));
    ctx.indentationLvl -= 2;
  }
  for (; i < len; i++) {
    const own = sys.ownValue(value, i);
    if (own === undefined && !Object.hasOwn(value, i)) return formatArraySpecial(ctx, value, recurseTimes, len, output, i);
    output.push(own !== undefined ? formatInner(ctx, own, recurseTimes) : formatProperty(ctx, value, recurseTimes, i, kArray));
  }
  if (remaining > 0) output.push(remainingText(remaining));
  return output;
}
function formatArraySpecial(ctx, value, recurseTimes, maxLength, output, i) {
  const keys = ObjectKeys(value);
  let index = i;
  for (; i < keys.length && output.length < maxLength; i++) {
    const key = keys[i];
    const tmp = `${index}`;
    if (key > 2 ** 32 - 2) break;
    if (tmp !== key) {
      if (!isIndex(key)) break;
      const emptyItems = key - index;
      output.push(ctx.stylize(`<${emptyItems} empty item${emptyItems > 1 ? 's' : ''}>`, 'undefined'));
      index = +key;
      if (output.length === maxLength) break;
    }
    output.push(formatProperty(ctx, value, recurseTimes, key, kArray));
    index++;
  }
  const remaining = value.length - index;
  if (output.length !== maxLength) {
    if (remaining > 0) output.push(ctx.stylize(`<${remaining} empty item${remaining > 1 ? 's' : ''}>`, 'undefined'));
  } else if (remaining > 0) output.push(remainingText(remaining));
  return output;
}
const formatArrayLike = (ctx, value, recurseTimes) => formatArray(ctx, value, recurseTimes);

function formatTypedArray(value, length, ctx, ignored, recurseTimes) {
  const maxLength = Math.min(Math.max(0, ctx.maxArrayLength), length);
  const remaining = value.length - maxLength;
  const output = new Array(maxLength);
  const elementFormatter = value.length > 0 && typeof value[0] === 'number' ? formatNumber : formatBigInt;
  for (let i = 0; i < maxLength; ++i) output[i] = elementFormatter(ctx.stylize, value[i], ctx.numericSeparator);
  if (remaining > 0) output[maxLength] = remainingText(remaining);
  if (ctx.showHidden) {
    ctx.indentationLvl += 2;
    for (const key of ['BYTES_PER_ELEMENT', 'length', 'byteLength', 'byteOffset', 'buffer']) output.push(`${ctx.stylize(`[${key}]`, 'string')}: ${formatValue(ctx, value[key], recurseTimes, true)}`);
    ctx.indentationLvl -= 2;
  }
  return output;
}

// Entries of a weak collection are listed in sorted order: their real order is not observable.
function formatWeak(ctx, value, recurseTimes) {
  const isMap = kindOf(value) === 'WeakMap', entries = sys.previewEntries(value)[1];
  const step = isMap ? 2 : 1;
  const len = entries.length / step;
  const max = Math.min(Math.max(0, ctx.maxArrayLength), len);
  const output = [];
  ctx.indentationLvl += 2;
  for (let i = 0; i < max; i++) {
    const key = formatValue(ctx, entries[i * step], recurseTimes);
    output.push(isMap ? `${key} => ${formatValue(ctx, entries[i * 2 + 1], recurseTimes)}` : key);
  }
  ctx.indentationLvl -= 2;
  output.sort();
  if (len > max) output.push(remainingText(len - max));
  return output;
}

function formatSet(set, ctx, ignored, recurseTimes) {
  const length = kindOf(set) === 'Set' ? Reflect.get(Set.prototype, 'size', set) : NaN;
  const maxLength = Math.min(Math.max(0, ctx.maxArrayLength), Number.isNaN(length) ? Infinity : length);
  const output = [];
  ctx.indentationLvl += 2;
  let i = 0;
  for (const v of kindOf(set) === 'Set' ? Set.prototype.values.call(set) : set) {
    if (i >= maxLength) break;
    output.push(formatValue(ctx, v, recurseTimes));
    i++;
  }
  if (length - maxLength > 0) output.push(remainingText(length - maxLength));
  ctx.indentationLvl -= 2;
  return output;
}
function formatMap(map, ctx, ignored, recurseTimes) {
  const length = kindOf(map) === 'Map' ? Reflect.get(Map.prototype, 'size', map) : NaN;
  const maxLength = Math.min(Math.max(0, ctx.maxArrayLength), Number.isNaN(length) ? Infinity : length);
  const output = [];
  ctx.indentationLvl += 2;
  let i = 0;
  for (const { 0: k, 1: v } of kindOf(map) === 'Map' ? Map.prototype.entries.call(map) : map) {
    if (i >= maxLength) break;
    output.push(glue(glue(formatValue(ctx, k, recurseTimes), ' => '), formatValue(ctx, v, recurseTimes)));
    i++;
  }
  if (length - maxLength > 0) output.push(remainingText(length - maxLength));
  ctx.indentationLvl -= 2;
  return output;
}

function formatIterator(braces, ctx, value, recurseTimes) {
  const { 0: isKeyValue, 1: entries } = sys.previewEntries(value);
  if (isKeyValue) {
    braces[0] = braces[0].replace(/ Iterator] {$/, ' Entries] {');
    const len = entries.length / 2;
    const max = Math.min(Math.max(0, ctx.maxArrayLength), len);
    const output = [];
    ctx.indentationLvl += 2;
    for (let i = 0; i < max; i++) {
      output.push(reduceToSingleString(ctx, [formatValue(ctx, entries[i * 2], recurseTimes), formatValue(ctx, entries[i * 2 + 1], recurseTimes)],
                                       '', ['[', ']'], kArrayExtras, recurseTimes));
    }
    ctx.indentationLvl -= 2;
    if (len > max) output.push(remainingText(len - max));
    return output;
  }
  const max = Math.min(Math.max(0, ctx.maxArrayLength), entries.length);
  const output = [];
  ctx.indentationLvl += 2;
  for (let i = 0; i < max; i++) output.push(formatValue(ctx, entries[i], recurseTimes));
  ctx.indentationLvl -= 2;
  if (entries.length > max) output.push(remainingText(entries.length - max));
  return output;
}

function formatPromise(ctx, value, recurseTimes) {
  const { 0: state, 1: result } = sys.promiseDetails(value);
  if (state === 0) return [ctx.stylize('<pending>', 'special')];
  ctx.indentationLvl += 2;
  const str = formatValue(ctx, result, recurseTimes);
  ctx.indentationLvl -= 2;
  return [state === 2 ? glue(`${ctx.stylize('<rejected>', 'special')} `, str) : str];
}

function formatProperty(ctx, value, recurseTimes, key, type, desc, original = value) {
  let name, str, extra = ' ';
  const own = desc === undefined ? sys.ownValue(value, key) : desc.value;
  if (own === undefined) desc ||= Object.getOwnPropertyDescriptor(value, key) || { value: value[key], configurable: true, enumerable: true };
  if (own !== undefined || desc.value !== undefined) {
    const diff = ctx.compact !== true || type !== kObject ? 2 : 3;
    ctx.indentationLvl += diff;
    str = formatValue(ctx, own !== undefined ? own : desc.value, recurseTimes);
    if (diff === 3 && ctx.breakLength < getStringWidth(`${str}`, ctx.colors)) extra = `\n${' '.repeat(ctx.indentationLvl)}`;
    ctx.indentationLvl -= diff;
  } else if (desc.get !== undefined) {
    const label = desc.set !== undefined ? 'Getter/Setter' : 'Getter';
    const s = ctx.stylize, sp = 'special';
    if (ctx.getters && (ctx.getters === true || (ctx.getters === 'get' && desc.set === undefined) || (ctx.getters === 'set' && desc.set !== undefined))) {
      ctx.indentationLvl += 2;
      try {
        const tmp = Reflect.apply(desc.get, original, []);
        if (tmp === null) str = `${s(`[${label}:`, sp)} ${s('null', 'null')}${s(']', sp)}`;
        else if (typeof tmp === 'object' || typeof tmp === 'function') str = `${s(`[${label}]`, sp)} ${formatValue(ctx, tmp, recurseTimes)}`;
        else str = `${s(`[${label}:`, sp)} ${formatPrimitive(s, tmp, ctx)}${s(']', sp)}`;
      } catch (err) {
        str = `${s(`[${label}:`, sp)} <Inspection threw (${formatValue(ctx, err, recurseTimes)})>${s(']', sp)}`;
      }
      ctx.indentationLvl -= 2;
    } else str = s(`[${label}]`, sp);
  } else if (desc.set !== undefined) str = ctx.stylize('[Setter]', 'special');
  else str = ctx.stylize('undefined', 'undefined');
  if (type === kArray) return str;
  if (typeof key === 'symbol') {
    name = ctx.stylize(Symbol.prototype.toString.call(key).replace(escapeNoQuote, escapeOne), 'symbol');
  } else if (key === '__proto__') name = "['__proto__']";
  else if (strRegExp.test(key)) name = ctx.stylize(key, 'name');
  else name = ctx.stylize(strEscape(key), 'string');
  if (desc !== undefined && desc.enumerable === false) name = `[${name}]`;
  return isLong(str) ? glue(`${name}:${extra}`, str) : `${name}:${extra}${str}`;
}

// ---- format

function hasBuiltInToString(value) {
  const proxy = sys.proxyDetails(value);
  if (proxy !== undefined) { return proxy[0] === null || hasBuiltInToString(proxy[0]); }
  const named = typeof value.toString === 'function', primitive = typeof value[Symbol.toPrimitive] === 'function';
  if (!named && !primitive) return true;
  const converts = (o) => (named && Object.hasOwn(o, 'toString')) || (primitive && Object.hasOwn(o, Symbol.toPrimitive));
  if (converts(value)) return false;
  let pointer = value;
  do { pointer = Object.getPrototypeOf(pointer); } while (!converts(pointer));
  const descriptor = Object.getOwnPropertyDescriptor(pointer, 'constructor');
  return descriptor !== undefined && typeof descriptor.value === 'function' && builtInObjects.has(descriptor.value.name);
}

function formatWithOptions(inspectOptions, ...args) {
  validateObject(inspectOptions, 'inspectOptions', 2);
  return formatWithOptionsInternal(inspectOptions, args);
}
const format = (...args) => formatWithOptionsInternal(undefined, args);

function formatWithOptionsInternal(inspectOptions, args) {
  const first = args[0], separated = inspectOptions?.numericSeparator ?? inspectDefaults.numericSeparator;
  let a = 0, str = '', join = '';
  if (typeof first === 'string') {
    if (args.length === 1) return first;
    let tempStr, lastPos = 0;
    for (let i = 0; i < first.length - 1; i++) {
      if (first.charCodeAt(i) !== 37) continue;
      const nextChar = first.charCodeAt(++i);
      if (a + 1 !== args.length) {
        switch (nextChar) {
          case 115: {
            const tempArg = args[++a];
            if (typeof tempArg === 'number') tempStr = formatNumber(stylizeNoColor, tempArg, separated);
            else if (typeof tempArg === 'bigint') tempStr = formatBigInt(stylizeNoColor, tempArg, separated);
            else if (typeof tempArg !== 'object' || tempArg === null || !hasBuiltInToString(tempArg)) tempStr = String(tempArg);
            else tempStr = inspect(tempArg, { ...inspectOptions, depth: 0, colors: false, compact: 3 });
            break;
          }
          case 106: tempStr = tryStringify(args[++a]); break;
          case 100: {
            const tempNum = args[++a];
            if (typeof tempNum === 'bigint') tempStr = formatBigInt(stylizeNoColor, tempNum, separated);
            else if (typeof tempNum === 'symbol') tempStr = 'NaN';
            else tempStr = formatNumber(stylizeNoColor, Number(tempNum), separated);
            break;
          }
          case 79: tempStr = inspect(args[++a], inspectOptions); break;
          case 111: tempStr = inspect(args[++a], { ...inspectOptions, showHidden: true, showProxy: true, depth: 4 }); break;
          case 105: {
            const tempInteger = args[++a];
            if (typeof tempInteger === 'bigint') tempStr = formatBigInt(stylizeNoColor, tempInteger, separated);
            else if (typeof tempInteger === 'symbol') tempStr = 'NaN';
            else tempStr = formatNumber(stylizeNoColor, Number.parseInt(tempInteger), separated);
            break;
          }
          case 102: {
            const tempFloat = args[++a];
            tempStr = typeof tempFloat === 'symbol' ? 'NaN' : formatNumber(stylizeNoColor, Number.parseFloat(tempFloat), separated);
            break;
          }
          case 99: a += 1; tempStr = ''; break;
          case 37: str += first.slice(lastPos, i); lastPos = i + 1; continue;
          default: continue;
        }
        if (lastPos !== i - 1) str += first.slice(lastPos, i - 1);
        str += tempStr;
        lastPos = i + 1;
      } else if (nextChar === 37) {
        str += first.slice(lastPos, i);
        lastPos = i + 1;
      }
    }
    if (lastPos !== 0) {
      a++;
      join = ' ';
      if (lastPos < first.length) str += first.slice(lastPos);
    }
  }
  while (a < args.length) {
    const value = args[a];
    str = `${str}${join}${typeof value !== 'string' ? inspect(value, inspectOptions) : value}`;
    join = ' ';
    a++;
  }
  return str;
}

function tryStringify(arg) {
  try { return JSON.stringify(arg); } catch (err) {
    if (err.name === 'TypeError' && `${err.message}`.split('\n', 1)[0] === 'Converting circular structure to JSON') return '[Circular]';
    throw err;
  }
}

// ---- widths

// Characters that are wide in East Asia, besides emoji: where that begins and ends in turn, as distances in base 36.
const kWide = '3cw 2o 3ih 2 lh 8 2a 6 1kg q 1 2h c 5y q 27 2 2e 2 2v 5 17 1 2m 1 2e 9 1c 1 14 8 mkd 3 1j wp t hv 8mc 6l8 e8 ls a m z 1 j 1 4 45 2o 3j 7 m49 5 b 7 9 5p2 15 w 2p 37 6pp 4 1 7 1 2 1 83 f 1 t 3 2 1 e 4 8 b0 6bo 2f 9 n 615 3 d 18 4 9 n 6 2oq 1eke 2 1eke';
const oddWidth = /[\p{Emoji_Presentation}\p{Cc}\p{Cf}\p{Me}\p{Mn}]/u, emoji = /\p{Emoji_Presentation}/u;
let wide;
function widthOf(char) {
  const code = char.codePointAt(0);
  if (code >= 0x1100) {
    if (wide === undefined) { let at = 0; wide = kWide.split(' ').map((d) => (at += parseInt(d, 36))); }
    let from = 0, to = wide.length;
    while (from < to) { const mid = (from + to) >> 1; if (wide[mid] <= code) from = mid + 1; else to = mid; }
    if ((from & 1) === 1) return 2;
  }
  return code === 0xad || !oddWidth.test(char) ? 1 : emoji.test(char) ? 2 : 0;
}
// operating system commands up to their end, then the control sequences
const ansiPattern = '(?:\\u001B\\][\\s\\S]*?(?:\\u0007|\\u001B\\u005C|\\u009C))|[\\u001B\\u009B][[\\]()#;?]*(?:\\d{1,4}(?:[;:]\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]';
const ansi = new RegExp(ansiPattern, 'g');
const stripVTControlCharacters = (str) => { require('internal/validators').validateString(str, 'str'); return str.replace(ansi, ''); };
function getStringWidth(str, removeControlChars = true) {
  let width = 0;
  if (removeControlChars) str = stripVTControlCharacters(str);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 127) { for (const char of str.slice(i).normalize('NFC')) width += widthOf(char); break; }
    if (code >= 32) width++;
  }
  return width;
}

module.exports = { inspect, format, formatWithOptions, inspectDefaultOptions: inspectDefaults, getStringWidth, stripVTControlCharacters, isError, formatNumber, formatBigInt, getOwnNonIndexProperties };
void ERR_INVALID_ARG_TYPE; void validateOneOf;
