import re,html,sys,json
def parse(path):
    t=re.sub(r'<[^>]*>','',open(path).read()); t=html.unescape(t)
    rows=[]; on=False
    for ln in t.splitlines():
        if 'PRES   HGHT' in ln: on=True; continue
        if not on: continue
        f=ln.split()
        if len(f)>=3:
            try: p,h,T=float(f[0]),float(f[1]),float(f[2])
            except ValueError: 
                if rows: break
                continue
            rows.append((p,h,T))
        elif rows and ln.strip()=='' : pass
    return rows
if __name__=='__main__':
    for p in sys.argv[1:]:
        r=parse(p); print(p.split('/')[-1], len(r), 'surf', r[0], 'top', r[-1])
