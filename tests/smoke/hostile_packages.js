'use strict';
// package.json files that somebody made to do harm, or that are damaged: names of Object.prototype as keys, targets outside the package, nesting without end, values of
// other types, broken bytes. What require() and import make of them: "exports" and "imports" lead to nothing outside the package. Node prints the same.
process.noDeprecation = true;
const fs = require('fs');
const os = require('os');
const path = require('path');

const J = JSON.stringify, deep = (n, leaf) => '{"default":'.repeat(n) + J(leaf) + '}'.repeat(n);

const packages = {
  '__proto__ key':'{"exports":{"__proto__":"./a.js",".":"./b.js"}}','__proto__ cond':'{"exports":{".":{"__proto__":"./a.js","default":"./b.js"}}}','constructor':'{"exports":{"constructor":"./a.js"}}','only proto':'{"exports":{"__proto__":{"default":"./a.js"}}}','sub proto':'{"exports":{"./__proto__":"./a.js","./constructor":"./b.js","./toString":"./a.js"}}',
  'main proto':'{"__proto__":{"main":"./a.js"}}','main obj':'{"main":{"toString":1}}','main arr':'{"main":["./a.js"]}','main out':'{"main":"../../outside.js"}','main abs':J({main:'/etc/passwd'}),'main nul':'{"main":"a\\u0000.js"}','main dir':'{"main":"."}','main dots':'{"main":".."}','main empty':'{"main":""}','main num':'{"main":5}','main long':J({main:'x/'.repeat(5000)+'a.js'}),'main name long':J({main:'x'.repeat(5000)}),
  'exp out':'{"exports":"./../outside.js"}','exp out2':'{"exports":"../outside.js"}','exp enc':'{"exports":"./%2e%2e/outside.js"}','exp enc2':'{"exports":"./x/%2e%2e/%2e%2e/outside.js"}','exp slash':'{"exports":"./a%2fb.js"}','exp back':'{"exports":"./..\\\\outside.js"}','exp nm':'{"exports":"./node_modules/x.js"}','exp NM':'{"exports":"./NODE_MODULES/x.js"}','exp nm enc':'{"exports":"./node%5fmodules/x.js"}','exp abs':'{"exports":"/etc/passwd"}','exp url':'{"exports":"file:///etc/passwd"}','exp data':'{"exports":"data:text/javascript,1"}','exp nul':'{"exports":"./a%00.js"}','exp hash':'{"exports":"./a.js#x"}','exp q':'{"exports":"./a.js?x"}','exp null':'{"exports":null}','exp false':'{"exports":false}','exp num':'{"exports":1}','exp empty':'{"exports":{}}','exp emptys':'{"exports":""}','exp []':'{"exports":[]}','exp [bad,ok]':'{"exports":["bad","./a.js"]}','exp [null]':'{"exports":[null,"./a.js"]}','exp [[]]':'{"exports":[[["./a.js"]]]}','exp nums':'{"exports":{"0":"./a.js","default":"./b.js"}}','exp cond num':'{"exports":{".":{"0":"./a.js"}}}','exp mixed':'{"exports":{".":"./a.js","default":"./b.js"}}','exp star':'{"exports":{"./*":"./*"}}','exp star js':'{"exports":{"./*":"./*.js","./a*":null}}','exp star2':'{"exports":{"./*/*":"./*.js"}}','exp star many':J({exports:{'./*':'./'+'*'.repeat(50)+'.js'}}),'exp star out':'{"exports":{"./*":"./x/../*"}}','exp slash end':'{"exports":{"./":"./"}}','exp dot end':'{"exports":{"./x/":"./"}}',
  'deep 100':`{"exports":${deep(100,'./a.js')}}`,'deep 1000':`{"exports":${deep(1000,'./a.js')}}`,'deep 5000':`{"exports":${deep(5000,'./a.js')}}`,'deep unused':`{"exports":"./a.js","x":${deep(5000,1)}}`,'deep arr':`{"exports":${'['.repeat(3000)}"./a.js"${']'.repeat(3000)}}`,
  'imports':'{"imports":{"#a":"./a.js","#c":"../outside.js","#d":{"__proto__":"./a.js"},"#e/*":"./*.js","#":"./a.js","#/x":"./a.js","#f":"file:///etc/passwd","#g":"#a","#h":null,"#i":["bad:","./a.js"],"b":"./b.js"}}','imports arr':'{"imports":["./a.js"]}','imports proto':'{"imports":{"__proto__":{"#a":"./a.js"}}}',
  'type bad':'{"type":"Module"}','type mod':'{"type":"module"}','type num':'{"type":1}','name num':'{"name":5,"exports":"./a.js"}','not obj':'5','null':'null','array':'[]','str':'"x"','empty':'','bom':'\ufeff{"main":"./a.js"}','nul end':'{"main":"./a.js"}\0','comment':'{/*x*/"main":"./a.js"}','comma':'{"main":"./a.js",}','dup':'{"main":"./b.js","main":"./a.js"}','dup exp':'{"exports":"./b.js","exports":"./a.js"}','cut':'{"main":"./a.js"','bad utf8':Buffer.from('{"main":"./a\xff.js"}','latin1'),'utf16':Buffer.from('{"main":"./a.js"}','utf16le'),'lone':'{"main":"\\ud800.js"}','name self':'{"name":"P","exports":{"./self":"./a.js"}}','bin':'{"bin":"./a.js"}','wide':J({exports:Object.fromEntries([...Array.from({length:20000},(_,i)=>['./k'+i,'./a.js']),['.','./b.js']])}),'wide star':J({exports:Object.fromEntries([...Array.from({length:3000},(_,i)=>['./k'+i+'*','./a.js']),['.','./b.js']])}),
  'name null':'{"name":null}','type null':'{"type":null}','type half':'{"type":"\\ud800"}','exports half':'{"exports":"\\ud800"}','main half':'{"main":"\\ud800"}','bad key':Buffer.from('{"\xff":1}','latin1'),'half in bytes':Buffer.from('{"x":"\xed\xa0\x80"}','latin1'),'U+FFFD itself':'{"x":"\ufffd"}'
};
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bode-packages-'))), inner = path.join(dir, 'node_modules');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, 'outside.js'), 'module.exports = "OUTSIDE"');
fs.writeFileSync(path.join(dir, 'use.js'), 'module.exports = { resolve: (s) => require.resolve(s), require: (s) => require(s), import: async (s) => (await import(s)).default };');
const use = require(path.join(dir, 'use.js')), specifiers = ['#a', '#c', '#d', '#e/a', '#e/../a', '#e/%2e%2e/a', '#', '#/x', '#f', '#h', '#i', 'b', '#__proto__', '#constructor'];
const show = (v) => (typeof v === 'string' ? v : J(v)).replaceAll(dir, 'DIR');
async function tries(work, s) { try { return show(await work(s)); } catch (e) { return e.code ?? e.name; } }

(async () => {
  let n = 0;
  for (const title in packages) {
    const name = `p${n++}`, own = path.join(inner, name);
    fs.mkdirSync(path.join(own, 'node_modules'), { recursive: true });
    for (const [file, text] of [['a.js', '"A"'], ['b.js', '"B"'], ['index.js', '"I"'], ['node_modules/x.js', '"inner"']]) fs.writeFileSync(path.join(own, file), `module.exports = ${text}`);
    fs.writeFileSync(path.join(own, 'own.js'), `module.exports = ${J(specifiers)}.concat('${name}/self').map((s) => { try { return require.resolve(s); } catch (e) { return e.code; } })`);
    fs.writeFileSync(path.join(own, 'package.json'), packages[title]);
    const found = [];
    for (const sub of /imports|self/.test(title) ? ['/own.js'] : ['', '/a', '/a.js', '/__proto__', '/constructor', '/x/', '/../../outside.js', '/k7', '/%2e%2e/p0/a.js']) {
      const at = name + sub, all = [await tries(use.resolve, at), await tries(use.require, at), await tries(use.import, at)];
      found.push(`  ${sub || '.'}: ${all[0] === all[1] && all[1] === all[2] ? all[0] : all.join(' ')}`);
    }
    console.log(`${title}\n${found.join('\n')}`.replaceAll(name, 'P'));
  }
})();
