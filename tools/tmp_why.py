# What the interpreter ran, by reason: python3 tmp_why.py LOG
import sys, collections, re
W = {0:'unknown',1:'not hot yet',2:'given up',3:'waits after forgotten',4:'other',5:'realm',6:'jit off',11:'loop, not hot',12:'loop, given up',13:'loop, waits',14:'loop, other',15:'loop, realm',30:'came home',31:'code dropped',32:'step remade',33:'realm of callee',34:'step: no code after it',35:'returned to frame without code',36:'step: other frame',37:'pause',38:'grow',39:'mend'}
R = ['0','type','cold','range','shape','slow','root','hole','8','9']
def why(w): return W[w] if w in W else ('exit first times: ' if w < 50 else 'exit done: ' if w < 60 else 'exit no code made: ') + (R + ['?'] * 90)[w % 10]
sites, exits = [], []
for l in open(sys.argv[1], encoding='latin1'):
    q = l.rstrip('\n').split(' ')
    if q[0] == 'why' and len(q) >= 10:
        try: sites.append((*map(int, q[1:9]), q[9], ' '.join(q[10:])))
        except ValueError: pass
    elif q[0] == 'exit' and q[1].isdigit(): exits.append((int(q[1]), ' '.join(q[2:])))
ops = sum(s[4] for s in sites) or 1; slow = sum(s[5] for s in sites)
print(f'{ops} instructions, {slow} of them slow; {len(sites)} sites')
g = collections.defaultdict(lambda: [0, 0, 0, 0])
for w, p, pc, runs, o, sl, code, n, op, name in sites:
    x = g[why(w)]; x[0] += o; x[1] += sl; x[2] += runs; x[3] += 1
for k, x in sorted(g.items(), key=lambda t: -t[1][0]): print(f'  {100*x[0]/ops:5.1f} %  slow {100*x[1]/slow:5.1f} %  {x[2]:8} times  {x[3]:6} places  {x[0]/max(1,x[2]):7.1f} each  {k}')
print('not hot yet, by calls in the interpreter:')
b = collections.defaultdict(lambda: [0, 0, 0])
for s in sites:
    if s[0] == 1:
        r = s[3]; k = 0 if r == 1 else 1 if r <= 10 else 2 if r <= 50 else 3 if r <= 150 else 4 if r < 299 else 5
        b[k, s[6]][0] += s[4]; b[k, s[6]][1] += 1; b[k, s[6]][2] += r
for (k, c), x in sorted(b.items()): print(f"  {['once','2-10','11-50','51-150','151-298','299 and more'][k]:13} {'later with code' if c else 'never with code'}  {100*x[0]/ops:5.1f} %  {x[1]} functions, {x[2]} calls")
print('most, without the ones not hot yet:')
for s in sorted((s for s in sites if s[0] != 1), key=lambda s: -s[4])[:25]: print(f'  {100*s[4]/ops:5.2f} %  slow {s[5]:7}  {s[3]:6} times  {why(s[0])}  {s[8]} at {s[2]} of {s[7]}, #{s[1]} {s[9]}')
print('most of the ones not hot yet:')
for s in sorted((s for s in sites if s[0] == 1), key=lambda s: -s[4])[:12]: print(f'  {100*s[4]/ops:5.2f} %  slow {s[5]:7}  {s[3]:6} times  code {s[6]}, length {s[7]}, #{s[1]} {s[9]}')
t = sum(e[0] for e in exits); print(t, 'exits:', ', '.join(f'{k} {n}' for n, k in sorted(exits, reverse=True)[:40]))
