import { Suspense } from 'react';
import Count from './count';
async function Late() { await new Promise((r) => setTimeout(r, 5)); return <b>late</b>; }
export default async function Page() { return <main><h1>hello</h1><Count from={3} /><Suspense fallback="wait"><Late /></Suspense></main>; }
