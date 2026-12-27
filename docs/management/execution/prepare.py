"""Build a deterministic proposal from the canonical registry. Never publish or assign."""
from collections import Counter, defaultdict
import json, re, hashlib
from pathlib import Path

HOME = Path(__file__).resolve().parent
PM = HOME.parent
ROOT = PM.parents[1]
REG = PM / "PROJECT-STATUS.json"
MANIFEST = PM / "TASK-IMPORT-MANIFEST.json"
ROLES = {"PM":"Project Manager / Technical Lead","D1":"Developer 1","D2":"Developer 2",
         "T1":"Tester 1","T2":"Tester 2","T3":"Tester 3","T4":"Tester 4"}
LANES = {"01":["T1"],"02":["T2"],"03":["D1","T3"],"04":["D2","T4"],None:["PM"]}
NEXT = {"BACKLOG":["READY","BLOCKED"],"READY":["IN PROGRESS","BLOCKED"],
        "IN PROGRESS":["REVIEW","BLOCKED"],"REVIEW":["TESTING","NEEDS FIX","BLOCKED"],
        "TESTING":["VERIFIED","NEEDS FIX","BLOCKED"],"VERIFIED":["DONE","NEEDS FIX","BLOCKED"],
        "DONE":["NEEDS FIX"],"NEEDS FIX":["IN PROGRESS","BLOCKED"],"BLOCKED":["READY"]}
def unique(pairs):
    d=dict(pairs)
    if len(d)!=len(pairs): raise ValueError("duplicate JSON key")
    return d
def read(p):
    return json.loads(Path(p).read_text(encoding="utf-8-sig"),object_pairs_hook=unique)
def encode(x):
    return json.dumps(x,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode()
def checksum(x):
    return hashlib.sha256(encode(x)).hexdigest()
def build(r):
    from graphlib import TopologicalSorter
    d=r["execution"]
    units=d["units"]
    depth={}
    for key in TopologicalSorter({i:t["dependencies"] for i,t in units.items()}).static_order():
        depth[key]=1+max((depth[x] for x in units[key]["dependencies"]),default=0)
    def order(i):
        u=units[i]
        return (u["status"]=="BLOCKED",u["priority"],depth[i],i)
    roles={role:dict(title=name,packages=[k for k,p in d["packages"].items() if role in p["roles"]],
               queue=sorted((i for i,t in units.items() if t["role"]==role),key=order))
           for role,name in ROLES.items()}
    return dict(d,roles=roles,unassignedTests=r["unresolved"]["noDirectTestOwner"],
                criteriaWithoutTask=[i for i in r["unresolved"]["acceptanceWithoutTask"]
                                     if not r["readinessReview"]["familyTrace"]["byCriterion"].get(i)],
                intakeCriteriaWithoutTask=r["unresolved"]["acceptanceWithoutTask"],
                issueKeys=sorted(r["issues"]),gateKeys=sorted(r["blockers"]))
if __name__=="__main__":
    result=build(read(REG))
    if MANIFEST.exists():
        if read(MANIFEST)!=result:raise SystemExit("Manifest drift. Review intent and IDs before refreshing.")
        print("Reproduced",len(result["units"]),"units")
    else:
        with MANIFEST.open("x",encoding="utf-8",newline="\n") as out:
            json.dump(result,out,ensure_ascii=False,indent=1)
            out.write("\n")
