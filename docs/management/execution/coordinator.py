"""Single-host reference coordinator. Only synthetic, explicitly initialized fixtures may mutate."""
import os, json, time, tempfile, re
from pathlib import Path
from contextlib import contextmanager
from prepare import NEXT, read, checksum

TTL=60
class Refused(ValueError):
    pass

def require(ok, why):
    if not ok:
        raise Refused(why)

@contextmanager
def mutex(folder):
    # A permanent lock inode guards replacement of the separate JSON state.
    with (folder/"mutex").open("a+b") as f:
        if f.tell()==0:
            f.write(b"0")
            f.flush()
        f.seek(0)
        if os.name=="nt":
            import msvcrt
            msvcrt.locking(f.fileno(),msvcrt.LK_LOCK,1)
        else:
            import fcntl
            fcntl.flock(f,fcntl.LOCK_EX)
        try:
            yield
        finally:
            f.seek(0)
            if os.name=="nt":
                msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)
            else:
                fcntl.flock(f,fcntl.LOCK_UN)

def atomic(folder,state):
    with tempfile.NamedTemporaryFile("w",dir=folder,encoding="utf-8",delete=False) as f:
        json.dump(state,f,ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name,folder/"state.json")

def normalized(p):
    p=p.replace("\\","/").rstrip("/").casefold()
    require(bool(p) and ":" not in p and all(x not in (".","..","") and x==x.rstrip(". ") for x in p.split("/")),"invalid relative path")
    return p

def touches(a,b):
    return a==b or a.startswith(b+"/") or b.startswith(a+"/")

def resources(paths,boundaries,extra=()):
    files={normalized(p) for p in paths}
    keys=set(extra)
    for name,prefixes in boundaries.items():
        if any(touches(p,normalized(q)) for p in files for q in prefixes):
            keys.add(name)
    if any(touches(p,"drizzle") or touches(p,"src/lib/db/schema.ts") or touches(p,"src/lib/db/test-support") for p in files):
        keys.add("DDL and journal")
    return sorted(files),sorted(keys)

def collide(a,b):
    return (bool(set(a["keys"]) & set(b["keys"])) or
            any(touches(x,y) for x in a["paths"] for y in b["paths"]))

def fixture(folder,items,actors,reserved=()):
    folder=Path(folder)
    folder.mkdir(exist_ok=False)
    tasks={}
    for x in items:
        k=x["id"]
        require(k.startswith("MOCK-") and k not in tasks,"synthetic unique IDs only")
        tasks[k]=dict(status="BACKLOG",version=0,lease=None,rounds=0,fixes=0,
                      evidence=[],bugs=[],head=None,author=None,reviewers=[],retained=False,**x)
    atomic(folder,dict(mode="fixture",tasks=tasks,actors=actors,reserved=list(reserved),
                      log=[],seen={},remainingTokens=2000,paused=False))

class Coordinator:
    def __init__(self,folder,actor):
        self.folder=Path(folder)
        self.actor=actor
    def snapshot(self):
        with mutex(self.folder):
            s=read(self.folder/"state.json")
            require(s["mode"]=="fixture" and self.actor in s["actors"],"fixture identity required")
            return s
    def apply(self,event,op,key,now=None,**args):
        now=int(time.time()) if now is None else now
        with mutex(self.folder):
            s=read(self.folder/"state.json")
            require(s["mode"]=="fixture" and self.actor in s["actors"],"identity")
            principal=s["actors"][self.actor]
            role=principal["role"]
            require(key.startswith("MOCK-") and key in s["tasks"] and event,"fixture only")
            fingerprint=checksum([self.actor,op,key,args])
            if event in s["seen"]:
                old=s["seen"][event]
                require(old["hash"]==fingerprint,"duplicate event with changed input")
                return dict(old["receipt"],replayed=True)
            t=s["tasks"][key]
            def pm():require(role=="PM","PM only")
            def lease():
                l=t["lease"]
                require(l and l["actor"]==self.actor and l["epoch"]==args.get("epoch") and now<l["until"],"lease expired or fenced")
            def move(dest):
                require(dest in NEXT[t["status"]],"illegal state transition")
                t["status"]=dest
            def evidence():
                require(isinstance(args.get("evidence"),str) and args["evidence"].strip(),"missing proof")
                t["evidence"].append([op,self.actor,args["evidence"]])
            def head():
                require(t["head"] and t["head"]==args.get("sha"),"candidate changed")
            def satisfied():
                return all(s["tasks"][k]["status"]=="DONE" for k in t["depends"])
            prev=t["status"]
            if op=="ready":
                pm();evidence()
                require(args.get("cleared") is True and satisfied() and not t["lease"],"holds or dependencies")
                require(not any(collide(t,x) for x in s["reserved"]),"protected scope")
                move("READY")
            elif op=="claim":
                require(not s["paused"] and s["remainingTokens"]>0 and not t["lease"],"paused or leased")
                require(role==t["role"] and args.get("version")==t["version"] and satisfied(),"owner, version or upstream")
                require(t["fixes"]<=2 and t["rounds"]<3,"escalation required")
                require(not any(collide(t,x) for x in s["reserved"]),"reservation")
                for x in s["tasks"].values():
                    if x is not t and x["retained"]: require(not collide(t,x),"pending writer")
                    if x["lease"]:
                        require(x["lease"]["actor"]!=self.actor and not collide(t,x),"overlapping claim")
                move("IN PROGRESS")
                t["author"]=self.actor
                t["retained"]=True
                t["lease"]=dict(actor=self.actor,epoch=t["version"]+1,until=now+TTL)
            elif op in ("heartbeat","checkpoint","submit","release"):
                lease()
                if op=="heartbeat":
                    t["lease"]["until"]=now+TTL
                elif op=="checkpoint":
                    evidence()
                    charge=args.get("tokens")
                    require(type(charge)is int and 0<=charge<=s["remainingTokens"],"budget exhausted")
                    s["remainingTokens"]-=charge
                elif op=="submit":
                    evidence()
                    require(re.fullmatch("[0-9a-f]{40}",args.get("sha","")),"exact SHA required")
                    move("REVIEW")
                    t.update(head=args["sha"],pr=args.get("pr"),reviewers=[],lease=None)
                else:
                    evidence();move("BLOCKED");t["lease"]=None
            elif op=="recover":
                pm();evidence()
                require(t["lease"] and t["lease"]["until"]<=now,"not expired")
                move("BLOCKED")
                t["lease"]=None
            elif op=="block":
                pm();evidence()
                require(not t["lease"],"holder must checkpoint and release or PM recover expired claim")
                move("BLOCKED")
            elif op=="review":
                head()
                require(prev=="REVIEW" and role=="REVIEW" and self.actor!=t["author"],"independent reviewer")
                require(principal["family"]!=s["actors"][t["author"]]["family"] and principal["family"] not in t["reviewers"],"family collision")
                evidence()
                t["reviewers"].append(principal["family"])
                require(type(args.get("passReview"))is bool,"review disposition")
                if not args["passReview"]:
                    t["findings"]=True
                if len(t["reviewers"])==2:
                    t["rounds"]+=1
                    if t.pop("findings",False):
                        t["fixes"]+=1;move("NEEDS FIX")
                    else:move("TESTING")
            elif op in ("verify","defect"):
                head()
                require(role==t["verifier"] and self.actor!=t["author"] and principal["family"]!=s["actors"][t["author"]]["family"],"independent verifier")
                evidence()
                if op=="defect":
                    require(prev in ("TESTING","VERIFIED","DONE"),"not a test disposition")
                    bug=args["bug"]
                    require(all(bug.get(k)for k in ("id","task","package","priority","severity","environment","sha","steps","expected","actual","evidence","requirements","developer","regression")),"incomplete bug")
                    require(bug["task"]==key and bug["sha"]==t["head"] and bug["package"]==t["package"],"wrong defect scope")
                    require(not any(b["id"]==bug["id"]for row in s["tasks"].values()for b in row["bugs"]),"duplicate defect")
                    t["bugs"].append(dict(bug,fix=None,retest=None))
                    t["fixes"]+=1;move("NEEDS FIX")
                else:
                    require(prev=="TESTING" and args.get("outcome")=="PASSED","no passing result")
                    for b in t["bugs"]:
                        if not b["retest"]:
                            require(b["sha"]!=t["head"],"unchanged failing revision")
                            b.update(fix=t["head"],retest=args["evidence"])
                    move("VERIFIED")
            elif op=="close":
                pm();head();evidence()
                require(args.get("gates") is True and satisfied() and t["author"]!=self.actor,"open obligations")
                move("DONE")
                t["retained"]=False
            else:raise Refused("unsupported operation")
            t["version"]+=1
            receipt={"key":key,"status":t["status"],"version":t["version"],"lease":t["lease"]}
            s["seen"][event]=dict(hash=fingerprint,receipt=receipt)
            s["log"].append(dict(at=now,event=event,actor=self.actor,op=op,previous=prev,**receipt))
            atomic(self.folder,s)
            return receipt

def run_once(coordinator,event,worker,stop,now=None):
    """One scheduler tick. Caller may supply a synthetic action, never a command."""
    s=coordinator.snapshot()
    actor=coordinator.actor
    if any(x["event"].startswith(event+"-")for x in s["log"]):return "reconcile prior tick"
    if stop() or s["paused"] or not s["remainingTokens"]:return "paused"
    if any(x["lease"] and x["lease"]["actor"]==actor for x in s["tasks"].values()):
        return "inspect checkpoint"
    for k,t in sorted(s["tasks"].items()):
        if t["role"]!=s["actors"][actor]["role"] or t["status"] not in ("READY","NEEDS FIX"):continue
        try:
            a=coordinator.apply(event+"-claim-"+k,"claim",k,now,version=t["version"])
        except Refused:continue
        epoch=a["lease"]["epoch"]
        try:
            if stop():raise Refused("stopping")
            require(not a.get("replayed"),"prior claim")
            result=worker(k,t)
            coordinator.apply(event+"-save","checkpoint",k,now,epoch=epoch,tokens=result["tokens"],evidence=result["checkpoint"])
            if stop():raise Refused("stopping")
            return coordinator.apply(event+"-send","submit",k,now,epoch=epoch,sha=result["sha"],evidence=result["proof"],pr=result.get("pr"))
        except Exception:
            if a.get("replayed"):raise
            coordinator.apply(event+"-park","release",k,now,epoch=epoch,evidence="interrupted, inspect checkpoint")
            raise
    return "no eligible work"

def retry_delay(attempt,retry_after=0):
    if not 0<=attempt<3:raise Refused("park transient failure")
    return max(2**attempt,retry_after)
