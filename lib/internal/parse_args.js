'use strict';
const { codes: { ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE, ERR_PARSE_ARGS_INVALID_OPTION_VALUE, ERR_PARSE_ARGS_UNKNOWN_OPTION, ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL } } = require('internal/errors');
const { validateArray, validateBoolean, validateBooleanArray, validateObject, validateString, validateStringArray, validateOneOf } = require('internal/validators');

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
function mainArgs() {
  const { execArgv } = process;
  return execArgv.some((a) => /^(-e|-p|-pe|--eval|--print)(=|$)/.test(a)) ? process.argv.slice(1) : process.argv.slice(2);
}
const looksLikeOption = (v) => v !== undefined && v !== null && v.length > 1 && v[0] === '-';

function tokenize(args, options) {
  const tokens = [];
  const find = (short) => { for (const k of Object.keys(options)) if (own(options[k], 'short') === short) return k; return short; };
  const takesValue = (name) => own(options, name)?.type === 'string';
  const queue = args.map((a, i) => ({ arg: a, index: i }));
  let index = -1, groups = 0;
  while (queue.length > 0) {
    const { arg } = queue.shift();
    const next = queue[0]?.arg;
    if (groups > 0) groups--; else index++;
    if (arg === '--') {
      tokens.push({ kind: 'option-terminator', index });
      for (const q of queue.splice(0)) tokens.push({ kind: 'positional', index: ++index, value: q.arg });
      break;
    }
    if (arg.length === 2 && arg[0] === '-' && arg[1] !== '-') {
      const name = find(arg[1]);
      let value, inlineValue;
      if (takesValue(name) && next !== undefined && next !== null) { value = queue.shift().arg; inlineValue = false; }
      tokens.push({ kind: 'option', name, rawName: arg, index, value, inlineValue });
      if (value !== undefined) index++;
      continue;
    }
    if (arg.length > 2 && arg[0] === '-' && arg[1] !== '-') {
      const name = find(arg[1]);
      if (!takesValue(name)) {
        const expanded = [];
        for (let i = 1; i < arg.length; i++) {
          const s = arg[i];
          if (!takesValue(find(s)) || i === arg.length - 1) expanded.push({ arg: `-${s}` });
          else { expanded.push({ arg: `-${arg.slice(i)}` }); break; }
        }
        queue.unshift(...expanded);
        groups = expanded.length;
        continue;
      }
      tokens.push({ kind: 'option', name, rawName: `-${arg[1]}`, index, value: arg.slice(2), inlineValue: true });
      continue;
    }
    if (arg.startsWith('--') && arg.length > 2) {
      const eq = arg.indexOf('=', 3);
      if (eq === -1) {
        const name = arg.slice(2);
        let value, inlineValue;
        if (takesValue(name) && next !== undefined && next !== null) { value = queue.shift().arg; inlineValue = false; }
        tokens.push({ kind: 'option', name, rawName: arg, index, value, inlineValue });
        if (value !== undefined) index++;
      } else tokens.push({ kind: 'option', name: arg.slice(2, eq), rawName: arg.slice(0, eq), index, value: arg.slice(eq + 1), inlineValue: true });
      continue;
    }
    tokens.push({ kind: 'positional', index, value: arg });
  }
  return tokens;
}

function parseArgs(config = {}) {
  validateObject(config, 'config');
  const args = own(config, 'args') ?? mainArgs();
  const strict = own(config, 'strict') ?? true;
  const allowPositionals = own(config, 'allowPositionals') ?? !strict;
  const returnTokens = own(config, 'tokens') ?? false;
  const allowNegative = own(config, 'allowNegative') ?? false;
  const options = own(config, 'options') ?? { __proto__: null };
  validateArray(args, 'args');
  validateBoolean(strict, 'strict');
  validateBoolean(allowPositionals, 'allowPositionals');
  validateBoolean(returnTokens, 'tokens');
  validateBoolean(allowNegative, 'allowNegative');
  validateObject(options, 'options');
  for (const long of Object.keys(options)) {
    const o = options[long];
    validateObject(o, `options.${long}`);
    const type = own(o, 'type');
    if (type !== 'string' && type !== 'boolean') throw new ERR_INVALID_ARG_TYPE(`options.${long}.type`, "('string'|'boolean')", type);
    if (Object.hasOwn(o, 'short')) {
      validateString(o.short, `options.${long}.short`);
      if (o.short.length !== 1) throw new ERR_INVALID_ARG_VALUE(`options.${long}.short`, o.short, 'must be a single character');
    }
    const multiple = own(o, 'multiple');
    if (Object.hasOwn(o, 'multiple')) validateBoolean(multiple, `options.${long}.multiple`);
    const def = own(o, 'default');
    if (def !== undefined) {
      const check = type === 'string' ? (multiple ? validateStringArray : validateString) : (multiple ? validateBooleanArray : validateBoolean);
      check(def, `options.${long}.default`);
    }
  }
  const tokens = tokenize(args, options);
  const result = { values: { __proto__: null }, positionals: [] };
  if (returnTokens) result.tokens = tokens;
  const store = (name, value) => {
    if (name === '__proto__') return;
    const v = value ?? true;
    if (own(own(options, name) ?? {}, 'multiple')) (result.values[name] ??= []).push(v); else result.values[name] = v;
  };
  for (const t of tokens) {
    if (t.kind === 'positional') {
      if (!allowPositionals) throw new ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL(t.value);
      result.positionals.push(t.value);
      continue;
    }
    if (t.kind !== 'option') continue;
    const negative = allowNegative && t.name.startsWith('no-');
    if (strict) {
      const name = negative && !Object.hasOwn(options, t.name) ? t.name.slice(3) : t.name;
      if (!Object.hasOwn(options, name) || (name !== t.name && own(options[name], 'type') !== 'boolean')) throw new ERR_PARSE_ARGS_UNKNOWN_OPTION(t.rawName, allowPositionals);
      const { short, type } = options[name];
      const shown = `${short && own(options[name], 'short') ? `-${short}, ` : ''}--${name}`;
      if (type === 'string' && typeof t.value !== 'string') throw new ERR_PARSE_ARGS_INVALID_OPTION_VALUE(`Option '${shown} <value>' argument missing`);
      if (type === 'boolean' && t.value != null) throw new ERR_PARSE_ARGS_INVALID_OPTION_VALUE(`Option '${shown}' does not take an argument`);
      if (!t.inlineValue && looksLikeOption(t.value)) {
        const example = t.rawName.startsWith('--') ? `'${t.rawName}=-XYZ'` : `'--${t.name}=-XYZ' or '${t.rawName}-XYZ'`;
        throw new ERR_PARSE_ARGS_INVALID_OPTION_VALUE(`Option '${t.rawName}' argument is ambiguous.\nDid you forget to specify the option argument for '${t.rawName}'?\nTo specify an option argument starting with a dash use ${example}.`);
      }
    }
    if (negative && t.value === undefined) store(t.name = t.name.slice(3), false); else store(t.name, t.value);
  }
  for (const long of Object.keys(options)) {
    const def = own(options[long], 'default');
    if (def !== undefined && result.values[long] === undefined && long !== '__proto__') result.values[long] = def;
  }
  return result;
}
module.exports = { parseArgs };
