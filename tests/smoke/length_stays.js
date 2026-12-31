// What strict code and defineProperty say when an array cannot become shorter, as an element cannot be deleted: that of Node.
'use strict';
const t = (name, f) => { let r; try { r = f(); } catch (e) { r = e.name + ': ' + e.message; } console.log(name, r); };
const part = (d = {}) => Object.defineProperty([1, 2, 3, 4], 1, { value: 5, configurable: false, writable: true, enumerable: true, ...d });
t('part', () => { const l = part(); let m; try { l.length = 0; } catch (e) { m = e.message; } return [m, l.length, l.join()].join('|'); });
t('part 2', () => { const l = part(); l.length = 2; return l.length; });
t('sub', () => { class S extends Array {} const s = S.from([1, 2]); Object.seal(s); s.length = 0; });
t('named', () => { const l = Object.assign([1, 2], { x: 1 }); Object.seal(l); l.length = 0; });
t('define', () => Object.defineProperty(Object.seal([1, 2]), 'length', { value: 0 }));
t('define2', () => Object.defineProperty(Object.freeze([1, 2]), 'length', { value: 0 }));
t('reflect', () => Reflect.set(Object.seal([1, 2]), 'length', 0));
t('pop', () => Object.seal([1, 2]).pop()); t('shift', () => Object.seal([1, 2]).shift()); t('splice', () => Object.seal([1, 2]).splice(0, 1)); t('popf', () => Object.freeze([1, 2]).pop());
t('delete', () => { delete Object.seal([1, 2])[0]; }); t('own string', () => { const l = Object.seal([1, 2]); l.length = '0'; });
t('tag', () => { const l = [1]; l[Symbol.toStringTag] = 'T'; Object.seal(l); l.length = 0; });
t('sloppy', () => Function('const l = Object.seal([1, 2]); l.length = 0; return l.length')());
t('hot', () => { let n = 0, m; const l = Object.seal([1, 2]); for (let i = 0; i < 3000; i++) { try { l.length = 0; } catch (e) { m = e.message; n++; } } return n + m; });
t('define all', () => Object.defineProperty(Object.seal([1, 2]), 'length', { value: 0, enumerable: true }));
t('through a proxy', () => { const p = new Proxy(Object.seal([1, 2]), {}); p.length = 0; });
t('longer', () => { const l = Object.seal([1, 2]); l.length = 3; l.length = 2; l.length = 1; });
