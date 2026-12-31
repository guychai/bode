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
    if (c !== '{' && c !== '[') { const m = /^[^\s,\]}]+/.exec(text.slice(i))[0]; i += m.length; return /^-?\d/.test(m) && !/^(?:0|-?[1-9]\d*)$/.test(m) ? NaN : JSON.parse(m); } // (1e3 is no integer here)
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
  'experimental-worker', 'experimental-global-customevent', 'experimental-global-webcrypto', 'experimental-wasi-unstable-preview1', 'napi-modules',
  'experimental-dtls', 'experimental-quic', 'experimental-specifier-resolution', 'experimental-wasm-modules', 'node-memory-debug']);

/** Names that only the command line takes. */
const otherNames = (key) => ['webstorage', 'prof-process', 'trace-events-enabled'].includes(key) || (!['experimental-webstorage', 'require-module'].includes(key) && options.isAlias(`--${key}`));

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
  if (key.startsWith('no-') || !allowed || otherNames(key)) fail(`Unknown or not allowed option ${key} for namespace ${section}`);
  if (name === '--max-old-space-size' || (options.isV8(name) && !options.takesValue(name) && key !== 'title')) fail(`V8 flag ${name} is currently not supported`);
  if (noOps.has(key)) fail(`No-op flag ${name} is currently not supported`);
  const text = (v) => {
    if (typeof v !== 'string') fail(`Invalid value for ${name}`);
    if (section === 'nodeOptions' && / -/.test(v)) fail("The number of NODE_OPTIONS doesn't match the number of flags in the config file");
    return v;
  };
  if (options.isListed(name)) return Array.isArray(value) ? value.map((v) => [name, text(v)]) : [[name, text(value)]];
  if (options.isNumeric(name)) { if (!Number.isInteger(value) || (value < 0 && name !== '--heapsnapshot-near-heap-limit') || value >= 2 ** 64) fail(`Invalid value for ${name}`); return [[name, value]]; }
  if (name === '--inspect-port') { if (!Number.isInteger(value) || value < 0) fail(`Invalid value for ${name}`); return [[name, String(value)]]; }
  if (options.takesValue(name)) return [[name, text(value)]];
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
    if (!isObject(root)) fail(`Root value unexpected not an object for ${path}\n`);
    const seen = new Set();
    for (const [section, body] of select(root, path).pairs) {
      if (section === '$schema' || section === 'nodeVersion') continue;
      if (section === 'testRunner') fail('the "testRunner" namespace has been removed. Use "test" instead.');
      if (section !== 'nodeOptions' && !(section in sections)) fail(`Unknown namespace ${section}`);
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
  const empty = set.find(([, value]) => value === '');
  if (empty !== undefined) return { error: `${empty[0]}= requires an argument` };
  return { set };
}

// The first argument of a thread that has the options of who starts it: what the configuration file and NODE_OPTIONS said there.
const kInherited = '--inherited-options=';
/**
 * Reads everything; {execArgv, rest, errors, fromFiles: variables of .env files, forThreads: arguments of threads that have the same options}. Those are put together before the program runs: nothing
 * that it can change, such as process.execArgv, NODE_OPTIONS or the file, may take restrictions from its threads.
 */
module.exports = function readOptions(args, isWorker = false, ignoreEnvironment = false) {
  const inherited = isWorker && args[0]?.startsWith(kInherited) ? args[0].slice(kInherited.length) : undefined;
  if (inherited !== undefined) args = args.slice(1);
  const unknown = [], { execArgv, rest, error, set } = options.parseOptions(args, unknown);
  const fromFiles = { __proto__: null };
  const result = { execArgv, rest, errors: error === undefined ? [] : [error], fromFiles, forThreads: [] };
  const last = (name) => set.findLast(([n]) => n === name)?.[1];
  const layers = inherited === undefined ? [] : JSON.parse(inherited);
  if (inherited !== undefined) ignoreEnvironment = true;
  else if (error === undefined && last('--config-file') !== undefined) {
    // Asking for the default file as well does not matter once one is named.
    const named = set.findLast(([n, v]) => n === '--config-file' && v !== true)?.[1];
    const config = readConfig(named ?? 'node.config.json');
    if (config.error) { if (config.plain !== undefined) sys.rawDebug(`${config.plain}\n`); result.errors.push(config.error); return result; }
    layers.push(config.set);
  }
  const environment = ignoreEnvironment || isElevated() ? '' : sys.getenv('NODE_OPTIONS');
  let text = typeof environment === 'string' ? environment : '';
  if (error === undefined && inherited === undefined) {
    for (const [name, path] of set) {
      if (name !== '--env-file' && name !== '--env-file-if-exists') continue;
      const content = sys.readFileText(path);
      if (typeof content !== 'string') {
        if (name === '--env-file' || content === -21) { result.errors.push(`${path}: ${content === -21 ? 'invalid format' : 'not found'}`); continue; }
        sys.rawDebug(`${path} not found. Continuing without it.\n`);
        continue;
      }
      const parsed = require('internal/dotenv').parse(content);
      for (const k of Object.keys(parsed)) fromFiles[k] = parsed[k];
    }
    if (result.errors.length > 0) return result;
    if (text === '' && fromFiles.NODE_OPTIONS && !ignoreEnvironment) text = fromFiles.NODE_OPTIONS;
  }
  if (text !== '') {
    const env = options.parseEnvironment(text);
    if (env.error) { result.errors.unshift(env.error); return result; }
    layers.push(env.set);
  }
  result.forThreads = [kInherited + JSON.stringify(layers), ...execArgv];
  layers.push(set);
  for (const layer of layers) for (const [name, value] of layer) options.setOption(name, value);
  if (isWorker) return result;
  const { errors } = result, before = unknown.find((one) => one.before !== undefined)?.before; // V8 stops at the first
  errors.push(...options.checkTogether());
  if (errors.length === 0) errors.push(...options.checkProto());
  if (errors.length === 0 && before !== undefined) sys.rawDebug(`${before}\n`);
  if (errors.length === 0) for (const { error: bad } of unknown) errors.push(bad);
  if (errors.length === 0) errors.push(...options.checkLast(rest));
  return result;
};
