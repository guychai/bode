'use strict';
const { codes: { ERR_ILLEGAL_CONSTRUCTOR } } = require('internal/errors');
const { kEnumerableProperty } = require('internal/util');

const kCreate = Symbol('kCreate');
const machines = { __proto__: null, 'linux ia32': 'i686', 'linux x64': 'x86_64', 'freebsd ia32': 'i386', 'freebsd x64': 'amd64', 'openbsd ia32': 'i386', 'openbsd x64': 'amd64', 'sunos ia32': 'i86pc' };
const systems = { __proto__: null, linux: 'Linux', freebsd: 'FreeBSD', openbsd: 'OpenBSD', sunos: 'SunOS' };
/** navigator.platform as browsers give it: always MacIntel and Win32 on those systems. */
function getNavigatorPlatform(cpu, system) {
  if (system === 'darwin') return 'MacIntel';
  if (system === 'win32') return 'Win32';
  if (system === 'aix') return 'AIX';
  return `${systems[system] ?? system[0].toUpperCase() + system.slice(1)} ${machines[`${system} ${cpu}`] ?? cpu}`;
}

class Navigator {
  #languages; #cores;
  constructor(key = undefined) { if (key !== kCreate) throw new ERR_ILLEGAL_CONSTRUCTOR(); }
  // reading a private field is what rejects a receiver that is not a Navigator
  get hardwareConcurrency() { return (this.#cores ??= require('os').availableParallelism()); }
  get locks() { void this.#languages; return require('internal/locks').locks; }
  get language() { void this.#languages; return require('internal/intl/locale').defaultLocale(); }
  get languages() { return (this.#languages ??= Object.freeze([this.language])); }
  get userAgent() { void this.#languages; return `Node.js/${process.versions.node.split('.')[0]}`; }
  get platform() { void this.#languages; return getNavigatorPlatform(process.config.variables.target_arch, 'linux'); } // process.arch may have been replaced
}
for (const k of ['hardwareConcurrency', 'language', 'languages', 'userAgent', 'platform', 'locks']) Object.defineProperty(Navigator.prototype, k, kEnumerableProperty);

module.exports = { kCreate, Navigator, getNavigatorPlatform, navigator: new Navigator(kCreate) };
