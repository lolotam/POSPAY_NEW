"""Read-only local documentation audit. Run in the unpublished P04 workspace, without -O."""
from pathlib import Path
from collections import defaultdict
import sys, hashlib, json, os, posixpath, re, subprocess
from urllib.parse import unquote
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[3]
PM = Path(__file__).resolve().parents[1].relative_to(ROOT).as_posix()

def git(*args):
    return subprocess.check_output(['git','--no-optional-locks','-c','core.quotePath=false',*args],cwd=ROOT).decode().strip()

def digest(b):
    return hashlib.sha256(b).hexdigest()

def sig(x):
    return digest(json.dumps(x,sort_keys=True,ensure_ascii=False).encode())

def read(path):
    return (ROOT/path).read_text(encoding='utf-8-sig')

def treelist():
    return {p for p in git('ls-files').splitlines() if (ROOT/p).is_file()} | set(git('ls-files','--others','--exclude-standard').splitlines())

PAT = re.compile(r'(?:\]\(\s*<?|^\s{0,3}\[[^]]+\]:\s*<?|\b(?:href|src)=["\x27])([^\s<>"\x27()]+(?:\([^\s()]*\)[^\s<>"\x27()]*)*)')
def scan(files):
    anchors,edges = defaultdict(set),defaultdict(set)
    lengths,refs,errors = {},[],[]
    directories={str(q.as_posix()) for p in files for q in Path(p).parents}
    for p in sorted(files):
        if not p.lower().endswith(('.md','.mdx')): continue
        lines=read(p).splitlines()
        lengths[p]=len(lines)
        fence=None
        for i,line in enumerate(lines,1):
            m=re.match(r'^ {0,3}(\x60{3,}|~{3,})',line)
            if m:
                if not fence: fence=m[1]
                elif m[1].startswith(fence):fence=None
                continue
            if fence: continue
            anchors[p].update(re.findall(r'<(?:a|span|h\d)\s+(?:id|name)=["\x27]([^"\x27]+)',line))
            if re.match(r'^#{1,6} ',line):
                title=re.sub(r'\[([^\]]*)\]\([^)]*\)',r'\1',line.lstrip('#').strip().lower())
                slug=re.sub(r'[^\w -]','',title).replace(' ','-')
                a,n=slug,0
                while a in anchors[p]:
                    n+=1
                    a=f'{slug}-{n}'
                anchors[p].add(a)
            for link in PAT.findall(re.sub(r'\x60[^\x60]*\x60','',line)):
                if re.match(r'^(?:[A-Za-z][\w+.-]*:|//)',link):continue
                file,_,anchor=link.partition('#')
                dest=unquote(file.split('?')[0])
                dest=posixpath.normpath(posixpath.join(posixpath.dirname(p),dest)).lstrip('/') if dest else p
                refs.append((p,i,dest,unquote(anchor)))
                edges[dest].add(p)
    for p,i,d,a in refs:
        if d not in files and d not in directories:errors.append((p,i,d,'file'))
        elif a and d in lengths and a not in anchors[d]:
            if re.fullmatch(r'L\d+(-L?\d+)?',a) and all(0<int(n)<=lengths[d] for n in re.findall(r'\d+',a)):continue
            errors.append((p,i,d,a))
    seen={'AGENTS.md'}
    while True:
        add={d for d in edges if edges[d]&seen}-seen
        if not add:break
        seen|=add
    print('Markdown',len(lengths),'local targets',len(refs),'broken',len(errors),'unreachable',len(set(lengths)-seen))
    if errors:print(*errors[:20],sep='\n')
    if set(lengths)-seen:print('Unreachable',sorted(set(lengths)-seen)[:8])
    return edges,errors,set(lengths)-seen

def audit():
    assert __debug__
    fs=treelist()
    _,errors,orphans=scan(fs)
    assert not errors and not orphans
    r=json.loads(read(PM+'/PROJECT-STATUS.json'))
    migration=json.loads(read(PM+'/migration.json'))
    assert all(p in fs for p in migration["createdPaths"])
    assert len([p for p in migration["files"] if p.lower().endswith(".md")])==1107
    for path,item in migration["files"].items():
        destination=item["destination"]
        if "--migration-snapshot" in sys.argv and item["disposition"].startswith("KEEP"):
            assert (ROOT/path).is_file() and digest((ROOT/path).read_bytes())==item["originalSHA256"],path
        if path!=destination:
            assert path not in fs,path
            assert destination=="before.zip!/"+path or destination in fs,destination
    for p in fs:
        if p.startswith('.agents/skills/ui-sdk/'):
            assert (ROOT/p).read_bytes()==(ROOT/p.replace('.agents/', '.claude/')).read_bytes()
    for i in ('specify','clarify','plan','tasks','analyze','implement','constitution'):
        assert '.claude/skills/speckit-'+i+'/SKILL.md' in fs
    for n in ('tasks','requirements','acceptanceDefinitions'):
        for i,v in r[n].items():
            assert v["source"] in fs and v["package"] in r["workPackages"]
            assert v["module"] in r["modules"]
    from views import render
    for p,body in render(r).items():assert read(p).strip()==body.strip(),p
    print("Source joins, protected entry points, UI mirrors and derived views OK")
if __name__=="__main__":audit()
