const { Worker, parentPort, workerData } = require('worker_threads'), fs = require('fs'), net = require('net');
const s = +process.argv[2];
const inner = `const {parentPort:p,workerData:d}=require("worker_threads"),fs=require("fs");const own=[];for(let i=0;i<6;i++){const f=fs.openSync("/etc/hostname");fs.fstatSync(f);if(i&1)fs.closeSync(f);else own.push(f)}
let h=d;for(let i=0;i<2e5;i++)h=(h*31+i)|0;for(const f of own)if(fs.readSync(f,Buffer.alloc(4),0,4,0)<1)throw new Error("empty");p.postMessage(h);if(d%3===1)setInterval(()=>{},50)`;
const files = Array.from({ length: 8 }, () => fs.openSync('/etc/hostname')), inos = files.map((f) => fs.fstatSync(f).ino);
(async () => {
  const got = await Promise.all(Array.from({ length: 5 }, (_, i) => new Promise((r, no) => { const w = new Worker(inner, { eval: true, workerData: s * 10 + i }); let v; w.on('message', (m) => { v = m; if ((s * 10 + i) % 3 === 1) w.terminate(); }); w.on('error', no); w.on('exit', (c) => r([v, c])); })));
  console.log(JSON.stringify(got));
  const port = await new Promise((r) => { const v = net.createServer((c) => c.pipe(c)).listen(0, () => r(v)); }), c = net.connect(port.address().port); let t = ''; c.setEncoding('utf8').on('data', (d) => { t += d; if (t.length === 5000) c.end(); }); c.write('x'.repeat(5000)); await new Promise((r) => c.on('close', r)); port.close(); console.log(t.length);
  // nobody else closed them or put others in their place
  console.log(files.every((f, i) => fs.fstatSync(f).ino === inos[i]));
})();
