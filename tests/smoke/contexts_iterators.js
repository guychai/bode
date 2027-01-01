'use strict';
// To make a context asks nothing of the program's own iterators, which it may have changed.
const vm = require('node:vm');
const listed = Object.getPrototypeOf([][Symbol.iterator]());
let told = 0;
listed.return = function () { told++; return {}; };
vm.createContext({});
vm.runInNewContext('1');
delete listed.return;
console.log('told:', told);
