'use strict';
// The commands of the REPL that begin with a dot.
const fs = require('fs');
const { codes: { ERR_MISSING_ARGS } } = require('internal/errors');
const { kSetEditorMode } = require('internal/repl/shared');

/** Runs `action` with a file name; without one, or when it fails, says so. */
function withFile(repl, file, failure, action) {
  try {
    if (file === '') throw new ERR_MISSING_ARGS('file');
    action();
  } catch (err) {
    repl.output.write(err.code === 'ERR_MISSING_ARGS' ? `${err.message}\n` : `${failure}: ${file}\n`);
  }
  repl.displayPrompt();
}

function defineCommands(repl) {
  repl.defineCommand('break', {
    help: 'Sometimes you get stuck, this gets you out',
    action() { this.clearBufferedCommand(); this.displayPrompt(); },
  });
  repl.defineCommand('clear', {
    help: repl.useGlobal ? 'Alias for .break' : 'Break, and also clear the local context',
    action() {
      this.clearBufferedCommand();
      if (!this.useGlobal) {
        this.output.write('Clearing context...\n');
        this.resetContext();
      }
      this.displayPrompt();
    },
  });
  repl.defineCommand('exit', { help: 'Exit the REPL', action() { this.close(); } });
  repl.defineCommand('help', {
    help: 'Print this help message',
    action() {
      const names = Object.keys(this.commands).sort(), width = Math.max(...names.map((name) => name.length)) + 3;
      for (const name of names) {
        const { help } = this.commands[name];
        this.output.write(`.${help ? name.padEnd(width) + help : name}\n`);
      }
      this.output.write('\nPress Ctrl+C to abort current expression, Ctrl+D to exit the REPL\n');
      this.displayPrompt();
    },
  });
  repl.defineCommand('save', {
    help: 'Save all evaluated commands in this REPL session to a file',
    action(file) {
      withFile(this, file, 'Failed to save', () => {
        fs.writeFileSync(file, this.lines.join('\n'));
        this.output.write(`Session saved to: ${file}\n`);
      });
    },
  });
  repl.defineCommand('load', {
    help: 'Load JS from a file into the REPL session',
    action(file) {
      withFile(this, file, 'Failed to load', () => {
        if (!fs.statSync(file).isFile()) { this.output.write(`Failed to load: ${file} is not a valid file\n`); return; }
        this[kSetEditorMode](true);
        this._loading = true;
        const text = fs.readFileSync(file, 'utf8');
        this.write(text);
        this._loading = false;
        this[kSetEditorMode](false);
        this.write('\n');
      });
    },
  });
  if (!repl.terminal) return;
  repl.defineCommand('editor', {
    help: 'Enter editor mode',
    action() {
      this[kSetEditorMode](true);
      this.output.write('// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)\n');
    },
  });
}

module.exports = { defineCommands };
