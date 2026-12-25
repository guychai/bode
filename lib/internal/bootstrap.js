'use strict';
const s = "quotes \" $dollar ${x} {brace} \\ back \t tab é";
sys.rawDebug(s + '\n' + JSON.stringify(sys.stat(0, '/etc')) + '\n' + sys.readdir('/usr').join() + '\n' + sys.cwd() + ' ' + sys.argv() + '\n');
function Foo() { this.m(); } Foo.prototype.m = function mm() { [1].forEach(() => { null.x; }); };
try { new Foo(); } catch (e) { sys.rawDebug(e.stack + '\n'); }
try { sys.compileFunction('let a = 1;\n  foo bar;', '/x/y.js', 'a1'); } catch (e) { sys.rawDebug(e.stack + '\n'); }
sys.rawDebug(sys.poll([0, 1], 1) + ' ' + sys.hrtime() + ' ' + sys.uname() + '\n');
