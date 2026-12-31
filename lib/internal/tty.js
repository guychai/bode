'use strict';
// How many colours the terminal supports, from the environment.
const { validateInteger } = require('internal/validators');
const COLORS_2 = 1, COLORS_16 = 4, COLORS_256 = 8, COLORS_16m = 24;
const terms = {
  'eterm': COLORS_16, 'cons25': COLORS_16, 'console': COLORS_16, 'cygwin': COLORS_16, 'dtterm': COLORS_16, 'gnome': COLORS_16, 'hurd': COLORS_16, 'jfbterm': COLORS_16, 'konsole': COLORS_16, 'kterm': COLORS_16, 'mlterm': COLORS_16, 'mosh': COLORS_16m, 'putty': COLORS_16, 'st': COLORS_16,
  'rxvt-unicode-24bit': COLORS_16m, 'terminator': COLORS_16m, 'xterm-kitty': COLORS_16m,
};
const patterns = [/ansi/, /color/, /linux/, /direct/, /^con[0-9]*x[0-9]/, /^rxvt/, /^screen/, /^xterm/, /^vt100/, /^vt220/];
let warned = false;
function warnOnDeactivatedColors(env) {
  if (warned) return;
  let name = '';
  if (env.NODE_DISABLE_COLORS !== undefined && env.NODE_DISABLE_COLORS !== '') name = 'NODE_DISABLE_COLORS';
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') name += `${name && "' and '"}NO_COLOR`;
  if (name !== '') { process.emitWarning(`The '${name}' env is ignored due to the 'FORCE_COLOR' env being set.`, 'Warning'); warned = true; }
}
function getColorDepth(env = process.env) {
  if (env.FORCE_COLOR !== undefined) {
    switch (env.FORCE_COLOR) {
      case '': case '1': case 'true': warnOnDeactivatedColors(env); return COLORS_16;
      case '2': warnOnDeactivatedColors(env); return COLORS_256;
      case '3': warnOnDeactivatedColors(env); return COLORS_16m;
      default: return COLORS_2;
    }
  }
  if ((env.NODE_DISABLE_COLORS !== undefined && env.NODE_DISABLE_COLORS !== '') || (env.NO_COLOR !== undefined && env.NO_COLOR !== '') || env.TERM === 'dumb') return COLORS_2;
  if (process.platform === 'win32') {
    const [major, , build] = require('os').release().split('.', 3); // consoles learnt colors with builds of Windows 10
    return +major < 10 || !(+build >= 10586) ? COLORS_16 : +build >= 14931 ? COLORS_16m : COLORS_256;
  }
  if (env.TMUX) return COLORS_16m;
  if (Object.hasOwn(env, 'TF_BUILD') && Object.hasOwn(env, 'AGENT_NAME')) return COLORS_16;
  if (Object.hasOwn(env, 'CI')) {
    for (const [name, depth] of [['APPVEYOR', COLORS_256], ['BUILDKITE', COLORS_256], ['CIRCLECI', COLORS_16m], ['DRONE', COLORS_256], ['GITEA_ACTIONS', COLORS_16m], ['GITHUB_ACTIONS', COLORS_16m], ['GITLAB_CI', COLORS_256], ['TRAVIS', COLORS_256]]) if (Object.hasOwn(env, name)) return depth;
    return env.CI_NAME === 'codeship' ? COLORS_256 : COLORS_2;
  }
  if ('TEAMCITY_VERSION' in env) return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? COLORS_16 : COLORS_2;
  switch (env.TERM_PROGRAM) {
    case 'iTerm.app': return !env.TERM_PROGRAM_VERSION || /^[0-2]\./.test(env.TERM_PROGRAM_VERSION) ? COLORS_256 : COLORS_16m;
    case 'HyperTerm': case 'MacTerm': return COLORS_16m;
    case 'Apple_Terminal': return COLORS_256;
    default:
  }
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit') return COLORS_16m;
  if (env.TERM) {
    if (/truecolor/.test(env.TERM)) return COLORS_16m;
    if (/^xterm-256/.test(env.TERM)) return COLORS_256;
    const term = env.TERM.toLowerCase();
    if (terms[term]) return terms[term];
    if (patterns.some((p) => p.test(term))) return COLORS_16;
  }
  return env.COLORTERM ? COLORS_16 : COLORS_2;
}
function hasColors(count, env) {
  if (env === undefined && (count === undefined || (typeof count === 'object' && count !== null))) { env = count; count = 16; } else validateInteger(count, 'count', 2);
  return count <= 2 ** getColorDepth(env);
}
function shouldColorize(stream) {
  if (process.env.FORCE_COLOR !== undefined) return getColorDepth() > 2;
  return !!stream?.isTTY && (typeof stream.getColorDepth === 'function' ? stream.getColorDepth() > 2 : true);
}
/** [columns, rows] of the terminal behind `fd`, both 0 where it does not know; or an error number. */
const windowSize = (fd) => sys.ttySize(fd);
function refreshSize(stream, fd) {
  const size = windowSize(fd);
  if (typeof size === 'number') { stream.emit('error', new (require('internal/errors').ErrnoException)(size, 'getWindowSize')); return; }
  const [columns, rows] = size;
  if (columns === stream.columns && rows === stream.rows) return;
  stream.columns = columns;
  stream.rows = rows;
  stream.emit('resize');
}
module.exports = { windowSize, refreshSize, shouldColorize, getColorDepth, hasColors };
