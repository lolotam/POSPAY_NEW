"""Unregistered local stdio MCP reader. Explicit fixture mode accepts synthetic events only."""
import argparse, json, sys
from pathlib import Path
from prepare import MANIFEST, REG, ROLES, ROOT, read
from coordinator import Coordinator, Refused, require

def schema(props,required=()):
    return {"type":"object","properties":props,"required":list(required),"additionalProperties":False}
TEXT={"type":"string"}
def catalog(write=False):
    names={"assigned_tasks":("Read a role queue page",schema({"offset":{"type":"integer","minimum":0}})),
           "task_context":("Get exact clauses and relevant paths for one unit",schema({"id":TEXT},["id"])),
           "next_eligible":("Find an eligible READY item without claiming",schema({}))}
    if write:
        for name in ("ready","claim","heartbeat","checkpoint","submit","review","verify","defect","release","recover","block","close"):
            names[name]=("Simulation only. "+name,schema({"id":TEXT,"event":TEXT,"args":{"type":"object"}},["id","event","args"]))
    return [{"name":k,"description":d,"inputSchema":s} for k,(d,s)in names.items()]

def context(data,r,key):
    row=data["units"][key]
    k=row["packageId"]
    w=r["workPackages"][k]
    fields=("original","source","lines","status","flags","assessment","remaining","requirementIds","acceptanceIds","evidence","testEvidence")
    review=r["readinessReview"]
    def clauses(ids,registry):
        result={}
        for i in ids:
            x=r[registry][i]
            result[i]={p:x.get(p) for p in ("source","lines","original","status","assessment","remaining","testEvidence")}
            result[i]["readRange"]=review["requirementReadRanges"].get(i,x["lines"])
            result[i]["alsoRead"]=review["excerptChecks"].get(i,[])
        return result
    extra={i:review["additionalRequirements"].get(i) or review["taskAmendments"].get(i)
           or r["requirements"].get(i) or r["acceptanceDefinitions"].get(i) for i in row["extraSources"]}
    paths=["AGENTS.md","docs/management/roles/"+row["role"]+".md",row["context"],row["review"],row["definitionOfDone"].split("#")[0],row["handoff"],"docs/management/COORDINATION.md","docs/engineering/TESTING.md"]
    for spec in row["specificationIds"]:
        paths.extend(r["specifications"][spec][f] for f in ("spec","plan","taskFile") if r["specifications"][spec][f])
    if w["tables"] or w["endpoints"] or w["paths"]:paths+=["docs/engineering/ARCHITECTURE.md","docs/engineering/BUSINESS-INVARIANTS.md"]
    if w["pages"]:paths.append("docs/engineering/FRONTEND.md")
    if row["taskType"]=="infrastructure":
        paths=["AGENTS.md","docs/management/roles/PM.md","docs/management/TEAM.md","docs/management/AUTOMATION.md",
               "docs/management/DELIVERY.md",row["review"],row["context"]]
    paths.extend([".specify/memory/constitution.md","docs/pospay/PIPELINE.md","docs/PROJECT.md"])
    leads=set(row.get("unassignedPaths",[]))
    for task in row["originalTaskIds"]:
        leads.update(x.split(":")[0] for x in r["tasks"][task]["testEvidence"] if isinstance(x,str))
    for clause in row["requirementIds"]:
        leads.update(x.split(":")[0] for x in r["requirements"][clause]["testEvidence"] if isinstance(x,str))
    return dict(unit=row,reviewIndex=review["reviewIndex"],
        familyTrace={i:review["familyTrace"]["byTask"][i] for i in row["originalTaskIds"] if i in review["familyTrace"]["byTask"]},
        sourceTaskLinks={t:review["sourceTaskLinks"][t] for t in row["originalTaskIds"] if t in review["sourceTaskLinks"]},
        sourceChecks=r["modules"][row["moduleId"]]["planningReview"],
        reportedReservations={a:r["activeWork"][a] for a in data["packages"][k]["reservations"]},
        testLeads={p:r["testFiles"][p] for p in sorted(leads) if p in r["testFiles"]},
        priorFlags={i:review["intakeFlags"][i] for i in row["previousIds"]},
        issue=r["issues"].get(row["issueId"]),gate=r["blockers"].get(row["gateId"]),
        investigation=r["unresolved"]["packages"].get(k),extra=extra,
        directRequirements=clauses(row["requirementIds"],"requirements"),directCriteria=clauses(row["criterionIds"],"acceptanceDefinitions"),
        decisions={i:r["decisions"][i] for i in w["decisionIds"]},boundaries={i:r["sharedBoundaries"][i] for i in row["sharedBoundaries"]},
        package={p:w[p] for p in ("implementation","acceptance","riskNotes","sourcePaths","untraced","verificationNeeded","testPaths","decisionIds","blockedNow")},
        scope=data["packages"][k],tasks={i:{p:r["tasks"][i].get(p)for p in fields}for i in row["originalTaskIds"]},
        readFirst=list(dict.fromkeys(paths)))
class Bridge:
    def __init__(self,role,fixture=None):
        self.role=role
        self.fixture=fixture
        if fixture:
            require(fixture.snapshot()["actors"][fixture.actor]["role"]==role,"fixture identity mismatch")
        else:
            require(role in ROLES,"unknown role")
            from prepare import build
            self.reg=read(REG)
            self.data=build(self.reg)
    def call(self,name,args):
        methods={t["name"]:t["inputSchema"]for t in catalog(bool(self.fixture))}
        require(name in methods,"read only or unknown tool")
        spec=methods[name]
        require(set(spec["required"])<=set(args)<=set(spec["properties"]),"incorrect arguments")
        if self.fixture:
            units=self.fixture.snapshot()["tasks"]
            if name not in ("assigned_tasks","task_context","next_eligible"):
                return self.fixture.apply(args["event"],name,args["id"],**args["args"])
            keys=[k for k,t in units.items()if self.role in (t["role"],t["verifier"],"PM","REVIEW")]
        else:
            units=self.data["units"]
            keys=self.data["roles"][self.role]["queue"]
        if name=="assigned_tasks":
            offset=args.get("offset",0)
            require(type(offset)is int and offset>=0,"offset")
            return [{"id":k,"status":units[k]["status"],"title":units[k].get("objective")} for k in keys[offset:offset+20]]
        if name=="next_eligible":
            if not self.fixture:return {"id":None}
            for k in keys:
                t=units[k]
                if t["role"]==self.role and t["status"]=="READY" and not t.get("blockers") and all(units[j]["status"]=="DONE"for j in t.get("dependencies",t.get("depends",[]))):
                    return {"id":k}
            return {"id":None}
        k=args["id"]
        require(k in keys,"outside role queue")
        return units[k]if self.fixture else context(self.data,self.reg,k)

def stdio(bridge):
    initialized=False
    for line in sys.stdin:
        rid=None
        try:
            msg=json.loads(line)
            if "id" not in msg:continue
            rid=msg["id"]
            name=msg["method"]
            p=msg.get("params",{})
            if name=="initialize":
                initialized=True
                result=dict(protocolVersion="2025-06-18",capabilities={"tools":{"listChanged":False}},serverInfo={"name":"pospay-local-preparation","version":"4.1"})
            elif name=="ping":result={}
            elif initialized and name=="tools/list":result={"tools":catalog(bool(bridge.fixture))}
            elif initialized and name=="tools/call":
                payload=bridge.call(p["name"],p.get("arguments",{}))
                result={"content":[{"type":"text","text":json.dumps(payload,ensure_ascii=False)}]}
            else:raise Refused("unknown method or missing initialization")
            reply={"jsonrpc":"2.0","id":rid,"result":result}
        except (KeyError,TypeError,ValueError,AttributeError):
            reply={"jsonrpc":"2.0","id":rid,"error":{"code":-32602,"message":"Refused by local scope or invalid request"}}
        print(json.dumps(reply,ensure_ascii=False),flush=True)
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--role",required=True,choices=ROLES)
    a=parser.parse_args()
    stdio(Bridge(a.role))
