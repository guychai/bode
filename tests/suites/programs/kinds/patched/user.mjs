import { readFileSync } from 'node:fs';
import make, { name } from './dep.mjs';
export const all = () => [make(), name, typeof readFileSync(import.meta.filename)];
