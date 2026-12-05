import re, os, sys

EXCLUDE = re.compile(r'/(dist[^/]*|node_modules|\.vite|coverage|build|\.next)/')
NAMES = ['--fg-1','--fg-2','--fg-3']

def gather(root, exts):
    out=[]
    for dp,dn,fn in os.walk(root):
        if EXCLUDE.search(dp+'/'): continue
        for f in fn:
            if os.path.splitext(f)[1] in exts:
                p=os.path.join(dp,f)
                if not EXCLUDE.search(p): out.append(p)
    return sorted(out)

def strip_comments(src, is_css):
    src = re.sub(r'/\*.*?\*/', lambda m: '\n'*m.group(0).count('\n'), src, flags=re.S)
    if not is_css:
        src = re.sub(r'(?m)^\s*//.*$', '', src)
    return src

def matching_paren(s, i):
    """i is index of '('; return index of its match."""
    d=0
    while i < len(s):
        if s[i]=='(': d+=1
        elif s[i]==')':
            d-=1
            if d==0: return i
        i+=1
    return -1

def analyze(files, label):
    decls={n:[] for n in NAMES}
    refs={n:[] for n in NAMES}
    for p in files:
        raw=open(p,encoding='utf-8',errors='replace').read()
        is_css = p.endswith('.css')
        src=strip_comments(raw, is_css)
        lines=src.split('\n')
        # references: var( --fg-N [, fallback] )
        for m in re.finditer(r'var\(\s*(--fg-[123])\b', src):
            name=m.group(1)
            open_i = src.index('(', m.start())
            close_i = matching_paren(src, open_i)
            inner = src[open_i+1:close_i]
            has_fb = ',' in inner
            fb = inner.split(',',1)[1].strip() if has_fb else None
            ln = src[:m.start()].count('\n')+1
            refs[name].append((p, ln, has_fb, fb, lines[ln-1].strip()[:110]))
        # declarations: --fg-N : ... not preceded by 'var('
        for m in re.finditer(r'(--fg-[123])\s*:', src):
            pre = src[max(0,m.start()-6):m.start()]
            if pre.rstrip().endswith('var('): continue
            name=m.group(1)
            ln = src[:m.start()].count('\n')+1
            refs_line = lines[ln-1].strip()[:110]
            decls[name].append((p, ln, refs_line))
    print(f"\n########## {label}  ({len(files)} files scanned)")
    for n in NAMES:
        d,r = decls[n], refs[n]
        nofb = [x for x in r if not x[2]]
        print(f"\n  {n}:  declarations={len(d)}   references={len(r)}   (refs WITHOUT fallback={len(nofb)})")
        for p,ln,txt in d: print(f"     DECL  {p.replace(ROOT,'')}:{ln}   {txt}")
        for p,ln,has,fb,txt in r:
            tag = f"fallback={fb}" if has else "NO FALLBACK"
            print(f"     REF   {p.replace(ROOT,'')}:{ln}   [{tag}]  {txt}")

for ROOT,LABEL in [
  ('/Users/la/Programming/Tovu/apps/admin/src', 'Tovu/apps/admin/src  (READ ONLY)'),
  ('/Users/la/Programming/Zana/apps/admin/src', 'Zana/apps/admin/src  (live consumer of admin-aliases.css)'),
  ('/Users/la/Programming/Jini/packages/tokens/src', '@jini-ai/tokens  src/'),
]:
    analyze(gather(ROOT, {'.css','.ts','.tsx','.html'}), LABEL)
