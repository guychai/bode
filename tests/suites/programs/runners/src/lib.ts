import path from 'node:path';
export enum Level { Low = 1, High }
export namespace Shapes { export const sides = (n: number) => `${n} sides`; }
function log(target: any, key: string, d: PropertyDescriptor) { const f = d.value; d.value = function (...a: any[]) { return `${key}:${f.apply(this, a)}`; }; }
export class Thing<T extends object = {}> { constructor(private readonly name: string, public extra?: T) {} @log hello() { return `${this.name} ${path.basename('/a/b.c')}`; } }
export const fail = () => { throw new Error('thrown in lib.ts'); };
