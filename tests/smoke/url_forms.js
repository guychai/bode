'use strict';
// Forms with escapes that are wrong, and Windows' reserved names without a colon.
const path = require('path');
const codes = (text) => [...text].map((c) => c.codePointAt(0).toString(16)).join(' ');
const show = (params) => [...params].map((pair) => pair.map(codes).join('=')).join('&');
for (const s of ['%E9é', 'é%E9', '%41é', '%41%zzŁ', '%zzŁ', '%zz%41Ł=%E9', 'a%E9=é', '%C3%A9é', '%C3é', '%ff%F0%9F', '+é%', '%', '%4', 'é+%41', '%f0%9f%98%80é',
  '%41\ud800', '\ud800%41%ff', '%ff😀', '%EF%BB%BFa', 'a+b=%2B&c%26=%3D', '%2', '%4Ł%zz', '%4x%41Ł']) {
  console.log(JSON.stringify(s), show(new URLSearchParams(s)), '|', show(new URL(`http://a/?${s}`).searchParams));
}
for (const name of ['CON\\', 'nul/', 'COM1\\', 'CON', 'CONx', 'com\u00b9/', 'aux\\b', 'a\\CON\\', 'CON:', 'LPT9:a', 'con.', 'PRN\\.', '\\CON\\', '.\\CON\\']) {
  console.log(JSON.stringify(name), JSON.stringify(path.win32.normalize(name)), JSON.stringify(path.win32.join(name, '')), JSON.stringify(path.win32.join(name, '..', 'x')));
}
for (const name of ['/..', '/../', '//..', '/..//', '..', 'a/..', '/...', '/..a', '/a..', '/.']) console.log(JSON.stringify(name), JSON.stringify(path.posix.parse(name)), JSON.stringify(path.win32.parse(name)));
