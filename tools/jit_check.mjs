// Whether a binary has its JIT on. It turns itself off when it does not recognise how the engine's data lies in memory, which depends on
// the build, and then all tests pass without testing any machine code.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Ends this program with a message if machine code is not on in `bin`, although nobody turned it off. `args` go before the script. */
export function expectJit(bin, args = []) {
  const wish = process.env.BODE_JIT ?? '';
  if (process.arch !== 'x64' || wish.split(',').includes('off') || path.basename(bin) === 'node') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jit-')), file = path.join(dir, 'hot.js');
  fs.writeFileSync(file, 'var f = function (a) { return a + 1; }, n = 0; for (var i = 0; i < 100000; i++) n = f(n);\n');
  const r = spawnSync(bin, [...args, file], { env: { ...process.env, BODE_JIT: wish ? `${wish},log` : 'log' }, encoding: 'utf8', timeout: 60000 }), out = `${r.stderr}${r.stdout}`;
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status === 0 && /^jit: (?!off|layout)/m.test(out) && !/^jit: off/m.test(out)) return;
  console.error(`${bin} runs without its JIT, or does not run, so no machine code would be tested. If that is meant, set BODE_JIT=off.\n${out.split('\n').filter((l) => /off|layout|rror/.test(l)).slice(0, 5).join('\n')}`);
  process.exit(1);
}
