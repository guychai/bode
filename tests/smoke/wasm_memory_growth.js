// Memories and buffers that grow take memory of the machine only where they are written to, and what is new is zero, also where other bytes were before.
'use strict';
const rss = () => process.memoryUsage.rss() / 1048576, last = (b) => new Uint8Array(b)[b.byteLength - 1];
const told = (name, f) => { const from = rss(), said = f(); const took = rss() - from; console.log(`${name}: ${said}`, took < 100 ? 'and next to no memory' : `and ${took.toFixed(0)} MB`); };
const { Memory, Module, Instance } = WebAssembly;
told('a memory', () => { const m = new Memory({ initial: 1 }); new Uint8Array(m.buffer).fill(7); return [m.grow(3000), m.grow(3000), m.grow(20), m.grow(6000), m.buffer.byteLength, new Uint8Array(m.buffer)[65535], new Uint8Array(m.buffer)[65536], last(m.buffer)]; });
told('one with a limit', () => { const m = new Memory({ initial: 1, maximum: 9000 }); return [m.grow(5000), m.grow(3999), m.buffer.byteLength, last(m.buffer)].join() + (() => { try { m.grow(1); } catch (e) { return ` ${e.name}`; } })(); });
told('a shared one', () => { const m = new Memory({ initial: 1, maximum: 9000, shared: true }); return [m.grow(5000), m.buffer.byteLength, last(m.buffer)]; });
told('without its buffer', () => {
  // (module (memory (export "m") 1) (func (export "g") (param i32) (result i32) local.get 0 memory.grow))
  const e = new Instance(new Module(Buffer.from('0061736d0100000001060160017f017f030201000503010001070902016d020001670000' + '0a08010600200040000b', 'hex'))).exports;
  return [e.g(4000), e.g(4000), e.g(1), e.g(60000), e.m.buffer.byteLength];
});
told('a buffer', () => { const b = new ArrayBuffer(10, { maxByteLength: 6e8 }); b.resize(3e8); b.resize(6e8); return [b.byteLength, last(b)]; });
told('bytes that were there before', () => {
  const b = new ArrayBuffer(8e6, { maxByteLength: 8e6 }), u = new Uint8Array(b); let other = 0;
  u.fill(9); b.resize(1234567); b.resize(8e6);
  for (let i = 0; i < u.length; i++) if (u[i] !== (i < 1234567 ? 9 : 0)) other++;
  return other;
});
