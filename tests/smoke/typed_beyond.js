// What is said when something creates a property of a typed array behind its end: another text than that of Object.defineProperty.
const t = (n, f) => { try { console.log(n, String(f())); } catch (e) { console.log(n, e.name + ': ' + e.message); } };
class S extends Array { static get [Symbol.species]() { return function () { return new Uint8Array(1); }; } }
const s = S.of(1, 2, 3), U = function () { return new Uint8Array(1); }, B = class extends Uint8Array { 1 = 5; }, F = class extends Uint8Array { '1.5' = 5; }, Z = class extends Uint8Array { ['-0'] = 5; };
for (let i = 0; i < 300; i++) { try { new B(i & 1); } catch {} }
t('field', () => new B()); t('field that is there', () => new B(2)); t('fraction', () => new F(2)); t('minus zero', () => new Z(2));
t('map', () => s.map((x) => x)); t('filter', () => s.filter(() => 1)); t('slice', () => s.slice()); t('splice', () => S.of(1, 2, 3).splice(0)); t('concat', () => s.concat([4])); t('flat', () => s.flat());
t('from', () => Array.from.call(U, [1, 2])); t('from a list', () => Array.from.call(U, { length: 2 })); t('of', () => Array.of.call(U, 1, 2));
t('Reflect', () => Reflect.defineProperty(new Uint8Array(1), '1', { value: 1 }));
t('defineProperty', () => Object.defineProperty(new Uint8Array(1), '1', { value: 1 })); t('defineProperties', () => Object.defineProperties(new Uint8Array(1), { 1: { value: 1 } }));
