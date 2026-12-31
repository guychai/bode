'use strict';
// Gathers the options at start-up. From weakest to strongest: the config file, NODE_OPTIONS in a
// .env file, NODE_OPTIONS in the environment, and the command line.
const options = require('internal/options');
const { isElevated } = require('internal/safe_env');

/** JSON, with objects as lists of pairs so that repeated names can be seen. Throws for anything else. */
function parsePairs(text) {
  JSON.parse(text);
  let i = 0;
  const space = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const string = () => { const from = i++; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; return JSON.parse(text.slice(from, ++i)); };
  const value = () => {
    space();
    const c = text[i];
    if (c === '"') return string();
    if (c !== '{' && c !== '[') { const m = /^[^\s,\]}]+/.exec(text.slice(i))[0]; i += m.length; return JSON.parse(m); }
    const end = c === '{' ? '}' : ']', out = [], pairs = [];
    for (i++, space(); text[i] !== end; space()) {
      if (text[i] === ',') { i++; space(); }
      if (c === '[') { out.push(value()); continue; }
      const name = string();
      space(); i++; // the colon
      pairs.push([name, value()]);
    }
    i++;
    return c === '[' ? out : { pairs };
  };
  return value();
}

const nodeMajor = 26;
const permissionNames = /^(?:permission(?:-audit)?|allow-.*)$/;
/** Sections of a config file besides nodeOptions: which options they take. */
const sections = {
  __proto__: null,
  test: (n) => /^(?:experimental-)?test(?:-|$)/.test(n),
  permission: (n) => permissionNames.test(n),
  watch: (n) => /^watch(?:-|$)/.test(n),
  bench: (n) => /^bench(?:-|$)/.test(n),
};
const noOps = new Set(['http-parser', 'experimental-abortcontroller', 'experimental-fetch', 'experimental-json-modules', 'experimental-modules', 'experimental-report', 'experimental-top-level-await',
  'experimental-worker', 'experimental-global-customevent', 'experimental-global-webcrypto', 'experimental-wasi-unstable-preview1', 'experimental-test-isolation', 'napi-modules', 'verify-base-objects', 'trace-events-enabled']);

class ConfigError extends Error {}
const fail = (text) => { throw new ConfigError(text); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const lookup = (object, name) => object.pairs.find(([k]) => k === name)?.[1];

function checkVersion(object, file) {
  const v = lookup(object, 'nodeVersion');
  if (v === undefined) return;
  if (!Number.isInteger(v)) fail(`"nodeVersion" value unexpected for ${file} (should be an integer)`);
  if (v !== nodeMajor) fail(`"nodeVersion" ${v} does not match current Node.js version ${nodeMajor}`);
}
/** The configuration meant for this version. */
function select(root, file) {
  const configs = lookup(root, 'configs');
  if (configs === undefined) { checkVersion(root, file); return root; }
  if (root.pairs.some(([k]) => k !== 'configs' && k !== '$schema')) fail('"configs" cannot be mixed with other configuration fields');
  if (!Array.isArray(configs)) fail(`"configs" value unexpected for ${file} (should be an array)`);
  for (let i = 0; i < configs.length; i++) {
    const at = `configs[${i}]`, entry = configs[i];
    if (!isObject(entry)) fail(`"${at}" value unexpected for ${file} (should be an object)`);
    const v = lookup(entry, 'nodeVersion');
    if (v === undefined) fail(`"${at}.nodeVersion" is required`);
    if (!Number.isInteger(v)) fail(`"${at}.nodeVersion" value unexpected for ${file} (should be an integer)`);
    if (v !== nodeMajor) continue;
    const config = lookup(entry, 'config');
    if (config === undefined) fail(`"${at}.config" is required`);
    if (!isObject(config)) fail(`"${at}.config" value unexpected for ${file} (should be an object)`);
    if (lookup(config, 'configs') !== undefined) fail('"configs" is not allowed inside a versioned config');
    checkVersion(config, file);
    return config;
  }
  return fail(`No config found for current Node.js version ${nodeMajor} in "configs"`);
}

/** One option as the config file gives it, as [name, value] pairs. */
function convert(section, key, value) {
  const name = options.canonical(`--${key}`);
  const allowed = section === 'nodeOptions' ? options.allowedInEnvironment.has(name) || options.allowedInEnvironment.has(`--${key}`) : sections[section](key) && options.isKnown(name);
  if (key.startsWith('no-') || !allowed) {
    if (options.isV8(name) && section === 'nodeOptions') fail(`V8 flag ${name} is currently not supported`);
    fail(`Unknown or not allowed option ${key} for namespace ${section}`);
  }
  if (options.isV8(name) && !options.takesValue(name) && key !== 'title') fail(`V8 flag ${name} is currently not supported`);
  if (noOps.has(key)) fail(`No-op flag ${name} is currently not supported`);
  const text = (v) => {
    if (typeof v !== 'string') fail(`Invalid value for ${name}`);
    if (section === 'nodeOptions' && / -/.test(v)) fail("The number of NODE_OPTIONS doesn't match the number of flags in the config file");
    return v;
  };
  if (options.isListed(name)) return Array.isArray(value) ? value.map((v) => [name, text(v)]) : [[name, text(value)]];
  if (options.isNumeric(name)) { if (typeof value !== 'number' || value < 0) fail(`Invalid value for ${name}`); return [[name, value]]; }
  if (options.takesValue(name)) return [[name, typeof value === 'number' ? String(value) : text(value)]];
  if (typeof value !== 'boolean') fail(`Invalid value for ${name}`);
  return [[name, value]];
}

/** The options in a config file: {set}, or {plain, error}, two lines to print. */
function readConfig(path) {
  const { readFileText } = sys;
  const text = readFileText(path);
  if (typeof text !== 'string') {
    const why = text === -13 ? 'permission denied' : text === -21 ? 'illegal operation on a directory' : 'no such file or directory';
    return { plain: `Cannot read configuration from ${path}: ${why}`, error: `${path}: not found` };
  }
  const set = [];
  try {
    let root;
    try { root = parsePairs(text); } catch { fail(`Can't parse ${path}`); }
    if (!isObject(root)) fail(`Root value unexpected not an object for ${path}`);
    const seen = new Set();
    for (const [section, body] of select(root, path).pairs) {
      if (section === '$schema' || section === 'nodeVersion') continue;
      if (section === 'testRunner') fail('the "testRunner" namespace has been removed. Use "test" instead.');
      if (section !== 'nodeOptions' && !(section in sections)) fail(`Unknown namespace ${section} for ${path}`);
      if (!isObject(body)) fail(`"${section}" value unexpected for ${path} (should be an object)`);
      let named = false;
      for (const [key, value] of body.pairs) {
        for (const one of convert(section, key, value)) set.push(one);
        const name = options.canonical(`--${key}`);
        if (seen.has(name)) fail(`Option ${name} is already defined`);
        seen.add(name);
        if (key === section) named = true;
      }
      // Having the section turns the feature on, unless it says otherwise.
      if (!named && section !== 'nodeOptions') set.push([`--${section}`, true]);
    }
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    return { plain: err.message, error: `${path}: invalid content` };
  }
  return { set };
}

/** What is wrong with the options taken together, if anything. */
function checkValues(rest) {
  const { getOption } = options;
  const mode = getOption('--unhandled-rejections');
  if (mode && !['warn-with-error-code', 'throw', 'strict', 'warn', 'none'].includes(mode)) return 'invalid value for --unhandled-rejections';
  const timeout = getOption('--process-timeout');
  if (timeout === undefined || timeout === '') return getOption('--report-on-process-timeout') ? '--report-on-process-timeout must be used with --process-timeout' : undefined;
  if (parseTimeout(timeout) === undefined) return `invalid value for --process-timeout: '${timeout}'. Expected a positive integer followed by a unit (ms, s, m or h), e.g. 30s`;
  const conflict = ['--run', '--build-snapshot', '--inspect-brk-node', '--inspect-brk', '--inspect-wait', '--inspect', '--inspect-port', '--inspect-publish-uid'].find((n) => options.wasGiven(n));
  if (conflict !== undefined) return `either --process-timeout or ${conflict} can be used, not both`;
  if (rest[0] === 'inspect') return '--process-timeout cannot be used with `node inspect`';
  return undefined;
}
/** Milliseconds of a duration such as 30s, or undefined. */
function parseTimeout(text) {
  const m = /^(\d+)(ms|s|m|h)$/.exec(text);
  const ms = m && Number(m[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[m[2]];
  return ms > 0 && ms <= Number.MAX_SAFE_INTEGER ? ms : undefined;
}

/** Reads everything; {execArgv, rest, errors, fromFiles: variables of .env files}. */
module.exports = function readOptions(args, ignoreEnvironment = false) {
  const { execArgv, rest, error, before, set } = options.parseOptions(args);
  const fromFiles = { __proto__: null };
  const result = { execArgv, rest, errors: error === undefined ? [] : [error], fromFiles };
  if (before) sys.rawDebug(`${before}\n`);
  const last = (name) => set.findLast(([n]) => n === name)?.[1];
  if (error === undefined) {
    const has = (name) => set.some(([n, v]) => n === name && v !== false && v !== undefined);
    if (has('--check') && has('--eval')) result.errors.push('either --check or --eval can be used, not both');
    else if (has('--check') && has('--test')) result.errors.push('either --test or --check can be used, not both');
    else if (has('--test') && has('--interactive')) result.errors.push('either --test or --interactive can be used, not both');
    if (result.errors.length > 0) return result;
  }
  const layers = [];
  if (error === undefined && last('--config-file') !== undefined) {
    // Asking for the default file as well does not matter once one is named.
    const named = set.findLast(([n, v]) => n === '--config-file' && v !== true)?.[1];
    const config = readConfig(named ?? 'node.config.json');
    if (config.error) { sys.rawDebug(`${config.plain}\n`); result.errors.push(config.error); return result; }
    layers.push(config.set);
  }
  const environment = ignoreEnvironment || isElevated() ? '' : sys.getenv('NODE_OPTIONS');
  let text = typeof environment === 'string' ? environment : '';
  if (error === undefined) {
    for (const [name, path] of set) {
      if (name !== '--env-file' && name !== '--env-file-if-exists') continue;
      const content = sys.readFileText(path);
      if (typeof content !== 'string') {
        if (name === '--env-file' || content === -21) { result.errors.push(`${path}: ${content === -21 ? 'invalid format' : 'not found'}`); return result; }
        sys.rawDebug(`${path} not found. Continuing without it.\n`);
        continue;
      }
      const parsed = require('internal/dotenv').parse(content);
      for (const k of Object.keys(parsed)) fromFiles[k] = parsed[k];
    }
    if (text === '' && fromFiles.NODE_OPTIONS && !ignoreEnvironment) text = fromFiles.NODE_OPTIONS;
  }
  if (text !== '') {
    const env = options.parseEnvironment(text);
    if (env.error) { result.errors.unshift(env.error); return result; }
    layers.push(env.set);
  }
  layers.push(set);
  for (const layer of layers) for (const [name, value] of layer) options.setOption(name, value);
  const wrong = checkValues(rest);
  if (wrong !== undefined) result.errors.push(wrong);
  return result;
};
module.exports.parseTimeout = parseTimeout;
