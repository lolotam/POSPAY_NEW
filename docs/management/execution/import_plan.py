"""Offline create/reuse planner and canonical scope capture (INF-01).

An export must include closed and archived items. ``proposals`` keeps the
published API: exactly one deterministic create/reuse plan per manifest unit,
with the marker, execution-ID and identity dedup protections unchanged.
``canonical`` proves the readinessReview round-trip inside the importer: all
40 PM pointers in PROJECT-STATUS.json readinessReview.pmSources, the 27 issue
corrections with their canonical gate scopes and acceptance, the 10 release
gates with their exit clauses and the three package investigations
(AI-ASSESS, PERF-ASSESS, PROV-ASSESS) must resolve exactly; any drift raises
ValueError before a plan is emitted. No network, no writes.

Interfaces for independent tests (pure functions, no I/O except in __main__):
    identity_of(unit) -> str
        sha256 over [id, originalTaskIds, packageId, taskType]; the durable
        identity digest used for dedup and drift detection.
    canonical(registry, data) -> dict
        registry = PROJECT-STATUS.json payload, data = manifest payload.
        Returns {"pointers": {40 execution IDs -> kind/gates/issue/gate/
        acceptance}, "gates": {10 gate IDs -> exit/reason/pointers},
        "issues": {27 issue keys -> correction/gates}, "assessments":
        {3 evidence unit IDs -> needed clause}, "gateSets": {scope tuple ->
        pointer IDs}}. Raises ValueError on any pointer, acceptance, gate
        scope, exit clause, investigation clause or size drift.
    proposals(data, snapshot, registry=None) -> list[dict]
        One plan per manifest unit (same length as data["units"]). Raises
        ValueError on: incomplete inventory or uncertain write
        (snapshot.complete is True and pending == [] required), missing or
        duplicate node, malformed marker identity, lost marker, ambiguous
        execution ID, identity drift, and -- when registry is given --
        canonical drift (via ``canonical``). Plan dict: action REUSE|PROPOSE,
        node, executionId, identity, title "[P4/<id>] ...", body = marker +
        Scope/Gates/Original IDs/Issue/Acceptance/Identity lines, fields per
        board.json (Gate now carries the canonical gate scope: gateId or the
        releaseGates scope), labels, blockedBy.
"""
from prepare import read, MANIFEST, REG, checksum
from pathlib import Path
import argparse, re
TAG=re.compile(r"<!-- pospay-unit:([A-Za-z0-9-]+) -->")

def identity_of(t):
    return checksum([t["id"],t["originalTaskIds"],t["packageId"],t["taskType"]])

def canonical(r,data):
    """Resolve every readinessReview.pmSources pointer against the manifest."""
    units=data["units"];review=r["readinessReview"]
    pointers={}
    for key,pointer in review["pmSources"].items():
        target=r
        try:
            for bit in pointer["condition"].strip("/").split("/"):
                target=target[bit]
        except (KeyError,TypeError,AttributeError,IndexError) as exc:
            raise ValueError("canonical pointer drift "+key) from exc
        u=units.get(key)
        if u is None or u["acceptance"]!=target:raise ValueError("canonical pointer drift "+key)
        pointers[key]=dict(kind=u["taskType"],gates=list(u["releaseGates"]),
                           issue=u["issueId"],gate=u["gateId"],acceptance=target)
    gates={}
    for gid,b in r["blockers"].items():
        u=units.get("PM-"+gid)
        if u is None or u["gateId"]!=gid or u["acceptance"]!=b["exit"]:
            raise ValueError("gate exit drift PM-"+gid)
        gates[gid]=dict(exit=b["exit"],reason=b.get("reason"),
                        pointers=sorted(k for k,v in pointers.items() if gid in v["gates"]))
    issues={}
    for key,issue in r["issues"].items():
        u=units.get("PM-"+key)
        if u is None:raise ValueError("missing issue unit PM-"+key)
        if u["acceptance"]!=issue["correctionAndAcceptance"]:raise ValueError("issue acceptance drift PM-"+key)
        if u["releaseGates"]!=issue["releaseDependencies"]:raise ValueError("issue gate scope drift PM-"+key)
        issues[key]=dict(correction=issue["correctionAndAcceptance"],gates=list(u["releaseGates"]))
    assessments={k:v["acceptance"] for k,v in pointers.items() if v["kind"]=="evidence"}
    for k,a in assessments.items():
        pkg=units[k]["packageId"]
        if a!=r["unresolved"]["packages"].get(pkg,{}).get("needed"):
            raise ValueError("investigation drift "+k)
    if len(pointers)!=40 or len(issues)!=27 or len(gates)!=10 or len(assessments)!=3:
        raise ValueError("canonical scope size drift")
    sets={}
    for k,v in pointers.items():sets.setdefault(tuple(v["gates"]),[]).append(k)
    gateSets={" + ".join(k)or "(no gate)":sorted(v)for k,v in sorted(sets.items())}
    return dict(pointers=pointers,gates=gates,issues=issues,
                assessments=assessments,gateSets=gateSets)

def gate_scope(t):
    """Canonical gate scope: the gate itself, else the release gate scope."""
    return t["gateId"] or (", ".join(t["releaseGates"]) or None)

def proposals(data,snapshot,registry=None):
    if registry is not None:canonical(registry,data)
    if snapshot.get("complete") is not True or snapshot.get("pending")!=[]:
        raise ValueError("incomplete inventory or uncertain write")
    seen={}
    nodes=set()
    for card in snapshot["items"]:
        body=card["body"]
        tags=TAG.findall(body)
        title=card.get("title","").strip()
        match=re.match(r"^\[P4/([^\]]+)\]",title,re.I)
        if not card.get("node") or card["node"] in nodes:
            raise ValueError("missing or duplicate node")
        nodes.add(card["node"])
        if body.lower().count("pospay-unit:")!=len(tags) or (title.lower().startswith("[p4/") and not match):
            raise ValueError("malformed identity")
        key=card.get("executionId")
        if not tags and not key:
            if match or card.get("identity"):
                raise ValueError("lost marker")
            continue
        if len(tags)!=1 or key!=tags[0] or key in seen or (match and match[1]!=key) or key not in data["units"]:
            raise ValueError("ambiguous identity")
        seen[key]=card
    result=[]
    for key,t in data["units"].items():
        if key!=t["id"] or t["marker"]!="<!-- pospay-unit:"+key+" -->":raise ValueError("key mismatch")
        identity=identity_of(t)
        prior=seen.get(key)
        if prior and prior["identity"]!=identity:raise ValueError("identity drift "+key)
        body=t["marker"]+"\nScope "+t["context"]
        if t["releaseGates"]:body+="\nGates "+", ".join(t["releaseGates"])
        body+="\nOriginal IDs "+", ".join(t["originalTaskIds"])
        if t["issueId"]:body+="\nIssue "+t["issueId"]
        body+="\nAcceptance "+t["acceptance"]+"\nIdentity "+identity+\
              "\nEvidence and authority per docs/management/DELIVERY.md. State requires PM reconciliation."
        result.append(dict(action="REUSE" if prior else "PROPOSE",node=prior["node"] if prior else None,
            executionId=key,identity=identity,title="[P4/"+key+"] "+t["objective"].replace("\n"," ")[:150],
            body=body,
            fields={"Execution ID":key,"Role":t["role"],"Status":t["status"],"Priority":t["priority"],
                    "Module":t["moduleId"],"Package":t["packageId"],"Kind":t["taskType"],"Severity":t["severity"],
                    "Gate":gate_scope(t),"Dependencies":", ".join(t["dependencies"])},
            labels=["phase04","role-"+t["role"],"kind-"+t["taskType"]],blockedBy=t["dependencies"]))
    return result

def canonical_plans(data,snapshot,registry):
    """The actual offline import scope: proposals restricted to the 40 PM pointers."""
    scope=canonical(registry,data)
    plans={p["executionId"]:p for p in proposals(data,snapshot,registry)}
    missing=[k for k in scope["pointers"] if k not in plans]
    if missing:raise ValueError("proposal coverage gap "+", ".join(missing))
    return [plans[k] for k in sorted(scope["pointers"])]

if __name__=="__main__":
    import json
    parser=argparse.ArgumentParser()
    parser.add_argument("snapshot",type=Path)
    parser.add_argument("--pm-only", action="store_true", help="restrict preview to 40 PM pointers")
    args=parser.parse_args()
    registry=read(REG)
    planner = canonical_plans if args.pm_only else proposals
    for plan in planner(read(MANIFEST),read(args.snapshot),registry):
        print(json.dumps(plan,ensure_ascii=False))
