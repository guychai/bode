import { half, Box } from './lib.cts';
import type { Server } from 'node:http';
type Pair<T> = readonly [T, T];
interface Shape<T> { readonly of: T; sides?: number }
declare const nowhere: Server;
const pair = [2, 4] as const satisfies Pair<number>;
abstract class Base<T> implements Shape<T> { of!: T; protected abstract name(): string; static make<U,>(this: new () => U): U { return new this(); } }
class Square extends Base<string> { override of = 'square'; protected name(): string { return this.of; } get shown(): string { return `${this.name()}${(this as Shape<string>).sides ?? '?'}`; } }
const generic = async <T,>(x: T): Promise<T | undefined> => x!;
console.log(half(pair[1]), Square.make().shown, await generic<number>(3), new Box<number>(4).value, typeof nowhere);
try { half('x' as any); } catch (e: unknown) { console.log((e as Error).stack!.split('\n').slice(0, 3).map((l) => l.replace(/\(?(file:\/\/)?\/.*\//, '')).join('|')); }
