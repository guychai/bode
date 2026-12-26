const ts=require('typescript');const src='enum E{A=1,B}\nabstract class C<T>{constructor(private x:T,public y?:number){} get v():T{return this.x}}\nexport const f=async(a:number,...r:string[])=>{for await(const q of g(a))console.log(q)};declare function g(n:number):AsyncIterable<number>;let z:string=1;';
const o=ts.transpileModule(src,{compilerOptions:{target:'ES5',module:'commonjs',lib:['es2020']}});console.log(o.outputText);
const host=ts.createCompilerHost({});const g=host.getSourceFile;host.getSourceFile=(n,...a)=>n==='x.ts'?ts.createSourceFile(n,src,99):g.call(host,n,...a);
const p=ts.createProgram(['x.ts'],{noEmit:true,target:99,strict:true,types:[]},host);console.log(ts.getPreEmitDiagnostics(p).map(d=>d.code+' '+ts.flattenDiagnosticMessageText(d.messageText,'\n')).join('\n'));
