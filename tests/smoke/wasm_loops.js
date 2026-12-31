// WebAssembly with loops, bit counting and vectors: machine code and the interpreter, which
// is all there is on processors without BMI2 and LZCNT (tools/cputest.sh), have to give the same. The module, whose source is wasm_loops.wat:
const code = new WebAssembly.Module(Buffer.from(`
AGFzbQEAAAABCgJgAX8AYAF/AX4DBAMAAQEFAwEAAQclBAZtZW1vcnkCAARmaWxsAAAHbnVtYmVycwABB3ZlY3RvcnMAAgqJBAM6AQF/A0AgACAAQQ10cyEAIAAgAEERdnMhACAAIABBBXRzIQAgAS
AANgIAIAFBBGoiAUGAgARJDQALC5ABAwF/An4BfwNAIAFBGGxB+P8DcSkDACEDIAMgAoWnIQQgAkIHiSADe3whAiACIAN5IANCP4OGhSECIAIgAyADeod8IQIgAiAEZyAEIAF4aq18IQIgAiAEIARp
dqyFIQIgAiAEt0SuR+F6FK7XP6Ke/AZ8IQIgAiADup+c/AeFIQIgAUEBaiIBIABJDQALIAILuQICAX8DewNAIAFBBHRB8P8Dcf0ABAAhAiABQdAAbEHw/wNx/QAEACEDIAQgAiAD/QwfHx8fHx8fHx
8fHx8fHx8f/U79Dv3OASEEIAQgAiAD/Q0AEQITBBUGFx8OHQwbChkI/VEhBCAEIAIgA/26Af2uASEEIAQgAv1i/VEhBCAEIAIgA/2CAf2OASEEIAQgAiAD/W8gAiAD/Xn9e/1RIQQgBCACIAP93wH9
zgEhBCAEIAIgA/21ASAB/awB/VEhBCAEIAL9+gEgA/37Af3jAf3nAf1q/fgB/a4BIQQgBCAC/f8B/XT9/QH9USEEIAQgBCAD/dUBIAIgA/0n/VIhBCAEIAT9GwMgAiAE/YUB/WRq/RwBIQQgAUEBai
IBIABJDQALIAT9HQBClfip+pe33puef34gBP0dAXwL`, 'base64'));
const { fill, numbers, vectors } = new WebAssembly.Instance(code).exports;
for (const seed of [1, 0x12345678, -5]) {
  fill(seed);
  for (const n of [1, 2, 17, 1000, 60000]) console.log(seed, n, BigInt.asUintN(64, numbers(n)).toString(16), BigInt.asUintN(64, vectors(n)).toString(16));
}
