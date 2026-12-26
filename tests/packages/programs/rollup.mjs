import {rollup} from 'rollup';import {minify} from 'terser';
const files={a:"import {x} from 'b';import * as n from 'c';console.log(x,n.q);export default class K{}",b:'export const x=1,y=2;',c:'export const q=5;export let z=()=>q'};
const b=await rollup({input:'a',plugins:[{name:'v',resolveId:i=>i in files?i:null,load:i=>files[i]}]});for(const format of ['es','cjs','umd'])console.log((await b.generate({format,name:'N'})).output[0].code);
console.log((await minify('function foo(longName,b){var unused=1;if(longName){return b+longName}else{return b-longName}} console.log(foo(1,2))',{toplevel:true,sourceMap:true})));
