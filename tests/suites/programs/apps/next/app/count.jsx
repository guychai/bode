'use client';
import { useState } from 'react';
export default function Count({ from }) { const [n, set] = useState(from); return <button onClick={() => set(n + 1)}>{n}</button>; }
