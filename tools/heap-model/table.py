# table.py FILE: the least time of each case over all rounds
import re,sys
R={}
for l in open(sys.argv[1]):
    m=re.match(r'(\w+)\s+h(\S+)\s+v(\S+) s(\S+)\s+live (\S+)\s+old (\S+)\s+y(\S+)\s+(\S+) ns  gc\s+(\S+) ns  longest\s+(\S+) ms  small\s+(\S+) full\s+(\S+)\s+(\S+) MB  visit\s+(\S+) ns',l)
    if not m: print('?',l); continue
    g=m.groups(); k=(g[1],g[2],g[5],g[3],g[6]); d=R.setdefault(k,{}).setdefault(g[0],[1e9,1e9,1e9,0,1e9]); x=[float(g[7]),float(g[8]),float(g[9]),float(g[12]),float(g[13])]
    for i in (0,1,2,4): d[i]=min(d[i],x[i])
    d[3]=max(d[3],x[3])
D=['now','a','slot','slots','full','sticky','stickyn','b','c']
for name,i in (('ns per object',0),('of it collections',1),('longest pause, ms',2),('memory, MB',3),('visit, ns',4)):
    print('\n'+name+'\n%-34s'%'header values old survive% young'+''.join('%9s'%d for d in D))
    for k,v in R.items(): print('%-34s'%' '.join('%6s'%x for x in k)+''.join('%9.1f'%v[d][i] if d in v else '%9s'%'-' for d in D))
