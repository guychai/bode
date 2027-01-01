'use strict';
// Measure (not for main): when each file begins and ends, how many tests, and what the machine and the processes do meanwhile.
const fs = require('node:fs'), path = require('node:path');
const start = Date.now(), at = () => ((Date.now() - start) / 1000).toFixed(0).padStart(5);
const num = (f, re) => { try { return Number(re.exec(fs.readFileSync(f, 'utf8'))?.[1] ?? 0); } catch { return 0; } };
const running = new Map(); let tests = 0, files = 0, cases = 0;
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
  onTestCaseResult() { cases++; }
  onTestFileStart(test) { running.set(test.path, Date.now()); }
  onTestResult(test, result) {
    const n = result.testResults.length, t = running.get(test.path); running.delete(test.path); tests += n; files++;
    const bad = result.testResults.filter((x) => x.status === 'failed').length;
    console.log(`${at()} FILE ${((Date.now() - t) / 1000).toFixed(1)} s ${n} tests ${bad} failed ${path.relative(process.cwd(), test.path)}${result.testExecError ? ' ' + String(result.testExecError.message).slice(0, 200) : ''}`);
  }
  onRunComplete() { look(); clearInterval(this.timer); for (const [p, t] of running) console.log(`STILL ${path.relative(process.cwd(), p)} ${(Date.now() - t) / 1000}`); }
};
