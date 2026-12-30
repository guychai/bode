// Files that are no programs, and texts for vm.compileFunction: the errors speak of the text itself, never of what it is wrapped in.
const fs=require('fs'), path=require('path'), vm=require('vm'), folder=fs.mkdtempSync(path.join(require('os').tmpdir(), 'broken-'));
for (const s of ['if (a) {','(','[1,','/*','`a','"a','a +','}','a }','} {','a\n}','#!x\n}','-->x','/**/ --> x','{ -->x\n}','<!-- x','if (1)','class A {','x = {','for (;;)','return } {', 'await 1','import a from "b"','\n\n  a b','new.target; super()', 'a =>','function f(']) {
 const f=path.join(folder,'brk.js'); fs.writeFileSync(f,s); delete require.cache[f]; try { require(f); console.log(JSON.stringify(s),'ok') } catch(e){ console.log(JSON.stringify(s), JSON.stringify(e.stack.split('\n    at')[0].replaceAll(folder,'').replaceAll(__dirname,''))) }
 try { vm.compileFunction(s,[],{contextExtensions:[{a:1}],filename:'F'}); console.log('  ok') } catch(e){ console.log('  ', JSON.stringify(e.stack.split('\n    at')[0])) } }
fs.rmSync(folder, { recursive: true });
// a body that ends in a string, and a function without a name that is what a module gives
console.log(vm.compileFunction('return "a" + "b"')(), vm.compileFunction("'x'")(), new Function('return `t`')());
import('data:text/javascript,export default function() { return 5 }').then((m) => console.log(m.default(), m.default.name));
