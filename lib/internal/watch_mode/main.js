'use strict';
// `--watch`: runs the program in a child process, and again whenever a file it has loaded, or
// something at a --watch-path, changes.
const path = require('path');
const { getOption, canonical } = require('internal/options');
const { convertToValidSignal } = require('internal/util');
const { inspect } = require('internal/inspect');
const { triggerUncaughtException } = require('internal/process/task_queues');
const { FilesWatcher } = require('internal/watch_mode/files_watcher');
const { setTimeout, clearTimeout } = require('timers');

const isWatchOption = (name) => name === '--watch' || name === '--watch-path' || name === '--watch-preserve-output' || name === '--watch-kill-signal';
/** The options without those that ask for watching. */
function childOptions(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i], name = word.startsWith('--') ? canonical(word) : word, hasValue = word.includes('=');
    if (name === '--watch') { if (!hasValue && words[i + 1] && words[i + 1][0] !== '-') i++; continue; }
    if (name === '--watch-path') { if (!hasValue) i++; continue; }
    if (name === '--config-file' || name === '--experimental-config-file' || name === '--experimental-default-config-file') continue;
    out.push(word);
  }
  return out;
}
/** NODE_OPTIONS without them, or the child would watch as well. */
function childEnvironment(text) {
  if (text == null) return text;
  const words = require('internal/options').splitEnvironment(text).list, out = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i], name = word.startsWith('--') ? canonical(word) : word;
    if (isWatchOption(name)) { if ((name === '--watch-path' || name === '--watch-kill-signal') && !word.includes('=')) i++; continue; }
    out.push(/[ "]/.test(word) ? `"${word.replace(/[\\"]/g, '\\$&')}"` : word);
  }
  return out.join(' ');
}

module.exports = function watchMode() {
  const killSignal = convertToValidSignal(getOption('--watch-kill-signal') ?? 'SIGTERM');
  const paths = (getOption('--watch-path') ?? []).map((p) => path.resolve(p)), follows = paths.length === 0;
  const preserve = !!getOption('--watch-preserve-output');
  const { green, blue, red, white, clear } = require('internal/test_runner/reporters').colorsOf(process.stderr);
  const command = process.argv.slice(1), shown = inspect(command.join(' '));
  const args = [...childOptions(process.execArgv), ...command], NODE_OPTIONS = childEnvironment(process.env.NODE_OPTIONS);
  const say = (text) => process.stdout.write(text);

  const watcher = new FilesWatcher({ __proto__: null, debounce: 200, mode: follows ? 'filter' : 'all' });
  for (const p of paths) watcher.watchPath(p);
  let child, exit, exited, stopping, restarting = false;

  function start() {
    exited = stopping = false;
    child = require('child_process').spawn(process.execPath, args, { __proto__: null, stdio: follows ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit', env: { ...process.env, WATCH_REPORT_DEPENDENCIES: '1', NODE_OPTIONS } });
    watcher.watchChildProcessModules(child);
    for (const file of getOption('--env-file') ?? []) watcher.filterFile(path.resolve(file));
    for (const file of getOption('--env-file-if-exists') ?? []) watcher.filterFile(path.resolve(file), undefined, { allowMissing: true });
    exit = require('events').once(child, 'exit').then(([code]) => {
      exited = true;
      if (!stopping) say(`${code === 0 ? `${blue}Completed` : `${red}Failed`} running ${shown}. Waiting for file changes before restarting...${white}\n`);
      return code;
    });
  }
  async function stop(signal, force) {
    if ((child.killed || exited) && !force) return undefined;
    stopping = true;
    if (!exited && child.exitCode === null && child.signalCode === null) child.kill(signal);
    return exit;
  }
  async function restart(trigger) {
    if (restarting) return;
    restarting = true;
    try {
      if (!preserve) say(clear);
      if (trigger) say(`${blue}Change detected in ${inspect(trigger)}${white}\n`);
      say(`${green}Restarting ${shown}${white}\n`);
      watcher.destroyIPC(child); // what is under way still arrives, but the child gets nothing more
      watcher.clearFileFilters();
      let slow = false;
      const timer = setTimeout(() => { slow = true; say(`${blue}Waiting for graceful termination...${white}\n`); }, 500).unref();
      await stop(killSignal, false);
      clearTimeout(timer);
      if (slow) say(`${preserve ? '' : clear}${green}Gracefully restarted ${shown}${white}\n`);
      start();
    } finally { restarting = false; }
  }
  start();
  const onChanged = ({ trigger }) => restart(trigger);
  watcher.on('changed', onChanged);
  watcher.on('error', (error) => { watcher.off('changed', onChanged); triggerUncaughtException(error, true); });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => { watcher.clear(); process.exit((await stop(signal, true)) ?? 0); });
};
