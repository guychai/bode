# bode @VERSION@

A JavaScript engine and Node.js-compatible runtime, written from scratch in Blood. It follows Node.js @NODE@: `process.version` is `v@NODE@`.

**Pre-alpha: do not run anything important on it. Its cryptography, TLS included, is a new implementation that nobody has audited: do not protect
anything that matters with it.**

It is not Node.js, nor made or endorsed by the Node.js project or by npm. Its source, what works and what does not, and the place to report faults:
<https://github.com/guychai/bode>.

## Use

It needs Linux on x86-64, a processor from about 2009 on (x86-64-v2), and glibc 2.28 or newer. Unpack the folder where you like, it can be moved later, and put its `bin` into `PATH`:

    export PATH="$PWD/bin:$PATH"
    bode file.js

| Path | Contents |
|---|---|
| `bin/node`, `bin/bode` | The program, under two names. Tools and scripts that ask for `node` get it as long as this folder comes first in `PATH`; take away `bin/node` only together with `bin/npm` and `bin/npx`, which need it |
| `bin/npm`, `bin/npx` | npm @NPM@, unchanged from its registry, the version that comes with Node.js @NODE@ |
| `lib/node_modules` | npm, and what `npm install -g` installs |
| `include/node` | The headers of Node.js @NODE@ for native addons, without those of OpenSSL. `node-gyp` finds them here by itself |
| `share` | The manual page, and the licenses of Blood, whose library is part of the program |

Corepack is not here, as Node.js has not come with it since version 25: `npm install -g corepack`.

## Licenses

`LICENSE` is that of bode. `NOTICE` names the works that it follows or contains, with their terms, and those of the headers and of npm in this folder.
