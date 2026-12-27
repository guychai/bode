// node prepare.mjs BIN DIR FIRST COUNT: programs, and what each prints alone as a process
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const [bin, dir, first, count] = [resolve(process.argv[2]), resolve(process.argv[3]), +process.argv[4], +process.argv[5]];
mkdirSync(dir, { recursive: true });
const run = (cmd, args, env = {}, timeout = 15000) => new Promise((r) => execFile(cmd, args, { env: { ...process.env, ...env }, maxBuffer: 1 << 28, timeout, killSignal: 'SIGKILL' }, (e, out) => r({ out, code: e ? e.signal ?? e.code : 0 })));
const cases = [];
let next = first;
const work = async () => {
  while (next < first + count) {
    const seed = next++;
    if (seed % 4 === 3) {
      const self = resolve('tools/rxfuzz.mjs'), argv = ['--run', `${seed}`];
      const r = await run(bin, [self, ...argv]);
      if (r.code === 0) cases.push({ file: self, argv, out: r.out });
      continue;
    }
    const file = join(dir, `${seed}.js`);
    writeFileSync(file, (await run(process.execPath, ['tools/jitfuzz.mjs', '--show', '--seed', `${seed}`])).out);
    const t = Date.now(), r = await run(bin, ['--expose-gc', file], {}, 5000);
    if (r.code === 0 && Date.now() - t < 2000) cases.push({ file, argv: [], out: r.out });
  }
};
await Promise.all([work(), work(), work()]);
writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases));
console.log(`${cases.length} cases`);
