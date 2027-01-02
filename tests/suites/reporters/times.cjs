'use strict';
// Measure (not for main): when each file begins and ends, how many tests, and what the machine and the processes do meanwhile.
const fs = require('node:fs'), path = require('node:path');
const start = Date.now(), at = () => ((Date.now() - start) / 1000).toFixed(0).padStart(5);
const num = (f, re) => { try { return Number(re.exec(fs.readFileSync(f, 'utf8'))?.[1] ?? 0); } catch { return 0; } };
const running = new Map(), kinds = new Map(), longest = []; let tests = 0, files = 0, cases = 0;
function processes() {
  const l = [];
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const s = fs.readFileSync(`/proc/${p}/status`, 'utf8'); if (!/^Name:\s+(node|MainThread|bode)/m.test(s) && !/node/.test(fs.readlinkSync(`/proc/${p}/exe`))) continue;
      const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ');
      l.push({ p, rss: Number(/VmRSS:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024 | 0, swap: Number(/VmSwap:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024 | 0, peak: Number(/VmHWM:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024 | 0, major: +stat[9], user: +stat[11] / 100, sys: +stat[12] / 100 });
    } catch {}
  }
  return l;
}
function look() {
  const l = processes(), free = num('/proc/meminfo', /MemAvailable:\s+(\d+)/) / 1024 | 0, swap = (num('/proc/meminfo', /SwapTotal:\s+(\d+)/) - num('/proc/meminfo', /SwapFree:\s+(\d+)/)) / 1024 | 0;
  console.log(`${at()} LOOK files ${files} tests ${tests} cases ${cases} free ${free} swapped ${swap} in ${num('/proc/vmstat', /pswpin (\d+)/)} out ${num('/proc/vmstat', /pswpout (\d+)/)} | ${l.map((x) => `${x.p}: rss ${x.rss} peak ${x.peak} swap ${x.swap} major ${x.major} user ${x.user.toFixed(0)} sys ${x.sys.toFixed(0)}`).join(' | ')}`);
}
module.exports = class {
  constructor() { this.timer = setInterval(look, Number(process.env.LOOK ?? 20) * 1000); this.timer.unref?.(); }
  onTestCaseResult(test, r) {
    cases++;
    if (cases === Number(process.env.SAMPLE_AT)) { process.kill(process.ppid, 'SIGUSR1'); console.log(`${at()} SAMPLES from here, ${cases} tests`); }
    const k = String(r.title).replace(/^(prints|parses|walks|reads) [{"[].*/s, '$1 ...').slice(0, 60), e = kinds.get(k) ?? [0, 0, 0]; kinds.set(k, e);
    e[0]++; e[1] += r.duration ?? 0; e[2] = Math.max(e[2], r.duration ?? 0);
    longest.push([r.duration ?? 0, [...r.ancestorTitles, r.title].join(' > ').slice(0, 140)]); if (longest.length > 400) { longest.sort((a, b) => b[0] - a[0]); longest.length = 12; }
  }
  onTestFileStart(test) { running.set(test.path, Date.now()); }
  onTestResult(test, result) {
    const n = result.testResults.length, t = running.get(test.path); running.delete(test.path); tests += n; files++;
    const bad = result.testResults.filter((x) => x.status === 'failed').length;
    for (const x of result.testResults) if (x.status === 'failed') console.log(`BAD ${[...x.ancestorTitles, x.title].join(' > ').slice(0, 220)} || ${String(x.failureMessages?.[0]).replace(/\x1b\[\d*m/g, '').replace(/\s+/g, ' ').slice(0, 500)}`);
    console.log(`${at()} FILE ${((Date.now() - t) / 1000).toFixed(1)} s ${n} tests ${bad} failed ${path.relative(process.cwd(), test.path)}${result.testExecError ? ' ' + String(result.testExecError.message).slice(0, 200) : ''}`);
  }
  onRunComplete() {
    for (const [k, e] of [...kinds].sort((a, b) => b[1][1] - a[1][1]).slice(0, 30)) console.log(`KIND ${(e[1] / 1000).toFixed(2)} s ${e[0]} tests, longest ${(e[2] / 1000).toFixed(2)} s: ${k}`);
    for (const [d, k] of longest.sort((a, b) => b[0] - a[0]).slice(0, 12)) console.log(`LONG ${(d / 1000).toFixed(2)} s ${k}`);
    look(); clearInterval(this.timer); for (const [p, t] of running) console.log(`STILL ${path.relative(process.cwd(), p)} ${(Date.now() - t) / 1000}`); }
};
