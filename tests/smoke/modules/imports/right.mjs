import { ask, askFixed, seen } from './left.mjs';
export let later = 'now';
export const laterFixed = 'fixed';
export function early() { return 'early'; }
export const from = () => [ask(), askFixed(), seen.join()].join();
