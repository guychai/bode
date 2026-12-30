// The packages whose own test suites tools/suitetest.mjs runs.
//
//   repo, commit   where the source is (tests are mostly not in what npm has), at the tag of `version`
//   files          or, instead of both, a folder of tests/suites/programs: `package.json`, whose dependencies are the newest of that day, and a script for the kind `program`
//   install        commands with the network, but without any code of packages; `npm install` when left out
//   prepare        builds that are the same for Node and bode, done once, by Node, without the network
//   run            what is compared: [kind, ...arguments]. Kinds are the test tools mocha, jest, vitest and `test` (node --test), which
//                  report each test; `tape` and `tap`, whose output is TAP, and `printed`, any other command that prints it; `gyp`, node-gyp; `marks`, a command that marks tests with ✓ or ×, found by the
//                  pattern `marks` with the groups `id` and `mark`, or `pass`, which is there when it passed; `program`, a script of tests/suites/programs, of which all that it prints is compared; and `plain`, a command that only counts by how it ends
//   off            only run when it is named: what differs has not been looked into yet, or the suite takes too long
//   env, limit     more of the environment; seconds for the whole suite (300)

/** Dependencies are taken as they were on this day. */
export const BEFORE = '2026-12-28';

/** Mocha 8 and 9 do not start with Node 26: their yargs has a file without an extension that Node takes for an ES module now. */
const MOCHA_11 = [['npm', 'install'], ['npm', 'install', '--no-save', 'mocha@11.7.6']];

/** Vitest wants its peer dependency, which is not installed by itself here. */
const VITE = [['npm', 'install'], ['npm', 'install', '--no-save', 'vite']];

/** Names only what failed, and how many passed and failed, which counts as a test too; in an order that `--seed` keeps. */
// Of noble-curves, the files that take Node less than five seconds each. All of them take it more than four minutes, and bode, whose large BigInts are slower, much longer.
const NOBLE = ['basic', 'ed', 'ed25519', 'info', 'misc', 'montgomery', 'options', 'poseidon', 'property', 'rfc9380-hash-to-curve', 'rfc9496-ristretto-decaf'];
const UBQ = [['marks', 'npx', 'ubq', '--seed', '1']], UBQ_MARKS = /^(?<mark>FAIL|skip|(?<pass>pass:|fail:)) (?<id>.*)$/gm;

export const SUITES = {
  async: { version: '3.2.6', repo: 'caolan/async', commit: '85fb18f3d319d14d893ec24648929ff0eb908768', run: [['mocha', '--opts', 'test/mocha.opts', 'test/*.js']] },
  bluebird: { version: '3.7.2', repo: 'petkaantonov/bluebird', commit: 'df70847b651c7fdc46f774dc6ab5e709d7e005f3', run: [['marks', 'sh', '-c', 'for t in test/mocha/*.js; do node --expose-gc tools/test.js --run=$(basename $t); done']], marks: /^ *(?<mark>[√✓✔]|\d+\)) (?<id>.*)$/gm },
  'readable-stream': { version: '4.8.0', repo: 'nodejs/readable-stream', commit: 'ffeeda66ce1c154ab43ada0f74e7110896a5d9dc', run: [['test', 'test/parallel/test-*.js', 'test/ours/test-*.js']] },
  through2: { version: '5.0.15', repo: 'rvagg/through2', commit: 'e47e9acc6c5b9f3c460c93208eefd292a083c0c1', run: [['plain', 'node', 'node_modules/polendina/polendina-node-cli.js', 'bare-async', 'test/test.js', 'test/web.js']] },
  express: { version: '5.3.0', repo: 'expressjs/express', commit: 'cf6722bf89a86905281d9160b6482e08166b5ef0', run: [['mocha', '--require', 'test/support/env', '--check-leaks', 'test/', 'test/acceptance/']] },
  fastify: { version: '5.12.10', repo: 'fastify/fastify', commit: 'b6effe0d948fc048c6e24fb98e9c3be5655e73e8', run: [['test', 'test/**/*.test.js', 'test/**/*.test.mjs']], limit: 600 },
  koa: { version: '3.3.1', repo: 'koajs/koa', commit: '5ba995e2d080de37cc223e7ff20a31b7d84ab51b', prepare: [['npm', 'run', 'build']], run: [['test']] },
  // connect-timeout.js never ends without a network, with Node either
  undici: { off: true, version: '8.14.1', repo: 'nodejs/undici', commit: '25e65a1af44afaa2e1d4c616a5f66b0ed758145f', prepare: [['npm', 'run', 'build:node'], ['npm', 'run', 'generate-pem']], run: [['test', '--expose-gc', 'test/!(connect-timeout).js'], ['test', '--expose-gc', '--test-concurrency=1', 'test/fetch/*.js'], ['test', 'test/{node-fetch,infra,cache,cache-interceptor,interceptors,cookie,webidl,busboy,subresource-integrity}/*.js'], ['test', '--expose-gc', 'test/eventsource/*.js', 'test/websocket/**/*.js']], limit: 900 },
  ws: { version: '8.23.4', repo: 'websockets/ws', commit: 'ad13b491cb21315e96a720087003322b59da0ccd', install: MOCHA_11, run: [['mocha', '--throw-deprecation', 'test/*.test.js']] },
  'body-parser': { version: '2.4.0', repo: 'expressjs/body-parser', commit: 'b4744d739e1e2e5257f2ddac31eed191aa5152a4', run: [['mocha', '--check-leaks', 'test/']] },
  got: { version: '16.3.2', repo: 'sindresorhus/got', commit: '566cf21b78bae3f0168ee79107db517424926482', run: [['test', '--import=tsx/esm', '--test-timeout=60000', 'test/*.ts']], limit: 600 },
  axios: { version: '1.23.0', repo: 'axios/axios', commit: '18688132587885a6e376057b1cf7daaffdeae9d0', install: VITE, run: [['vitest', '--project', 'unit']] },
  pino: { version: '10.4.0', repo: 'pinojs/pino', commit: 'b29dbe97820630e7128e464c50263b427965ec99', prepare: [['npm', 'run', 'transpile']], run: [['test', 'test/*.test.js', 'test/*.test.mjs', 'test/transport/*.test.js', 'test/transport/*.test.mjs']] },
  winston: { version: '3.19.0', repo: 'winstonjs/winston', commit: 'ed45345f01b8ceb1d436e4791d95469c5213a0cf', run: [['jest', '-c', 'test/jest.config.unit.js'], ['jest', '-c', 'test/jest.config.integration.js']] },
  commander: { version: '15.1.0', repo: 'tj/commander.js', commit: 'a5a7dc084d4d2b7932e85ca049c5204e50a2c721', run: [['test']] },
  yargs: { version: '18.2.1', repo: 'yargs/yargs', commit: '91f8e293285dc4b9932d6004a998de9734e67cd7', prepare: [['npm', 'run', 'compile']], run: [['mocha', './test/*.mjs', '--enable-source-maps', '--require', './test/before.mjs', '--timeout=24000', '--check-leaks'], ['mocha', '--enable-source-maps', './test/esm/*.mjs', '--check-leaks']] },
  semver: { version: '7.8.6', repo: 'npm/node-semver', commit: 'b37b033b585ad5e575afeccadb426ea41bc6cea4', run: [['tap', '--reporter=tap', '--no-coverage']] },
  'fs-extra': { version: '11.4.1', repo: 'jprichardson/node-fs-extra', commit: '1e223d3b1e26b7ebef7f402acf0e3b5533cc5833', run: [['mocha', 'lib/**/__tests__/*.test.js'], ['plain', 'node', 'test.mjs']] },
  'graceful-fs': { version: '4.2.12', repo: 'isaacs/node-graceful-fs', commit: '87955ac7932b193f1b1896d7cb8a2fddaad9a933', run: [['printed', 'node', 'test.js']] },
  chokidar: { version: '6.0.1', repo: 'paulmillr/chokidar', commit: '21f5a565bf7311bc6b1ab094c968ebceecc6f94b', prepare: [['npm', 'run', 'build']], run: [['marks', 'node', 'index.test.js']], marks: /\r(?<mark>[✓✗☓×✖]) (?<id>[^\r\n]+)/g },
  minimist: { version: '1.2.8', repo: 'minimistjs/minimist', commit: '6901ee286bc4c16da6830b48b46ce1574703cea1', run: [['tape', 'test/**/*.js']] },
  underscore: { version: '1.13.9', repo: 'jashkenas/underscore', commit: '5c1e5f686f8500af9c9d15614ed60289d6d35d6b', prepare: [['npm', 'run', 'prepare-tests']], run: [['printed', 'node', 'node_modules/qunit/bin/qunit.js', 'test/']] },
  ramda: { version: '0.33.0', repo: 'ramda/ramda', commit: '6269c51c4d20cd7639ee08ea9d7ea152c23b6e99', prepare: [['npm', 'run', 'build']], run: [['mocha', '--require', '@babel/register', 'test/*.js']], env: { BABEL_ENV: 'cjs' } },
  rxjs: { version: '7.8.2', repo: 'reactivex/rxjs', commit: 'e5351d02e225e275ac0e497c7b66eaa5f0c88791', install: MOCHA_11, run: [['mocha', '--config', 'spec/support/.mocharc.js', 'spec/**/*-spec.ts']], env: { TS_NODE_PROJECT: 'tsconfig.mocha.json' }, limit: 600 },
  marked: { version: '18.4.5', repo: 'markedjs/marked', commit: '3ce271c1048aa788e3c7225f9e523c9932e7db89', prepare: [['npm', 'run', 'build:esbuild']], run: [['test', 'test/unit/*.test.js'], ['test', 'test/run-spec-tests.js']] },
  dayjs: { version: '1.11.23', repo: 'iamkun/dayjs', commit: '4549b8d03307891143e8a50d39fcdab1f16f77cf', run: [['jest']] },
  luxon: { version: '3.7.2', repo: 'moment/luxon', commit: '4262a38ded7762e22608a9feb9f117b40d338ced', run: [['jest']], env: { TZ: 'America/New_York', LANG: 'en_US.utf8' } },
  tape: { version: '5.12.0', repo: 'tape-testing/tape', commit: '9517269ebf4dcefa44d0ee855e82eb507dd213d0', run: [['tap', '-R', 'tap', '--no-coverage', 'test/*.js']], env: { NODE_OPTIONS: '--no-warnings' } },
  jsdom: { version: '31.3.0', repo: 'jsdom/jsdom', commit: '9ee247c02ae693a29eff4ecd1f610b313d62790b', prepare: [['npm', 'run', 'prepare']], run: [['mocha', 'test/api/'], ['mocha', 'test/to-port-to-wpts/', 'test/to-port-to-wpts/level1/', 'test/to-port-to-wpts/level2/']] },
  cheerio: { version: '1.2.0', repo: 'cheeriojs/cheerio', commit: 'e3c7aaf9ed64fe3cb9a181e58a41c0fdd6dbfbfc', run: [['vitest']] },
  qs: { version: '6.17.2', repo: 'ljharb/qs', commit: '4250edaae73315825c221b700f372ec7f086855e', run: [['tape', 'test/**/*.js']] },
  'iconv-lite': { version: '1.1.0', repo: 'pillarjs/iconv-lite', commit: '13f4eec7abbabe0a8112e1fd2aac276729636fb4', install: VITE, prepare: [['npm', 'run', 'build']], run: [['vitest', '--project', 'node']] },
  execa: { off: true, version: '10.2.1', repo: 'sindresorhus/execa', commit: '247faa0ff0641020e8790475989cee72df85d62b', run: [['test', '--test-concurrency=2', '--test-timeout=60000', 'test/!(fixtures|helpers)/*.js']], limit: 1200 },
  'cross-spawn': { version: '8.0.0', repo: 'moxystudio/node-cross-spawn', commit: '58a1219a934a2089545a5be7d900d1a3260377b5', run: [['test', 'test/*.test.js', 'src/**/*.test.js']] },
  'path-to-regexp': { version: '9.0.1', repo: 'pillarjs/path-to-regexp', commit: 'fa86f5718a587553ac87bf293ef553fc41b8c7c5', install: VITE, run: [['vitest']] },
  sinon: { version: '22.1.0', repo: 'sinonjs/sinon', commit: 'ab289e92cdd76caf8cec2b0a8c9a391283e6c9df', prepare: [['npm', 'run', 'build-artifacts']], run: [['mocha', '--recursive', 'test/{src,issues,scripts}/**/*-test.js']] },
  chalk: { version: '6.0.1', repo: 'chalk/chalk', commit: '47fc05abd46171b235e24174cd2dba83d25bf037', run: [['plain', 'node', 'node_modules/ava/entrypoints/cli.js']] },
  resolve: { version: '1.22.14', repo: 'browserify/resolve', commit: 'aa0d9e573c347ba035a9e6315fcf69747fe33f99', run: [['tape', 'test/*.js']] },
  multer: { version: '2.5.0', repo: 'expressjs/multer', commit: '2c380d06cdaacc68bbef8b36244493a3d33d6b88', run: [['mocha', '--exit', '--check-leaks', 'test/']] },
  debug: { version: '4.4.3', repo: 'debug-js/debug', commit: '6b2c5fbdb7d414483d9e306ef234acb4cd7ea67c', run: [['mocha', 'test.js', 'test.node.js']] },
  'js-yaml': { version: '5.6.2', repo: 'nodeca/js-yaml', commit: 'ce3d00434f297995e8cae36a1ddf55542c04b013', prepare: [['npm', 'run', 'build']], run: [['test', 'test/core/**/*.test.mjs']] },
  yaml: { version: '2.9.1', repo: 'eemeli/yaml', commit: '1440ecd3d1bff41e4ac399f8f6839e810328bd16', run: [['jest', '--config', 'config/jest.config.js']] },
  terser: { version: '5.51.4', repo: 'terser/terser', commit: 'bd270d079070403e398df8a3b6652de0ed4dcc20', install: MOCHA_11, prepare: [['npm', 'run', 'build']], run: [['plain', 'node', 'test/compress.js'], ['mocha', 'test/mocha']], limit: 900 },
  // (takes 9 minutes with Node alone)
  'uglify-js': { off: true, version: '3.19.3', repo: 'mishoo/UglifyJS', commit: '3ea33afc72462a470466473208a33379b7204765', run: [['plain', 'node', 'test/compress.js'], ['plain', 'node', 'test/mocha.js']], limit: 900 },
  busboy: { version: '1.6.0', repo: 'mscdex/busboy', commit: '9aadb7afbcb8c70c81c93b1018313c1b1835afb0', run: [['plain', 'node', 'test/test.js']] },
  jsonwebtoken: { version: '9.0.3', repo: 'auth0/node-jsonwebtoken', commit: 'ed59e76ea37a80f54b833668c02a5271984dcba3', run: [['mocha']] },
  msgpackr: { version: '2.1.6', repo: 'kriszyp/msgpackr', commit: '840392845c56337254c62d9a25a427addaf44b9d', prepare: [['npm', 'run', 'build']], run: [['mocha', 'tests/test**.*js', '-u', 'tdd']] },
  'cbor-x': { version: '1.6.12', repo: 'kriszyp/cbor-x', commit: '9fbf52de4ea5a2cb2d378d9638605b5a0cf9e14d', prepare: [['npm', 'run', 'build']], run: [['mocha', 'tests/test**.*js', '-u', 'tdd']] },
  'bn.js': { version: '5.2.5', repo: 'indutny/bn.js', commit: 'eb2e57c4e50a9b9a1f277a59ef446c13f564dddc', install: MOCHA_11, run: [['mocha', 'test/*-test.js']] },
  'decimal.js': { version: '10.6.0', repo: 'MikeMcl/decimal.js', commit: '1a6e845004b29a3b7dcef78fe92b8d786634f4e2', run: [['plain', 'node', 'test/test.js']] },
  validator: { version: '13.15.35', repo: 'validatorjs/validator.js', commit: '7a8079709cd4cb27b2a1846e6f6508d68c9d928f', install: MOCHA_11, prepare: [['npm', 'run', 'build:node'], ['npm', 'run', 'build:es'], ['npm', 'run', 'build:browser']], run: [['mocha', '--require', '@babel/register', '--recursive']] },
  nock: { version: '15.0.7', repo: 'nock/nock', commit: '224eb1866e1f6b14f0c3e20a67b76f8c23855906', run: [['mocha', '--recursive', 'tests']] },
  'p-queue': { version: '10.0.0', repo: 'sindresorhus/p-queue', commit: '7f272ab5ff2254c0dc2537b7977e88ede1cd55e8', run: [['test', '--import=tsx/esm', '--test-timeout=60000', 'test/*.ts']] },
  'tough-cookie': { version: '6.1.1', repo: 'salesforce/tough-cookie', commit: 'a74b218ee5b1374f32c7cd9310a6fb44b5441643', install: VITE, run: [['vitest']] },
  mocha: { version: '12.0.3', repo: 'mochajs/mocha', commit: '51a0cc5530d8e29272406384723e8871245821f1', run: [['printed', 'node', 'bin/mocha.js', '--reporter', 'tap', '--no-config', 'test/smoke/smoke.spec.cjs'], ['printed', 'node', 'bin/mocha.js', '--reporter', 'tap', '--no-config', '--require', './test/setup.cjs', 'test/unit/*.spec.{js,cjs,mjs}', 'test/node-unit/**/*.spec.{js,cjs,mjs}']] },
  uuid: { version: '14.0.3', repo: 'uuidjs/uuid', commit: '993ff7b64a289ef7f921ccafc8bb98ef9461d214', prepare: [['npm', 'run', 'build']], run: [['test', '--enable-source-maps', 'dist-node/test/*.js']] },
  handlebars: { version: '4.7.10', repo: 'handlebars-lang/handlebars.js', commit: '45ce15255e0f430ac6d19742b18e316b7539264e', submodules: ['spec/mustache'], prepare: [['npx', 'grunt', 'build']], run: [['plain', 'node', 'spec/env/runner.js']] },
  // (All of test262 is among what it installs, for a run of its own. One test wants the stack to be full after 2000 brackets, which it is not in bode: the second run,
  // with less of it, is for all the others.)
  acorn: { version: '8.19.2', repo: 'acornjs/acorn', commit: 'a6778602db10a56c6dec967cb91ccc4472ca5181', install: [['npm', 'pkg', 'delete', 'devDependencies'], ['npm', 'install', '--no-save', 'rollup@4', '@rollup/plugin-buble@1']], prepare: [['npm', 'run', 'build']], run: [['marks', 'node', 'test/run.js'], ['marks', 'node', '--stack-size=400', 'test/run.js']], marks: /^ +(?<id>.*parser): \d+ tests run in \d+ms; (?<pass>all passed)?/gm },
  ajv: { version: '8.21.0', repo: 'ajv-validator/ajv', commit: 'fec9ef330ab303899dacb0e0aee87fb19418b1b3', submodules: [], prepare: [['gyp', 'rebuild', '-C', 'node_modules/re2'], ['npm', 'run', 'build'], ['npm', 'run', 'json-tests']], run: [['mocha', '-r', 'ts-node/register', 'spec/**/*.spec.{ts,js}']], env: { TS_NODE_PROJECT: 'spec/tsconfig.json', TS_NODE_TRANSPILE_ONLY: 'true' }, limit: 600 },
  immutable: { version: '5.2.1', repo: 'immutable-js/immutable-js', commit: '4c18997be6706ea9b817e23c19efa218c4068c89', install: [['npm', 'install'], ['npm', 'install', '--no-save', '@rollup/plugin-typescript@12.1.2']], prepare: [['npm', 'run', 'build:dist']], run: [['jest']], limit: 900 },
  postcss: { version: '8.5.35', repo: 'postcss/postcss', commit: '7c6320aa2e0b538be78d7a10e1c0668d167df1b8', marks: /(?<id>\S+\.test\.(?:ts|js))\n.*?\((?:(?<pass>(\d+) \/ \3)|\d+ \/ \d+)\)/g, run: [['marks', 'node', 'node_modules/uvu/bin.js', '-r', 'ts-node/register/transpile-only', 'test', '\\.test\\.(ts|js)$']] },
  protobufjs: { version: '8.8.1', repo: 'protobufjs/protobuf.js', commit: '798b4c942cca81a7ae0a2694f28ecd2985d386c9', install: [['npm', 'install'], ['npm', 'install', '--prefix', 'cli']], prepare: [['npm', 'run', 'build:bundle']], run: [['tape', '-r', './lib/tape-adapter', 'tests/*.js', 'tests/node/*.js']] },
  'node-fetch': { version: '3.3.2', repo: 'node-fetch/node-fetch', commit: '8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f', install: MOCHA_11, run: [['mocha']] },
  send: { version: '1.2.1', repo: 'pillarjs/send', commit: '096a6148bea0b82ca974fe0016e6eac280869249', run: [['mocha', '--check-leaks']] },
  compression: { version: '1.8.2', repo: 'expressjs/compression', commit: '0f9707417bd53d41a319fce8bdb80dfa08b435c8', install: MOCHA_11, run: [['mocha', '--check-leaks']] },
  finalhandler: { version: '2.1.1', repo: 'pillarjs/finalhandler', commit: 'aa2851f6b6cf48238a307299be691721530e9172', run: [['mocha', '--check-leaks', 'test/']] },
  'thread-stream': { version: '4.2.1', repo: 'mcollina/thread-stream', commit: 'aed8d4c37feef1d97d8b2f5c959c6d89e9656329', prepare: [['npm', 'run', 'transpile']], run: [['test', '--expose-gc', 'test/*.test.js', 'test/*.test.mjs']] },
  'sonic-boom': { version: '5.0.2', repo: 'pinojs/sonic-boom', commit: '8595727c93d9f2ca78b366d19e22e27c2c8fb82f', run: [['test', 'test/*.test.js']] },
  jszip: { version: '3.10.2', repo: 'Stuk/jszip', commit: '020fa3384c994f923123141bbeebae0c3a44dd0d', run: [['printed', 'node', 'node_modules/qunit/bin/qunit.js', '--require', './test/helpers/test-utils.js', '--require', './test/helpers/node-test-utils.js', 'test/asserts/']] },
  archiver: { version: '8.0.0', repo: 'archiverjs/node-archiver', commit: '52d1d349dfa2bf17956ecab56f477736688a9c5e', run: [['mocha']] },
  pako: { version: '3.0.3', repo: 'nodeca/pako', commit: 'd0101a9cf08e5260d962e47d1a095f530231e61d', prepare: [['npm', 'run', 'build']], run: [['test']] },
  yauzl: { version: '3.4.0', repo: 'thejoshwolfe/yauzl', commit: 'f5798e15204ffbb9a428b00217e4659684a41b0f', run: [['plain', 'node', 'test/test.js']] },
  'node-forge': { version: '1.6.0', repo: 'digitalbazaar/forge', commit: '7356f11cbc54cefec0e7217a5869391f92ee780d', install: MOCHA_11, run: [['mocha', '-t', '30000', 'tests/unit/index.js']], env: { NODE_ENV: 'test' } },
  hapi: { version: '21.4.15', repo: 'hapijs/hapi', commit: '8272e317ec86ca6ce46b2527855a719355d9f1f8', run: [['printed', 'node', 'node_modules/@hapi/lab/bin/lab', '-a', '@hapi/code', '-r', 'tap', '-m', '5000']] },
  'better-sqlite3': { version: '13.2.0', repo: 'WiseLibs/better-sqlite3', commit: 'e6f92bfec30f843d9b48f6e68dba9ab170361e7f', run: [['gyp', 'rebuild', '--release', '--force_build=1'], ['mocha', '--exit', '--timeout=5000']], limit: 900 },
  // (its build takes half an hour of one processor)
  lodash: { version: '4.18.1', repo: 'lodash/lodash', commit: 'cb0b9b9212521c08e3eafe7c8cb0af1b42b6649e', prepare: [['npm', 'run', 'build']], run: [['marks', 'node', 'test/test'], ['marks', 'node', 'test/test-fp']], marks: /^ *(?<mark>FAIL -|(?<pass>PASS:)) (?<id>.*)$/gm },
  tar: { version: '8.2.3', repo: 'isaacs/node-tar', commit: '25e6983ca08a87a91b7500945848e73a97128073', prepare: [['npm', 'run', 'prepare']], run: UBQ, marks: UBQ_MARKS },
  glob: { version: '15.0.17', repo: 'isaacs/node-glob', commit: 'b4b017d9ed67a61884794fe45606bc123ccb927d', prepare: [['npm', 'run', 'prepare']], run: UBQ, marks: UBQ_MARKS },
  // (it moves files to TMPDIR, which has to be in the same file system)
  rimraf: { version: '6.1.6', repo: 'isaacs/rimraf', commit: '45d2881b9c95e1da6dc9f44a3a564168feea5b25', prepare: [['npm', 'run', 'prepare'], ['mkdir', '-p', '.tmp']], env: { TMPDIR: '/work/rimraf/.tmp' }, run: UBQ, marks: UBQ_MARKS },
  'lru-cache': { version: '11.6.8', repo: 'isaacs/node-lru-cache', commit: '0bfa1566b2b6720b7e02049f1a8d7b56de849725', prepare: [['npm', 'run', 'prepare']], run: UBQ, marks: UBQ_MARKS },
  ejs: { version: '7.0.2', repo: 'mde/ejs', commit: '539f1587df73a859af15e4c5757c76491ce03b3c', prepare: [['npx', 'jake', 'compile', 'browserify', 'minify']], run: [['mocha', '--ui', 'tdd', '--check-leaks', 'test/*.js']] },
  formidable: { version: '3.5.4', repo: 'node-formidable/formidable', commit: 'd0fbec13edc8add54a1afb9ce1a8d3db803f8d47', prepare: [['mkdir', '-p', 'test/tmp']], run: [['test', 'test-node/**/*.test.js'], ['jest', '--testPathPattern=test/']], env: { NODE_OPTIONS: '--experimental-vm-modules' } },
  superagent: { version: '10.4.2', repo: 'ladjs/superagent', commit: 'd26bf6ae1a181a00dc71b756d03e8120b92207c4', prepare: [['npm', 'run', 'build:lib']], run: [['mocha', '--require', 'should', '--exit', '--timeout', '5000', 'test/*.js', 'test/node/*.js']], env: { NODE_ENV: 'test' } },
  jose: { version: '6.3.1', repo: 'panva/jose', commit: 'c7c6a996b2eb16f4c9a0ee51ebc50509a25f00eb', prepare: [['npm', 'run', 'build']], run: [['test', 'test/**/*.test.ts']], env: { NODE_OPTIONS: '--enable-source-maps --import=ts-blank-space/register' }, limit: 600 },
  bcrypt: { version: '6.0.0', repo: 'kelektiv/node.bcrypt.js', commit: '17894bd434f2466a1dd1b1384c904a1aa1de9a32', run: [['gyp', 'rebuild'], ['jest']] },
  'classic-level': { version: '3.0.0', repo: 'Level/classic-level', commit: '557f81222164471a83b39648dd793a36ae210dad', submodules: ['deps/snappy/snappy'], prepare: [['gyp', 'rebuild']], run: [['tape', 'test/*-test.js'], ['plain', 'node', '--expose-gc', 'test/gc.js']], limit: 600 },
  'better-sqlite3': { version: '13.2.0', repo: 'WiseLibs/better-sqlite3', commit: 'e6f92bfec30f843d9b48f6e68dba9ab170361e7f', prepare: [['gyp', 'rebuild', '--release']], run: [['mocha', '--exit', '--slow=75', '--timeout=5000']], limit: 600 },
  'node-addon-api': { off: true, version: '8.9.2', repo: 'nodejs/node-addon-api', commit: '2faf3294972dfcb3707fd5e28d451485f19e3dad', prepare: [['gyp', 'rebuild', '-C', 'test', '-j', '4']], run: [['plain', 'node', 'test']], limit: 1200 },
  nan: { version: '2.30.0', repo: 'nodejs/nan', commit: 'd56d82f4a03e8f0fc7dff91abf2e4ffa2ad69c03', run: [['gyp', 'rebuild', '--directory', 'test'], ['tap', '-R', 'tap', '--gc', 'test/js/*-test.js']], limit: 900 },
  bufferutil: { version: '4.3.0', repo: 'websockets/bufferutil', commit: '50f41eb5bbb8257e2add1e671a5e195b21ba4f27', run: [['gyp', 'rebuild'], ['mocha']] },
  iconv: { version: '3.0.1', repo: 'bnoordhuis/node-iconv', commit: 'c6e7dc65b7bf9fb6681210591361cca98e349dec', run: [['gyp', 'rebuild'], ['plain', 'node', 'test/run-tests.js']], limit: 600 },
  eslint: { version: '10.17.0', repo: 'eslint/eslint', commit: '730fb46b00b2ab6dc1b977b685972d8b6389950a', run: [['mocha', 'tests/lib/**/*.js', 'tests/bin/**/*.js', 'tests/conf/**/*.js', '--timeout', '30000']], limit: 1200 },
  espree: { version: '10.1.0', repo: 'eslint/espree', commit: 'c7584e4da6dbb8e8a9ee5cae8994094144100f1d', install: MOCHA_11, prepare: [['npm', 'run', 'build']], run: [['mocha', '--timeout', '30000', 'tests/lib/**/*.js'], ['mocha', '--timeout', '30000', 'tests/lib/commonjs.cjs']] },
  mathjs: { version: '15.3.0', repo: 'josdejong/mathjs', commit: '0f5c9095c38db71180a175990c73407db4a0db70', run: [['mocha', 'test/unit-tests']], limit: 600 },
  minimatch: { version: '11.0.25', repo: 'isaacs/minimatch', commit: '055bd26ce7b7492db6f2280928607100df60e3df', prepare: [['npm', 'run', 'prepare']], run: UBQ, marks: UBQ_MARKS },
  'noble-curves': { version: '2.5.2', repo: 'paulmillr/noble-curves', commit: '99b0e0b82119e95641183a5c2350571eb66fbf77', submodules: ['test/vectors/acvp-vectors'], prepare: [['npm', 'run', 'build']], env: { JSBT_BAIL: '0', JSBT_WORKERS: '1' }, run: NOBLE.map((f) => ['marks', 'node', '--no-warnings', `test/${f}.test.ts`]), marks: /(?<mark>[✓✕]) (?<id>.*)$/gm, limit: 900 },
  'noble-hashes': { off: true, version: '2.5.1', repo: 'paulmillr/noble-hashes', commit: '46049eca89d373665b062ff5f28801736aa0d29c', submodules: ['test/vectors/acvp-vectors'], prepare: [['npm', 'run', 'build']], env: { JSBT_BAIL: '0', JSBT_WORKERS: '2' }, run: [['marks', 'node', '--no-warnings', 'test/index.ts']], marks: /^(?<mark>[✓✕]) (?<id>.*)$/gm, limit: 900 },
  piscina: { version: '5.4.0', repo: 'piscinajs/piscina', commit: '59ae7f3c7afe529dd97571ecaa4be690742b486d', prepare: [['npm', 'run', 'build']], run: [['test', '--import=tsx', '--test-concurrency=2', 'test/**/*test.ts']] },
  'graphql-js': { version: '17.2.0', repo: 'graphql/graphql-js', commit: 'c26e00088bdc4d048566da6d7015e985d0817ffc', run: [['test', '--throw-deprecation', '--experimental-test-isolation=none', '--test-concurrency=1', 'src/**/__tests__/**/*-test.ts']] },
  parse5: { version: '8.1.1', repo: 'inikulin/parse5', commit: '8eea616557e806822fea140df955f269fb0c51a1', submodules: ['test/data/html5lib-tests'], install: [['npm', 'install'], ['npm', 'install', '--no-save', '@types/node@22', 'vite']], prepare: [['npm', 'run', 'build']], run: [['vitest']] },
  'utf-8-validate': { version: '6.2.0', repo: 'websockets/utf-8-validate', commit: '743e538c8d109a854c65986e29f9d9dc8e378d46', run: [['gyp', 'rebuild'], ['mocha']] },
  lmdb: { version: '3.5.12', repo: 'kriszyp/lmdb-js', commit: '0c726b78c3119c96097d39f9deaa94ec8a3fa2e3', prepare: [['gyp', 'rebuild'], ['npm', 'run', 'build-js']], run: [['mocha', 'test/**.test.js', '--expose-gc', '--recursive']], limit: 600 },
  // programs of our own, which use tools and packages from npm
  managers: { version: 'npm, pnpm, yarn, corepack', files: 'managers', run: [['program', 'run.sh']], limit: 600 },
  addons: { version: 'with binaries', files: 'addons', run: [['program', 'run.sh']] },
  built: { off: true, version: 'node-gyp, cmake-js', files: 'built', run: [['program', 'run.sh']], limit: 900 },
  testers: { off: true, version: 'ava, tap, jest, vitest ...', files: 'testers', run: [['program', 'run.sh']], limit: 600 },
  runners: { off: true, version: 'TypeScript, bundlers, watchers', files: 'runners', run: [['program', 'run.sh']], limit: 600 },
  data: { off: true, version: 'libraries for databases', files: 'data', run: [['program', 'run.sh']], limit: 600 },
  net: { off: true, version: 'servers and clients of many protocols', files: 'net', run: [['program', 'run.sh']], limit: 600 },
};
