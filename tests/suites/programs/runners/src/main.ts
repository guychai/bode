import { Level, Shapes, Thing, fail } from './lib';
import type { Server } from 'node:http';
const s: Server | undefined = undefined as any;
console.log(Level[2], Shapes.sides(4), new Thing('thing', { a: 1 }).hello(), s?.listening ?? 'none', process.argv.slice(2));
if (process.argv.includes('fail')) try { fail(); } catch (e: any) { console.log(e.stack.split('\n').slice(0, 3).map((l: string) => l.replace(/\(?(file:\/\/)?\/.*\//, '')).join('|')); }
