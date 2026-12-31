'use strict';
// realpathSync, statSync for what may be missing, and the working directory: paths, links and errors
const fs=require('fs'),path=require('path'),os=require('os');const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-')));const D=(p)=>path.join(d,p);process.chdir(d);
fs.mkdirSync(D('a/b/c'),{recursive:true});fs.writeFileSync(D('a/b/f'),'');fs.symlinkSync('b',D('a/l'));fs.symlinkSync(D('a/l/c'),D('abs'));fs.symlinkSync('../a/l/../b/f',D('a/up'));fs.symlinkSync('loop2',D('loop1'));fs.symlinkSync('loop1',D('loop2'));fs.symlinkSync('nowhere',D('dead'));fs.mkdirSync(D('ü ß'));fs.mkdirSync(D('..x'));fs.mkdirSync(D('.y'));
const show=(f)=>{try{const r=f();console.log(typeof r==='string'?r.replace(d,'D'):r.toString().replace(d,'D'));}catch(e){console.log(e.code,e.message.replaceAll(d,'D'),e.syscall,(e.path??'').replace?.(d,'D'));}};
for(const p of ['a','a/b/c','a//b///c/','a/b/./c','a/b/../b/c','a/l','a/l/c','a/l/f','abs','a/up','loop1','dead','none','none/x','a/b/f/x','a/b/f/','ü ß','..x','.y','a/l/../b','a/b/c\0','a/b/\ud800'])show(()=>fs.realpathSync(d+'/'+p));
for(const p of ['/','//','/.','/..','','.','relative',5,Buffer.from(d+'/a/l'),require('url').pathToFileURL(d+'/a/l')])show(()=>fs.realpathSync(p)===process.cwd()?'cwd':fs.realpathSync(p));
show(()=>fs.realpathSync(d+'/a/l','buffer'));show(()=>fs.realpathSync(d+'/a/l',{encoding:'hex'}).length>9);show(()=>fs.realpathSync(d+'/a',null));void 0;
const quiet = { throwIfNoEntry: false };
for (const how of ['statSync', 'lstatSync']) for (const p of ['a', 'none', 'a/b/f/x', 'dead', 'loop1', 'a/l']) for (const o of [quiet, { ...quiet, bigint: true }, undefined, {}]) show(() => fs[how](d + '/' + p, o)?.constructor.name ?? 'undefined');
process.chdir(d); show(() => process.cwd()); show(() => path.resolve('x')); show(() => path.relative('a', 'a/b'));
process.chdir('a/l'); show(() => process.cwd()); show(() => process.chdir('none')); show(() => process.cwd());
process.chdir(d); fs.mkdirSync('gone'); process.chdir('gone'); show(() => process.cwd()); fs.rmdirSync(D('gone')); show(() => process.cwd()); show(() => process.chdir('none')); process.chdir(d);
const { Worker } = require('node:worker_threads');
const w = new Worker(`const { parentPort: p } = require('node:worker_threads'); p.on('message', () => p.postMessage(process.cwd()));`, { eval: true });
const ask = () => new Promise((resolve) => { w.once('message', resolve); w.postMessage(0); });
(async () => {
  const say = async () => { const at = await ask(); show(() => at); };
  await say(); process.chdir('a'); await say(); await say(); process.chdir('/'); await say();
  await w.terminate();
  fs.stat(D('none'), quiet, (e, s) => { console.log(e, s); fs.rmSync(d, { recursive: true }); });
})();
