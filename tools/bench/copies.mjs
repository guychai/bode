// The binaries to compare, each written out anew in the same way. How a file got to the disk decides in what pieces the system keeps it in memory, and by that how long a program takes to start:
// two copies of one bode were 5 % apart, and one unpacked from an archive was a millisecond slower than one written at once.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The same list (`PATH[,VARIABLE=VALUE...]`) with the paths of copies in a new folder within `dir`; it goes when the program ends. */
export function copies(bins, dir) {
  const at = fs.mkdtempSync(path.join(dir, 'binaries-'));
  process.on('exit', () => fs.rmSync(at, { recursive: true, force: true }));
  return bins.map((bin, i) => {
    const [exe, ...vars] = bin.split(','), from = exe.includes('/') ? path.resolve(exe) : execFileSync(exe, ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
    const to = path.join(at, `${i}`, path.basename(from));
    fs.mkdirSync(path.dirname(to));
    fs.writeFileSync(to, fs.readFileSync(from), { mode: 0o755 });
    return [to, ...vars].join(',');
  });
}
