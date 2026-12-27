// A look for a name that machine code gives up must not leave the getter that an earlier one found: the next property
// that is absent would then get that getter's value. Run with BODE_JIT=always.
'use strict';
const wide = () => { const o = {}; for (let i = 0; i < 49; i++) o['k' + i] = i; return o; };
class A { name = 'own'; get got() { return 'got' + this.name; } }
class B extends A { get got() { return super.got + 1; } }
class C extends B { both() { return super.got; } }
const u = new C();
// an accessor of an object without a shape is one that machine code finds, but leaves to the interpreter
const plain = wide(); Object.defineProperty(plain, 'acc', { get() { return 'acc' + this.k1; }, configurable: true, enumerable: true }); delete plain.k7;
function f() {
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 4; j++) {
      const w = wide(); delete w.k32;
      if (w.k32 !== undefined) throw new Error('absent: ' + w.k32);
      if (plain.acc !== 'acc1') throw new Error('accessor: ' + plain.acc);
      w.k32 = j;
    }
    for (let j = 0; j < 40; j++) if (u.both() !== 'gotown1') throw new Error('super: ' + u.both());
  }
}
for (let r = 0; r < 20; r++) f();
console.log('ok');
