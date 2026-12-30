# Reads what the counting build prints: python3 tmp_met.py FILE
import re, sys, collections
met, place, counts = collections.defaultdict(collections.Counter), {}, ''
for l in open(sys.argv[1], errors='replace'):
    if l.startswith('met: '): _, p, s, n = l.split(); met[int(p)][int(s)] += int(n)
    elif l.startswith('place: '):
        f = l.split(); place[int(f[1])] = (f[2], ' '.join(f[3:]))
    elif l.startswith('counts: '): counts = l.strip()
print(counts)
tot = sum(sum(c.values()) for c in met.values()) or 1; b = collections.Counter(); bp = collections.Counter(); cover = collections.Counter()
for p, c in met.items():
    n, k = sum(c.values()), len(c); g = '1' if k == 1 else '2-4' if k <= 4 else '5-8' if k <= 8 else '9-16' if k <= 16 else 'more'
    b[g] += n; bp[g] += 1
    top = [x for _, x in c.most_common(8)]
    for q in (1, 2, 4, 8): cover[q] += sum(top[:q])
print('looks at the table noted', tot, 'places', len(met)); print('  shapes met (share of looks, places):', {g: (round(100 * b[g] / tot, 1), bp[g]) for g in ('1', '2-4', '5-8', '9-16', 'more')})
print('  covered by the most common 1, 2, 4, 8 shapes of each place:', {q: round(100 * v / tot, 1) for q, v in cover.items()})
print('  pairs of shape and name', len({(s, place.get(p, ('', ''))) for p, c in met.items() for s in c}), 'dictionaries', round(100 * sum(n for c in met.values() for s, n in c.items() if s >= 0x80000000) / tot, 1), 'no shape', round(100 * sum(n for c in met.values() for s, n in c.items() if s < 0x80000000 and s < 3) / tot, 1))
for p, c in sorted(met.items(), key=lambda x: -sum(x[1].values()))[:12]: print('   ', f'#{p >> 14}@{p & 0x3FFF}', *place.get(p, ()), 'looks', round(100 * sum(c.values()) / tot, 1), '% shapes', len(c), [round(100 * n / sum(c.values())) for _, n in c.most_common(6)])
