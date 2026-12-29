// Asks for a binding of right.mjs before that has its value.
import { later, laterFixed, early } from './right.mjs';
export const ask = () => { try { return later; } catch (e) { return e.name; } };
export const askFixed = () => { try { return laterFixed; } catch (e) { return e.name; } };
export const seen = [];
for (let i = 0; i < 3000; i++) { seen[0] = ask(); seen[1] = askFixed(); seen[2] = early(); }
