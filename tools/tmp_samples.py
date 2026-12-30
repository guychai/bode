# Where a program spends its time, by the kind of instruction: python3 tmp_samples.py SECONDS_BEFORE SAMPLES BIN ARGS...   (in the folder of the program)
import ctypes, subprocess, os, sys, time, re, collections, bisect
libc = ctypes.CDLL(None, use_errno=True); libc.ptrace.argtypes = [ctypes.c_long] * 4; libc.ptrace.restype = ctypes.c_long
before, want = float(sys.argv[1]), int(sys.argv[2]); log = open('/tmp/samples.log', 'wb')
p = subprocess.Popen(sys.argv[3:], stdout=subprocess.DEVNULL, stderr=log, env={**os.environ, 'BODE_JIT': 'ops'})
time.sleep(before); pid = p.pid; regs = (ctypes.c_ulonglong * 27)(); ips = []
if libc.ptrace(0x4206, pid, 0, 0) != 0: print('no ptrace', ctypes.get_errno()); sys.exit(1)
while len(ips) < want:
    if libc.ptrace(0x4207, pid, 0, 0) != 0: break
    try: _, st = os.waitpid(pid, 0x40000000)
    except ChildProcessError: break
    if os.WIFEXITED(st) or os.WIFSIGNALED(st): break
    if libc.ptrace(12, pid, 0, ctypes.addressof(regs)) != 0: break
    ips.append((log.tell() if False else os.path.getsize('/tmp/samples.log'), regs[16], regs[15] and regs[10])); libc.ptrace(7, pid, 0, 0); time.sleep(0.0009)
maps = []
try:
    for l in open(f'/proc/{pid}/maps'):
        q = l.split()
        if len(q) > 5 and q[5].startswith('/') and 'x' in q[1]: maps.append((int(q[0].split('-')[0], 16), int(q[0].split('-')[1], 16), int(q[2], 16), q[5]))
except FileNotFoundError: pass
try: os.kill(pid, 9)
except ProcessLookupError: pass
# what was at an address at the time: the last piece printed before the sample
starts, shared, cur, off = [], [], None, 0
for raw in open('/tmp/samples.log', 'rb'):
    l = raw.decode('latin1'); off += len(raw)
    m = re.match(r'jit: code (\d+) (\d+) #(\d+)', l)
    if m: cur = [off, int(m[1]), int(m[2]), []]; starts.append(cur); continue
    m = re.match(r'jit: op (\d+) #(\d+) (\S+) (\d+) (\d+) (\S+)', l)
    if m and cur: cur[3].append((int(m[1]), m[6].split('(')[0], f'#{m[2]}@{m[4]}')); continue
    m = re.match(r'jit: shared (\d+) (.*)', l)
    if m: shared.append((int(m[1]), m[2].strip()))
shared.sort(); keys = [s[0] for s in shared]; kinds, places = collections.Counter(), collections.Counter()
low = shared[0][0] if shared else 0; first = min((s[1] for s in starts), default=0)
bypage = collections.defaultdict(list)
for i, s in enumerate(starts):
    for q in range(s[1] >> 12, (s[1] + s[2] >> 12) + 1): bypage[q].append(i)
tables = {}
def name_of(ip):
    for a, b, off, f in maps:
        if a <= ip < b:
            if f not in tables:
                # where in the file a symbol is: by the segments that can be run
                segs = [tuple(int(x, 16) for x in m) for m in re.findall(r'LOAD\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+0x[0-9a-f]+\s+(0x[0-9a-f]+)', subprocess.run(['readelf', '-lW', f], capture_output=True, text=True).stdout)]
                t = []
                for flags in (['nm', f], ['nm', '-D', f]):
                    for l in subprocess.run(flags, capture_output=True, text=True).stdout.split('\n'):
                        q = l.split()
                        if len(q) == 3 and q[1] in 'tTwWiu': t.append((int(q[0], 16), q[2]))
                t.sort(); tables[f] = (segs, [x[0] for x in t], t)
            segs, ks, t = tables[f]; at = ip - a + off
            for o, v, n in segs:
                if o <= at < o + n:
                    k = bisect.bisect_right(ks, at - o + v) - 1
                    return ('' if 'bode' in f else 'libc ') + (re.sub(r'(_[0-9a-f]{20,})?\$[0-9a-f]{32}$', '', t[k][1].split('@')[0]).replace('blood$bode_bode.', '').replace('blood$', '') if k >= 0 else '?')
    return 'nowhere'
native = collections.Counter()
for at, ip, _ in ips:
    hit = None
    for i in reversed(bypage.get(ip >> 12, [])):
        s = starts[i]
        if s[0] <= at and s[1] <= ip < s[1] + s[2]: hit = s; break
    if hit:
        k = bisect.bisect_right([o[0] for o in hit[3]], ip) - 1
        if k < 0: kinds['entry'] += 1
        else: kinds['op ' + hit[3][k][1]] += 1; places[hit[3][k][2] + ' ' + hit[3][k][1]] += 1
    elif shared and low <= ip < first: kinds['shared ' + shared[bisect.bisect_right(keys, ip) - 1][1]] += 1
    else:
        q = name_of(ip); native[q] += 1; kinds['libc' if q.startswith('libc ') else 'nowhere' if q == 'nowhere' else 'bode'] += 1
n = len(ips); print(n, 'samples'); print('  '.join(f'{k} {100 * v / n:.1f}' for k, v in kinds.most_common(45))); print('places:', '  '.join(f'{k} {100 * v / n:.1f}' for k, v in places.most_common(12)))
print('native:', '  '.join(f'{k} {100 * v / n:.1f}' for k, v in native.most_common(60)))
