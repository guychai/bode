// Assembles WebAssembly's text format, as far as the core test suite uses it, for tools/wasmtest.mjs.
//
//   parse(source)        -> S-expressions: arrays (with a line), atoms (strings), strings (Bytes)
//   assemble(module)     -> { bytes, exports: field -> [parameter types, result types] }
//   constant(expression) -> { type, bits } for (i32.const 1) and the like, NaN patterns included
//
// It checks nothing beyond names it cannot resolve: judging a module is up to the engine under test.

export class Bytes { constructor(s) { this.s = s; } }
const isId = (x) => typeof x === 'string' && x[0] === '$';
const fail = (message) => { throw new Error(message); };

// ---- S-expressions. Sources are read as latin1, so that strings are bytes.

export function parse(src) {
  let i = 0, line = 1;
  const utf8 = (cp) => Buffer.from(String.fromCodePoint(cp), 'utf8').toString('latin1');
  function string() {
    let out = '';
    for (i++; src[i] !== '"'; i++) {
      if (i >= src.length || src[i] === '\n') fail(`unclosed string in line ${line}`);
      if (src[i] !== '\\') { out += src[i]; continue; }
      const c = src[++i], plain = { t: '\t', n: '\n', r: '\r', '"': '"', "'": "'", '\\': '\\' }[c];
      if (plain) out += plain;
      else if (c === 'u') { const end = src.indexOf('}', i); out += utf8(parseInt(src.slice(i + 2, end).replaceAll('_', ''), 16)); i = end; } else { out += String.fromCharCode(parseInt(src.slice(i, i + 2), 16)); i++; }
    }
    i++;
    return out;
  }
  function list(end, note = false) {
    const out = [];
    out.line = line;
    for (;;) {
      const c = src[i];
      if (c === undefined) { if (end) fail('unexpected end'); return out; }
      if (c === '\n') { line++; i++; } else if (c === ' ' || c === '\t' || c === '\r') i++;
      else if (c === ';' && src[i + 1] === ';') { while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++; } else if (c === '(' && src[i + 1] === ';') {
        let depth = 1;
        for (i += 2; depth; i++) {
          if (i >= src.length) fail('unclosed comment');
          if (src[i] === '\n') line++;
          else if (src[i] === '(' && src[i + 1] === ';') { depth++; i++; } else if (src[i] === ';' && src[i + 1] === ')') { depth--; i++; }
        }
      } else if (c === '(') {
        i++;
        const hidden = note || src[i] === '@', inner = list(true, hidden); // an annotation may hold anything
        if (!hidden) out.push(inner);
      } else if (c === ')') { if (!end) fail(`unexpected ) in line ${line}`); i++; return out; } else if (c === '"') out.push(new Bytes(string()));
      else {
        const start = i;
        while (i < src.length && !' \t\r\n()";'.includes(src[i])) i++;
        if (i === start && note) i++;
        else if (i === start) fail(`unexpected ${c} in line ${line}`);
        const atom = src.slice(start, i);
        out.push((atom === '$' || atom === '@') && src[i] === '"' ? atom + string() : atom);
      }
    }
  }
  return list(false);
}

// ---- numbers

const integer = (s) => { s = s.replaceAll('_', ''); return s[0] === '-' ? -BigInt(s.slice(1)) : BigInt(s[0] === '+' ? s.slice(1) : s); };
/** The bits of a float with `p` bits of precision and `w` bits of exponent, rounded once. */
function floatBits(text, w, p) {
  const s = text.replaceAll('_', ''), sign = s[0] === '-' ? 1n : 0n, t = s.replace(/^[+-]/, '');
  const m = BigInt(p - 1), top = sign << (m + BigInt(w)), all = (1n << BigInt(w)) - 1n;
  if (t === 'inf') return top | (all << m);
  if (t === 'nan') return top | (all << m) | (1n << (m - 1n));
  if (t.startsWith('nan:')) return top | (all << m) | BigInt(t.slice(4));
  const hex = /^0x([0-9a-f]*)\.?([0-9a-f]*)(?:p([+-]?\d+))?$/i.exec(t), dec = /^(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(t);
  if (!hex && !dec) fail(`bad number ${text}`);
  const [, whole, part, exponent = '0'] = hex ?? dec;
  let n = BigInt((hex ? '0x' : '') + (whole + part || '0')), d = 1n, e = Number(exponent);
  if (hex) { e -= 4 * part.length; if (e > 0) n <<= BigInt(e); else d <<= BigInt(-e); } else { e -= part.length; if (e > 0) n *= 10n ** BigInt(e); else d *= 10n ** BigInt(-e); }
  if (n === 0n) return top;
  const size = (x) => x.toString(2).length, bias = 2 ** (w - 1) - 1;
  let q = size(n) - size(d); // value is in 2^(q-1) .. 2^(q+1)
  if (q >= 0 ? n < (d << BigInt(q)) : (n << BigInt(-q)) < d) q--;
  const shift = Math.max(q, 1 - bias) - (p - 1); // the value of the last bit
  const a = shift < 0 ? n << BigInt(-shift) : n, b = shift > 0 ? d << BigInt(shift) : d;
  let r = a / b;
  const rest = 2n * (a % b);
  if (rest > b || (rest === b && r & 1n)) r++;
  // r includes the hidden bit, which adds one to the exponent when it is there
  const bits = r + (BigInt(Math.max(q, 1 - bias) + bias - 1) << m);
  return top | (bits >= all << m ? all << m : bits);
}
const lanes = { i8x16: [16, 8], i16x8: [8, 16], i32x4: [4, 32], i64x2: [2, 64], f32x4: [4, 32], f64x2: [2, 64] };
const laneBits = (shape, text) => (shape === 'f32' || shape === 'f32x4' ? floatBits(text, 8, 24) : shape === 'f64' || shape === 'f64x2' ? floatBits(text, 11, 53) : BigInt.asUintN(shape in lanes ? lanes[shape][1] : Number(shape.slice(1)), integer(text)));
/** A constant with the bits that count: NaN patterns leave some out. */
export function constant(x) {
  const type = x[0].slice(0, x[0].indexOf('.'));
  if (type === 'ref') return { type, kind: x[0].slice(4), args: x.slice(1) };
  const pattern = (shape, text, width) => {
    const quiet = width === 32 ? 0x7fc00000n : 0x7ff8000000000000n, any = (1n << BigInt(width)) - 1n;
    return text === 'nan:canonical' ? [quiet, any >> 1n] : text === 'nan:arithmetic' ? [quiet, quiet] : [laneBits(shape, text), any];
  };
  if (type !== 'v128') { const [bits, mask] = pattern(type, x[1], Number(type.slice(1))); return { type, bits, mask }; }
  const [count, width] = lanes[x[1]];
  let bits = 0n, mask = 0n;
  for (let i = 0; i < count; i++) { const [b, m] = pattern(x[1], x[2 + i], width); bits |= b << BigInt(i * width); mask |= m << BigInt(i * width); }
  return { type, bits, mask };
}

// ---- instructions: names in the order of their opcodes, `-` for gaps

const opcodes = new Map(); // name -> [encoding, immediates]
const place = (prefix, from, names, immediates = '') => {
  let code = from;
  for (const name of names.trim().split(/\s+/)) { if (name !== '-') opcodes.set(name, [prefix === undefined ? [code] : [prefix, ...unsigned(code)], immediates]); code++; }
};
function unsigned(n) { const out = []; for (n = BigInt(n); ;) { const b = Number(n & 127n); n >>= 7n; if (n === 0n) { out.push(b); return out; } out.push(b | 128); } }
function signed(n) { const out = []; for (n = BigInt(n); ;) { const b = Number(n & 127n); n >>= 7n; if ((n === 0n && !(b & 64)) || (n === -1n && b & 64)) { out.push(b); return out; } out.push(b | 128); } }
const each = (types, names) => types.split(' ').map((t) => names.split(' ').map((n) => (n === '-' ? n : `${t}.${n}`)).join(' ')).join(' ');
place(undefined, 0x00, 'unreachable nop');
place(undefined, 0x08, 'throw', 'tag'); place(undefined, 0x09, 'rethrow', 'label'); place(undefined, 0x0a, 'throw_ref');
place(undefined, 0x0c, 'br br_if', 'label'); place(undefined, 0x0e, 'br_table', 'labels'); place(undefined, 0x0f, 'return');
place(undefined, 0x10, 'call', 'func'); place(undefined, 0x11, 'call_indirect', 'indirect'); place(undefined, 0x12, 'return_call', 'func'); place(undefined, 0x13, 'return_call_indirect', 'indirect'); place(undefined, 0x14, 'call_ref return_call_ref', 'type');
place(undefined, 0x1a, 'drop'); place(undefined, 0x1b, 'select', 'select');
place(undefined, 0x20, 'local.get local.set local.tee', 'local'); place(undefined, 0x23, 'global.get global.set', 'global'); place(undefined, 0x25, 'table.get table.set', 'table');
place(undefined, 0x28, 'i32.load i64.load f32.load f64.load i32.load8_s i32.load8_u i32.load16_s i32.load16_u i64.load8_s i64.load8_u i64.load16_s i64.load16_u i64.load32_s i64.load32_u i32.store i64.store f32.store f64.store i32.store8 i32.store16 i64.store8 i64.store16 i64.store32', 'memarg');
place(undefined, 0x3f, 'memory.size memory.grow', 'memory');
place(undefined, 0x41, 'i32.const i64.const f32.const f64.const', 'const');
place(undefined, 0x45, `${each('i32 i64', 'eqz eq ne lt_s lt_u gt_s gt_u le_s le_u ge_s ge_u')} ${each('f32 f64', 'eq ne lt gt le ge')} ${each('i32 i64', 'clz ctz popcnt add sub mul div_s div_u rem_s rem_u and or xor shl shr_s shr_u rotl rotr')} ${each('f32 f64', 'abs neg ceil floor trunc nearest sqrt add sub mul div min max copysign')}
  i32.wrap_i64 i32.trunc_f32_s i32.trunc_f32_u i32.trunc_f64_s i32.trunc_f64_u i64.extend_i32_s i64.extend_i32_u i64.trunc_f32_s i64.trunc_f32_u i64.trunc_f64_s i64.trunc_f64_u
  f32.convert_i32_s f32.convert_i32_u f32.convert_i64_s f32.convert_i64_u f32.demote_f64 f64.convert_i32_s f64.convert_i32_u f64.convert_i64_s f64.convert_i64_u f64.promote_f32
  i32.reinterpret_f32 i64.reinterpret_f64 f32.reinterpret_i32 f64.reinterpret_i64 i32.extend8_s i32.extend16_s i64.extend8_s i64.extend16_s i64.extend32_s`);
place(undefined, 0xd0, 'ref.null', 'heap'); place(undefined, 0xd1, 'ref.is_null'); place(undefined, 0xd2, 'ref.func', 'func'); place(undefined, 0xd3, 'ref.eq ref.as_non_null'); place(undefined, 0xd5, 'br_on_null br_on_non_null', 'label');
place(0xfb, 0, 'struct.new struct.new_default', 'type'); place(0xfb, 2, 'struct.get struct.get_s struct.get_u struct.set', 'field');
place(0xfb, 6, 'array.new array.new_default', 'type'); place(0xfb, 8, 'array.new_fixed', 'fixed'); place(0xfb, 9, 'array.new_data', 'type data'); place(0xfb, 10, 'array.new_elem', 'type elem');
place(0xfb, 11, 'array.get array.get_s array.get_u array.set', 'type'); place(0xfb, 15, 'array.len'); place(0xfb, 16, 'array.fill', 'type'); place(0xfb, 17, 'array.copy', 'type type'); place(0xfb, 18, 'array.init_data', 'type data'); place(0xfb, 19, 'array.init_elem', 'type elem');
place(0xfb, 20, 'ref.test', 'reftype'); place(0xfb, 22, 'ref.cast', 'reftype'); place(0xfb, 24, 'br_on_cast br_on_cast_fail', 'cast'); place(0xfb, 26, 'any.convert_extern extern.convert_any ref.i31 i31.get_s i31.get_u');
place(0xfc, 0, `${each('i32', 'trunc_sat_f32_s trunc_sat_f32_u trunc_sat_f64_s trunc_sat_f64_u')} ${each('i64', 'trunc_sat_f32_s trunc_sat_f32_u trunc_sat_f64_s trunc_sat_f64_u')}`);
place(0xfc, 8, 'memory.init', 'init memory data'); place(0xfc, 9, 'data.drop', 'data'); place(0xfc, 10, 'memory.copy', 'pair memory'); place(0xfc, 11, 'memory.fill', 'memory');
place(0xfc, 12, 'table.init', 'init table elem'); place(0xfc, 13, 'elem.drop', 'elem'); place(0xfc, 14, 'table.copy', 'pair table'); place(0xfc, 15, 'table.grow table.size table.fill', 'table');
place(0xfd, 0, 'v128.load v128.load8x8_s v128.load8x8_u v128.load16x4_s v128.load16x4_u v128.load32x2_s v128.load32x2_u v128.load8_splat v128.load16_splat v128.load32_splat v128.load64_splat v128.store', 'memarg');
place(0xfd, 12, 'v128.const', 'const'); place(0xfd, 13, 'i8x16.shuffle', 'shuffle'); place(0xfd, 14, 'i8x16.swizzle i8x16.splat i16x8.splat i32x4.splat i64x2.splat f32x4.splat f64x2.splat');
place(0xfd, 21, 'i8x16.extract_lane_s i8x16.extract_lane_u i8x16.replace_lane i16x8.extract_lane_s i16x8.extract_lane_u i16x8.replace_lane i32x4.extract_lane i32x4.replace_lane i64x2.extract_lane i64x2.replace_lane f32x4.extract_lane f32x4.replace_lane f64x2.extract_lane f64x2.replace_lane', 'lane');
place(0xfd, 35, `${each('i8x16 i16x8 i32x4', 'eq ne lt_s lt_u gt_s gt_u le_s le_u ge_s ge_u')} ${each('f32x4 f64x2', 'eq ne lt gt le ge')} v128.not v128.and v128.andnot v128.or v128.xor v128.bitselect v128.any_true`);
place(0xfd, 84, 'v128.load8_lane v128.load16_lane v128.load32_lane v128.load64_lane v128.store8_lane v128.store16_lane v128.store32_lane v128.store64_lane', 'memarg lane'); place(0xfd, 92, 'v128.load32_zero v128.load64_zero', 'memarg');
place(0xfd, 94, `f32x4.demote_f64x2_zero f64x2.promote_low_f32x4 ${each('i8x16', 'abs neg popcnt all_true bitmask narrow_i16x8_s narrow_i16x8_u')} f32x4.ceil f32x4.floor f32x4.trunc f32x4.nearest ${each('i8x16', 'shl shr_s shr_u add add_sat_s add_sat_u sub sub_sat_s sub_sat_u')} f64x2.ceil f64x2.floor ${each('i8x16', 'min_s min_u max_s max_u')} f64x2.trunc i8x16.avgr_u
  i16x8.extadd_pairwise_i8x16_s i16x8.extadd_pairwise_i8x16_u i32x4.extadd_pairwise_i16x8_s i32x4.extadd_pairwise_i16x8_u
  ${each('i16x8', 'abs neg q15mulr_sat_s all_true bitmask narrow_i32x4_s narrow_i32x4_u extend_low_i8x16_s extend_high_i8x16_s extend_low_i8x16_u extend_high_i8x16_u shl shr_s shr_u add add_sat_s add_sat_u sub sub_sat_s sub_sat_u')} f64x2.nearest ${each('i16x8', 'mul min_s min_u max_s max_u - avgr_u extmul_low_i8x16_s extmul_high_i8x16_s extmul_low_i8x16_u extmul_high_i8x16_u')}
  ${each('i32x4', 'abs neg - all_true bitmask - - extend_low_i16x8_s extend_high_i16x8_s extend_low_i16x8_u extend_high_i16x8_u shl shr_s shr_u add - - sub - - - mul min_s min_u max_s max_u dot_i16x8_s - extmul_low_i16x8_s extmul_high_i16x8_s extmul_low_i16x8_u extmul_high_i16x8_u')}
  ${each('i64x2', 'abs neg - all_true bitmask - - extend_low_i32x4_s extend_high_i32x4_s extend_low_i32x4_u extend_high_i32x4_u shl shr_s shr_u add - - sub - - - mul eq ne lt_s gt_s le_s ge_s extmul_low_i32x4_s extmul_high_i32x4_s extmul_low_i32x4_u extmul_high_i32x4_u')}
  ${each('f32x4 f64x2', 'abs neg - sqrt add sub mul div min max pmin pmax')}
  i32x4.trunc_sat_f32x4_s i32x4.trunc_sat_f32x4_u f32x4.convert_i32x4_s f32x4.convert_i32x4_u i32x4.trunc_sat_f64x2_s_zero i32x4.trunc_sat_f64x2_u_zero f64x2.convert_low_i32x4_s f64x2.convert_low_i32x4_u
  i8x16.relaxed_swizzle i32x4.relaxed_trunc_f32x4_s i32x4.relaxed_trunc_f32x4_u i32x4.relaxed_trunc_f64x2_s_zero i32x4.relaxed_trunc_f64x2_u_zero f32x4.relaxed_madd f32x4.relaxed_nmadd f64x2.relaxed_madd f64x2.relaxed_nmadd
  i8x16.relaxed_laneselect i16x8.relaxed_laneselect i32x4.relaxed_laneselect i64x2.relaxed_laneselect f32x4.relaxed_min f32x4.relaxed_max f64x2.relaxed_min f64x2.relaxed_max i16x8.relaxed_q15mulr_s i16x8.relaxed_dot_i8x16_i7x16_s i32x4.relaxed_dot_i8x16_i7x16_add_s`);
place(0xfe, 0, 'memory.atomic.notify memory.atomic.wait32 memory.atomic.wait64', 'memarg'); place(0xfe, 3, 'atomic.fence', 'zero');
place(0xfe, 16, `i32.atomic.load i64.atomic.load i32.atomic.load8_u i32.atomic.load16_u i64.atomic.load8_u i64.atomic.load16_u i64.atomic.load32_u i32.atomic.store i64.atomic.store i32.atomic.store8 i32.atomic.store16 i64.atomic.store8 i64.atomic.store16 i64.atomic.store32
  ${['add', 'sub', 'and', 'or', 'xor', 'xchg', 'cmpxchg'].map((op) => `i32.atomic.rmw.${op} i64.atomic.rmw.${op} i32.atomic.rmw8.${op}_u i32.atomic.rmw16.${op}_u i64.atomic.rmw8.${op}_u i64.atomic.rmw16.${op}_u i64.atomic.rmw32.${op}_u`).join(' ')}`, 'memarg');
/** The natural alignment, as its logarithm. */
function naturalAlign(name) {
  const m = /(?:load|store|wait|rmw)(8x8|16x4|32x2|8|16|32|64)?/.exec(name), width = m?.[1] ?? (name.startsWith('v128') ? '128' : /notify/.test(name) ? '32' : name.slice(1, 3));
  return Math.log2((/x/.test(width) ? 64 : Number(width)) / 8);
}

// ---- types

const heaps = { noexn: 0x74, nofunc: 0x73, noextern: 0x72, none: 0x71, func: 0x70, extern: 0x6f, any: 0x6e, eq: 0x6d, i31: 0x6c, struct: 0x6b, array: 0x6a, exn: 0x69 };
const shortTypes = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c, v128: 0x7b, i8: 0x78, i16: 0x77, nullref: 0x71, nullfuncref: 0x73, nullexternref: 0x72, nullexnref: 0x74 };
for (const name of ['func', 'extern', 'any', 'eq', 'i31', 'struct', 'array', 'exn']) shortTypes[`${name}ref`] = heaps[name];

export const vector = (items) => [...unsigned(items.length), ...items.flat()];
export const section = (id, content) => [id, ...unsigned(content.length), ...content];
export const nameBytes = (s) => [...unsigned(s.length), ...Buffer.from(s, 'latin1')];
const littleEndian = (bits, size) => { const out = []; for (let i = 0; i < size; i++) out.push(Number((bits >> BigInt(8 * i)) & 255n)); return out; };
export const constBytes = ({ type, bits }) => (type === 'i32' ? [0x41, ...signed(BigInt.asIntN(32, bits))] : type === 'i64' ? [0x42, ...signed(BigInt.asIntN(64, bits))] : type === 'f32' ? [0x43, ...littleEndian(bits, 4)] : type === 'f64' ? [0x44, ...littleEndian(bits, 8)] : [0xfd, 0x0c, ...littleEndian(bits, 16)]);
export const HEADER = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];

// ---- modules

export function assemble(module) {
  let fields = module.slice(1);
  if (isId(fields[0])) fields = fields.slice(1);
  const names = {}, sizes = {};
  for (const space of ['type', 'func', 'table', 'memory', 'global', 'tag', 'elem', 'data']) { names[space] = new Map(); sizes[space] = 0; }
  const index = (space, x, map = names[space]) => {
    if (isId(x)) return map.get(x) ?? fail(`unknown ${space} ${x}`);
    if (typeof x !== 'string' || !/^(0x[0-9a-fA-F_]+|[0-9_]+)$/.test(x)) fail(`${space} index expected, not ${JSON.stringify(x)}`);
    return Number(integer(x));
  };
  const ref = (space, x) => unsigned(index(space, x));
  const isIndex = (x) => typeof x === 'string' && /^(\$|[0-9])/.test(x);

  // types come first: everything else may use them
  const recs = [], types = [], fieldNames = [], plain = new Map();
  const heap = (x) => (x in heaps ? [heaps[x]] : signed(index('type', x)));
  const valueType = (x) => {
    if (typeof x === 'string') return [shortTypes[x] ?? fail(`unknown type ${x}`)];
    if (x[0] !== 'ref') fail(`unknown type ${x[0]}`);
    return x[1] === 'null' ? [0x63, ...heap(x[2])] : [0x64, ...heap(x[1])];
  };
  const fieldType = (x) => (Array.isArray(x) && x[0] === 'mut' ? [...valueType(x[1]), 1] : [...valueType(x), 0]);
  /** Reads (param ...)* (result ...)* from list `x` at `i`. */
  const signature = (x, i, locals) => {
    const params = [], results = [];
    for (; Array.isArray(x[i]) && x[i][0] === 'param'; i++) {
      if (isId(x[i][1])) { locals?.set(x[i][1], params.length); params.push(valueType(x[i][2])); } else for (const t of x[i].slice(1)) params.push(valueType(t));
    }
    for (; Array.isArray(x[i]) && x[i][0] === 'result'; i++) for (const t of x[i].slice(1)) results.push(valueType(t));
    return { params, results, next: i };
  };
  const compositeType = (x, at) => {
    if (x[0] === 'func') { const { params, results } = signature(x, 1); types[at] = { params, results }; return [0x60, ...vector(params), ...vector(results)]; }
    if (x[0] === 'array') return [0x5e, ...fieldType(x[1])];
    const out = [], own = fieldNames[at] = new Map();
    for (const f of x.slice(1)) if (isId(f[1])) { own.set(f[1], out.length); out.push(fieldType(f[2])); } else for (const t of f.slice(1)) out.push(fieldType(t));
    return [0x5f, ...vector(out)];
  };
  const typeFields = fields.filter((f) => f[0] === 'type' || f[0] === 'rec');
  for (const f of typeFields) for (const t of f[0] === 'rec' ? f.slice(1) : [f]) { if (isId(t[1])) names.type.set(t[1], sizes.type); sizes.type++; }
  let at = 0;
  for (const f of typeFields) {
    const group = f[0] === 'rec' ? f.slice(1) : [f], subs = [];
    for (const t of group) {
      const body = t[isId(t[1]) ? 2 : 1], here = at++;
      if (body[0] === 'sub') {
        const final = body[1] === 'final', supers = body.slice(final ? 2 : 1, -1);
        subs.push([final ? 0x4f : 0x50, ...vector(supers.map((s) => ref('type', s))), ...compositeType(body.at(-1), here)]);
      } else {
        const bytes = compositeType(body, here);
        subs.push(bytes);
        if (group.length === 1 && body[0] === 'func' && !plain.has(`${bytes}`)) plain.set(`${bytes}`, here);
      }
    }
    recs.push(f[0] === 'rec' ? [0x4e, ...vector(subs)] : subs[0]);
  }
  const typeFor = (params, results) => {
    const bytes = [0x60, ...vector(params), ...vector(results)];
    if (!plain.has(`${bytes}`)) { plain.set(`${bytes}`, types.length < sizes.type ? sizes.type : (types.length = sizes.type)); types[sizes.type++] = { params, results }; recs.push(bytes); }
    return plain.get(`${bytes}`);
  };
  /** Reads (type x)? (param ...)* (result ...)*: its type index, and where it ends. */
  const typeUse = (x, i, locals) => {
    let given;
    if (Array.isArray(x[i]) && x[i][0] === 'type') given = index('type', x[i++][1]);
    const s = signature(x, i, locals);
    return { type: given ?? typeFor(s.params, s.results), next: s.next, params: s.params, results: s.results, given };
  };

  // names of everything, in the order of imports before definitions
  const importFields = [];
  const defined = { func: [], table: [], memory: [], global: [], tag: [], elem: [], data: [] };
  const exports = [];
  let start;
  const inline = (space, f) => {
    // (func $id? (export "x")* (import "m" "n")? rest)
    let i = 1, id;
    if (isId(f[i])) id = f[i++];
    const own = [];
    while (Array.isArray(f[i]) && f[i][0] === 'export') own.push(f[i++][1].s);
    let from;
    if (Array.isArray(f[i]) && f[i][0] === 'import') from = f[i++];
    return { id, own, from, rest: f.slice(i) };
  };
  for (const f of fields) {
    if (f[0] === 'import') {
      const d = f[3], id = isId(d[1]) ? d[1] : undefined, space = d[0];
      if (id) names[space].set(id, sizes[space]);
      sizes[space]++;
      importFields.push({ from: f, space, rest: d.slice(id ? 2 : 1) });
    } else if (f[0] in defined) {
      const space = f[0], d = space === 'elem' || space === 'data' ? { id: isId(f[1]) ? f[1] : undefined, own: [], rest: f.slice(isId(f[1]) ? 2 : 1) } : inline(space, f);
      const here = sizes[space]++;
      if (d.id) names[space].set(d.id, here);
      for (const name of d.own) exports.push([name, space, here]);
      if (d.from) importFields.push({ from: d.from, space, rest: d.rest });
      else defined[space].push({ ...d, index: here });
    }
  }

  // code
  const declared = new Set();
  const sizeOf = (type) => ({ i32: 32, i64: 64 }[type]);
  function code(list, locals, from = 0, out = []) {
    const labels = [];
    const label = (x) => {
      if (isId(x)) { for (let i = labels.length - 1; i >= 0; i--) if (labels[i] === x) return unsigned(labels.length - 1 - i); fail(`unknown label ${x}`); }
      return ref('label', x);
    };
    const blockType = (x, i) => {
      const u = typeUse(x, i, undefined);
      if (u.given === undefined && u.params.length === 0 && u.results.length <= 1) return [u.results[0] ?? [0x40], u.next, true];
      return [signed(u.type), u.next];
    };
    const blockTypeAt = (x, i) => {
      // without a (type), a short form does not add a type to the module
      if (!(Array.isArray(x[i]) && x[i][0] === 'type')) { const s = signature(x, i); if (s.params.length === 0 && s.results.length <= 1) return [s.results[0] ?? [0x40], s.next]; }
      return blockType(x, i);
    };
    const catches = (x, i) => {
      const out = [];
      for (; Array.isArray(x[i]) && /^catch(_all)?(_ref)?$/.test(x[i][0]); i++) {
        const c = x[i], kind = ['catch', 'catch_ref', 'catch_all', 'catch_all_ref'].indexOf(c[0]);
        out.push(kind < 2 ? [kind, ...ref('tag', c[1]), ...label(c[2])] : [kind, ...label(c[1])]);
      }
      return [vector(out), i];
    };
    const starters = { block: 0x02, loop: 0x03, if: 0x04, try: 0x06, try_table: 0x1f };
    /** Encodes the plain instruction at x[i]; returns where it ends. */
    function instruction(x, i) {
      const name = x[i++];
      if (typeof name !== 'string') fail('instruction expected');
      if (name in starters) {
        const id = isId(x[i]) ? x[i++] : '';
        const [type, next] = blockTypeAt(x, i);
        out.push(starters[name], ...type);
        i = next;
        if (name === 'try_table') { const [c, end] = catches(x, i); out.push(...c); i = end; }
        labels.push(id);
        return i;
      }
      switch (name) {
        case 'else': case 'catch_all': out.push(name === 'else' ? 0x05 : 0x19); return isId(x[i]) ? i + 1 : i;
        case 'catch': out.push(0x07, ...ref('tag', x[i])); return i + 1;
        case 'delegate': labels.pop(); out.push(0x18, ...label(x[i])); return i + 1;
        case 'end': { const l = labels.pop(); if (isId(x[i]) && x[i] !== l) fail(`mismatching label ${x[i]}`); out.push(0x0b); return isId(x[i]) ? i + 1 : i; }
      }
      const [bytes, immediates] = opcodes.get(name) ?? fail(`unknown instruction ${name}`);
      const memarg = () => {
        let memory = 0, offset = 0n, align = naturalAlign(name);
        const more = (y) => typeof y === 'string' && (/^(offset|align)=/.test(y) || isIndex(y));
        if (isIndex(x[i]) && (isId(x[i]) || !/lane/.test(name) || more(x[i + 1]))) memory = index('memory', x[i++]);
        if (typeof x[i] === 'string' && x[i].startsWith('offset=')) offset = integer(x[i++].slice(7));
        if (typeof x[i] === 'string' && x[i].startsWith('align=')) { align = Math.log2(Number(integer(x[i++].slice(6)))); if (!Number.isInteger(align)) fail('alignment must be a power of 2'); }
        out.push(...(memory ? [...unsigned(align | 64), ...unsigned(memory)] : unsigned(align)), ...unsigned(offset));
      };
      const optional = (space) => out.push(...(isIndex(x[i]) ? ref(space, x[i++]) : [0]));
      if (name === 'select') {
        const s = [];
        let typed = false;
        for (; Array.isArray(x[i]) && x[i][0] === 'result'; i++) { typed = true; for (const t of x[i].slice(1)) s.push(valueType(t)); }
        out.push(...(typed ? [0x1c, ...vector(s)] : [0x1b]));
        return i;
      }
      if (immediates === 'reftype') { const t = valueType(x[i++]), long = t[0] === 0x63 || t[0] === 0x64; out.push(bytes[0], bytes[1] + (t[0] === 0x64 ? 0 : 1), ...(long ? t.slice(1) : t)); return i; }
      out.push(...bytes);
      const kinds = immediates.split(' ');
      switch (kinds[0]) {
        case '': break;
        case 'zero': out.push(0); break;
        case 'label': out.push(...label(x[i++])); break;
        case 'labels': { const l = []; while (isIndex(x[i])) l.push(label(x[i++])); out.push(...vector(l.slice(0, -1)), ...(l.at(-1) ?? fail('label expected'))); break; }
        case 'indirect': { const table = isIndex(x[i]) ? ref('table', x[i++]) : [0], u = typeUse(x, i); out.push(...unsigned(u.type), ...table); i = u.next; break; }
        case 'local': out.push(...unsigned(index('local', x[i++], locals))); break;
        case 'table': case 'memory': optional(kinds[0]); break;
        case 'memarg': memarg(); if (kinds[1]) out.push(Number(integer(x[i++]))); break;
        case 'lane': out.push(Number(integer(x[i++])) & 255); break;
        case 'shuffle': for (let k = 0; k < 16; k++) out.push(Number(integer(x[i++])) & 255); break;
        case 'const': {
          if (name === 'v128.const') { const n = lanes[x[i]][0]; out.push(...littleEndian(constant([name, ...x.slice(i, i + 1 + n)]).bits, 16)); i += n + 1; } else { out.pop(); out.push(...constBytes(constant([name, x[i++]]))); }
          break;
        }
        case 'heap': out.push(...heap(x[i++])); break;
        case 'field': { const type = index('type', x[i++]); out.push(...unsigned(type), ...unsigned(index('field', x[i++], fieldNames[type] ?? new Map()))); break; }
        case 'fixed': out.push(...ref('type', x[i]), ...unsigned(integer(x[i + 1]))); i += 2; break;
        case 'cast': { const l = label(x[i]), a = valueType(x[i + 1]), b = valueType(x[i + 2]), nullable = (t) => t[0] !== 0x64, h = (t) => (t[0] === 0x63 || t[0] === 0x64 ? t.slice(1) : t); out.push((nullable(a) ? 1 : 0) | (nullable(b) ? 2 : 0), ...l, ...h(a), ...h(b)); i += 3; break; }
        case 'init': { let where = [0]; if (isIndex(x[i + 1])) where = ref(kinds[1], x[i++]); out.push(...ref(kinds[2], x[i++]), ...where); break; }
        case 'pair': { if (isIndex(x[i])) { out.push(...ref(kinds[1], x[i]), ...ref(kinds[1], x[i + 1])); i += 2; } else out.push(0, 0); break; }
        default: for (const space of kinds) out.push(...ref(space, x[i++]));
      }
      if (name === 'ref.func') declared.add(index('func', x[i - 1]));
      return i;
    }
    function folded(x) {
      const name = x[0];
      if (name === 'if') {
        let i = 1;
        const id = isId(x[i]) ? x[i++] : '';
        const [type, next] = blockTypeAt(x, i);
        i = next;
        while (Array.isArray(x[i]) && x[i][0] !== 'then') folded(x[i++]);
        out.push(0x04, ...type);
        labels.push(id);
        run(x[i] ?? fail('then expected'), 1);
        if (x[i + 1]) { out.push(0x05); run(x[i + 1], 1); }
        labels.pop();
        out.push(0x0b);
      } else if (name === 'try') {
        let i = instruction(x, 0), open = true;
        for (; i < x.length; i++) {
          const part = x[i];
          if (part[0] === 'do') run(part, 1);
          else if (part[0] === 'catch') { out.push(0x07, ...ref('tag', part[1])); run(part, 2); } else if (part[0] === 'catch_all') { out.push(0x19); run(part, 1); } else { labels.pop(); out.push(0x18, ...label(part[1])); open = false; }
        }
        if (open) { labels.pop(); out.push(0x0b); }
      } else if (name in starters) { run(x, instruction(x, 0)); labels.pop(); out.push(0x0b); } else {
        // operands come first, but immediates are read first to find them
        const mark = out.length;
        const end = instruction(x, 0), own = out.splice(mark);
        for (let i = end; i < x.length; i++) folded(Array.isArray(x[i]) ? x[i] : fail(`unexpected ${JSON.stringify(x[i])}`));
        out.push(...own);
      }
    }
    function run(x, i) { while (i < x.length) if (Array.isArray(x[i])) folded(x[i++]); else i = instruction(x, i); }
    run(list, from);
    return out;
  }
  const expression = (list, from = 0) => [...code(list, new Map(), from), 0x0b];

  const limits = (x, i) => {
    let wide = 0;
    if (x[i] === 'i32' || x[i] === 'i64') wide = x[i++] === 'i64' ? 4 : 0;
    const min = integer(x[i++]);
    const max = typeof x[i] === 'string' && /^[0-9]/.test(x[i]) ? integer(x[i++]) : undefined;
    const shared = x[i] === 'shared' ? (i++, 2) : 0;
    return [[wide | shared | (max === undefined ? 0 : 1), ...unsigned(min), ...(max === undefined ? [] : unsigned(max))], i];
  };
  const functions = []; // type index by function, imports included
  const describe = (space, rest) => {
    switch (space) {
      case 'func': { const { type } = typeUse(rest, 0); functions.push(type); return [0, ...unsigned(type)]; }
      case 'table': { const [l, i] = limits(rest, 0); return [1, ...valueType(rest[i]), ...l]; }
      case 'memory': return [2, ...limits(rest, 0)[0]];
      case 'global': return [3, ...fieldType(rest[0])];
      default: return [4, 0, ...unsigned(typeUse(rest, 0).type)];
    }
  };
  // Types that are only implied are numbered in the order of the text, so walk the fields once in that order.
  const importEntries = importFields.map(({ from, space, rest }) => [...nameBytes(from[1].s), ...nameBytes(from[2].s), ...describe(space, rest)]);
  const funcs = defined.func.map(({ rest }) => { const locals = new Map(), u = typeUse(rest, 0, locals); functions.push(u.type); return { rest, locals, u }; });
  const tags = defined.tag.map(({ rest }) => [0, ...unsigned(typeUse(rest, 0).type)]);
  const elems = [], datas = [], tables = [], memories = [];
  const elemList = (x, i) => {
    // after the offset: `func x*`, `reftype item*` or `x*`
    if (x[i] === 'func') return { funcs: x.slice(i + 1).map((f) => ref('func', f)) };
    if (x[i] === undefined || isIndex(x[i])) return { funcs: x.slice(i).map((f) => ref('func', f)) };
    const type = valueType(x[i]);
    return { type, items: x.slice(i + 1).map((e) => (e[0] === 'item' ? expression(e, 1) : expression([e]))) };
  };
  const offsetOf = (x) => (x[0] === 'offset' ? expression(x, 1) : expression([x]));
  const elemEntry = (mode, table, offset, list) => {
    if (list.funcs) {
      if (mode === 'active') return table === 0 ? [0, ...offset, ...vector(list.funcs)] : [2, ...unsigned(table), ...offset, 0, ...vector(list.funcs)];
      return [mode === 'passive' ? 1 : 3, 0, ...vector(list.funcs)];
    }
    if (mode === 'active') return table === 0 && list.type.length === 1 && list.type[0] === 0x70 ? [4, ...offset, ...vector(list.items)] : [6, ...unsigned(table), ...offset, ...list.type, ...vector(list.items)];
    return [mode === 'passive' ? 5 : 7, ...list.type, ...vector(list.items)];
  };
  const extraElems = [], extraDatas = [];
  for (const { rest, index: here } of defined.table) {
    let i = rest[0] === 'i32' || rest[0] === 'i64' ? 1 : 0;
    const wide = rest[0] === 'i64';
    if (typeof rest[i] === 'string' && /^[0-9]/.test(rest[i])) {
      const [l, next] = limits(rest, 0), type = valueType(rest[next]);
      tables.push(rest.length > next + 1 ? [0x40, 0, ...type, ...l, ...expression(rest, next + 1)] : [...type, ...l]);
    } else {
      const type = valueType(rest[i++]), e = rest[i];
      const list = isIndex(e[1]) || e.length === 1 ? { funcs: e.slice(1).map((f) => ref('func', f)) } : { type, items: e.slice(1).map((x) => (x[0] === 'item' ? expression(x, 1) : expression([x]))) };
      const n = (list.funcs ?? list.items).length;
      if (list.funcs && !(type.length === 1 && type[0] === 0x70)) { list.type = type; list.items = list.funcs.map((f) => [0xd2, ...f, 0x0b]); delete list.funcs; }
      tables.push([...type, 1 | (wide ? 4 : 0), ...unsigned(n), ...unsigned(n)]);
      extraElems.push([here, elemEntry('active', here, [wide ? 0x42 : 0x41, 0, 0x0b], list)]);
    }
  }
  const text = (parts) => parts.map((p) => p.s).join('');
  for (const { rest, index: here } of defined.memory) {
    const wide = rest[0] === 'i64', i = wide || rest[0] === 'i32' ? 1 : 0;
    if (Array.isArray(rest[i])) {
      const bytes = text(rest[i].slice(1)), pages = Math.ceil(bytes.length / 65536);
      memories.push([1 | (wide ? 4 : 0), ...unsigned(pages), ...unsigned(pages)]);
      extraDatas.push([...(here ? [2, ...unsigned(here)] : [0]), wide ? 0x42 : 0x41, 0, 0x0b, ...nameBytes(bytes)]);
    } else memories.push(limits(rest, 0)[0]);
  }
  const globals = defined.global.map(({ rest }) => [...fieldType(rest[0]), ...expression(rest, 1)]);
  for (const { rest } of defined.elem) {
    let i = 0;
    if (rest[0] === 'declare') { elems.push(elemEntry('declare', 0, undefined, elemList(rest, 1))); continue; }
    let table = 0;
    if (Array.isArray(rest[i]) && rest[i][0] === 'table') table = index('table', rest[i++][1]);
    else if (isIndex(rest[i]) && Array.isArray(rest[i + 1])) table = index('table', rest[i++]);
    const active = i > 0 || (Array.isArray(rest[0]) && rest[0][0] !== 'ref');
    elems.push(active ? elemEntry('active', table, offsetOf(rest[i]), elemList(rest, i + 1)) : elemEntry('passive', 0, undefined, elemList(rest, 0)));
  }
  for (const { rest } of defined.data) {
    let i = 0, memory = 0;
    if (Array.isArray(rest[i]) && rest[i][0] === 'memory') memory = index('memory', rest[i++][1]);
    else if (isIndex(rest[i])) memory = index('memory', rest[i++]);
    if (Array.isArray(rest[i])) { const offset = offsetOf(rest[i++]); datas.push([...(memory ? [2, ...unsigned(memory)] : [0]), ...offset, ...nameBytes(text(rest.slice(i)))]); } else datas.push([1, ...nameBytes(text(rest.slice(i)))]);
  }
  declared.clear();
  const bodies = funcs.map(({ rest, locals, u }) => {
    let n = types[u.type]?.params.length ?? 0, i = u.next;
    const groups = [];
    const add = (t) => { const bytes = valueType(t), last = groups.at(-1); if (last && `${last[1]}` === `${bytes}`) last[0]++; else groups.push([1, bytes]); n++; };
    for (; Array.isArray(rest[i]) && rest[i][0] === 'local'; i++) if (isId(rest[i][1])) { locals.set(rest[i][1], n); add(rest[i][2]); } else for (const t of rest[i].slice(1)) add(t);
    const body = [...vector(groups.map(([count, t]) => [...unsigned(count), ...t])), ...code(rest, locals, i), 0x0b];
    return [...unsigned(body.length), ...body];
  });
  const kinds = ['func', 'table', 'memory', 'global', 'tag'];
  for (const f of fields) {
    if (f[0] === 'export') exports.push([f[1].s, f[2][0], index(f[2][0], f[2][1])]);
    else if (f[0] === 'start') start = ref('func', f[1]);
    else if (!(f[0] in defined) && !['type', 'rec', 'import'].includes(f[0])) fail(`unknown field ${f[0]}`);
  }
  // inline segments take their place by the order of the text; they have no names, so they may go last
  elems.push(...extraElems.map(([, e]) => e));
  datas.push(...extraDatas);

  const bytes = [...HEADER];
  const add = (id, content) => { for (const b of section(id, content)) bytes.push(b); };
  if (recs.length) add(1, vector(recs));
  if (importEntries.length) add(2, vector(importEntries));
  if (funcs.length) add(3, vector(funcs.map(({ u }) => unsigned(u.type))));
  if (tables.length) add(4, vector(tables));
  if (memories.length) add(5, vector(memories));
  if (tags.length) add(13, vector(tags));
  if (globals.length) add(6, vector(globals));
  if (exports.length) add(7, vector(exports.map(([name, space, i]) => [...nameBytes(name), kinds.indexOf(space), ...unsigned(i)])));
  if (start) add(8, start);
  if (elems.length) add(9, vector(elems));
  if (datas.length) add(12, unsigned(datas.length));
  if (bodies.length) add(10, vector(bodies));
  if (datas.length) add(11, vector(datas));
  const signatures = {};
  for (const [name, space, i] of exports) if (space === 'func' && types[functions[i]]) signatures[name] = [types[functions[i]].params, types[functions[i]].results];
  return { bytes: Uint8Array.from(bytes), exports: signatures };
}
export { unsigned };
