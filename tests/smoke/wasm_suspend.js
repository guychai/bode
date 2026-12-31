// An import that may suspend is not called at all where nothing can wait for it: without WebAssembly.promising, or with JavaScript between.
'use strict';
const module_ = new WebAssembly.Module(Buffer.from('AGFzbQEAAAABBgFgAX8BfwIWAgFtBHdhaXQAAAFtB2JldHdlZW4AAAMDAgAABxECBWlubmVyAAIFb3V0ZXIAAwoPAgYAIAAQAAsGACAAEAEL', 'base64'));
let called = 0, give;
const { inner, outer } = new WebAssembly.Instance(module_, { m: {
  wait: new WebAssembly.Suspending((n) => { called++; return give(n); }),
  between: (n) => inner(n),
} }).exports;
const tell = async (what, f) => {
  called = 0;
  try { console.log(what, await f(), called); } catch (e) { console.log(what, String(e), called); }
};
(async () => {
  for (const [name, f] of Object.entries({ value: (n) => n, promise: async (n) => n, rejects: async () => { throw new RangeError('late'); }, throws: () => { throw new RangeError('at once'); } })) {
    give = f;
    await tell(`${name}, called`, () => inner(1));
    await tell(`${name}, promising`, () => WebAssembly.promising(inner)(2));
    await tell(`${name}, JavaScript between`, () => WebAssembly.promising(outer)(3));
  }
})();
