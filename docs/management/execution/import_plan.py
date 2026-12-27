"""Offline create/reuse planner. An export must include closed and archived items."""
from prepare import read, MANIFEST, checksum
from pathlib import Path
import argparse, re
TAG=re.compile(r"<!-- pospay-unit:([A-Za-z0-9-]+) -->")

def proposals(data,snapshot):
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
        identity=checksum([key,t["originalTaskIds"],t["packageId"],t["taskType"]])
        prior=seen.get(key)
        if prior and prior["identity"]!=identity:raise ValueError("identity drift "+key)
        result.append(dict(action="REUSE" if prior else "PROPOSE",node=prior["node"] if prior else None,
            executionId=key,identity=identity,title="[P4/"+key+"] "+t["objective"].replace("\n"," ")[:150],
            body=t["marker"]+"\nScope "+t["context"]+"\nOriginal IDs "+", ".join(t["originalTaskIds"])+
                 "\nAcceptance "+t["acceptance"]+"\nEvidence and authority per docs/management/DELIVERY.md. State requires PM reconciliation.",
            fields={"Execution ID":key,"Role":t["role"],"Status":t["status"],"Priority":t["priority"],
                    "Module":t["moduleId"],"Package":t["packageId"],"Kind":t["taskType"],"Severity":t["severity"],
                    "Gate":t["gateId"],"Dependencies":", ".join(t["dependencies"])},
            labels=["phase04","role-"+t["role"],"kind-"+t["taskType"]],blockedBy=t["dependencies"]))
    return result

if __name__=="__main__":
    import json
    parser=argparse.ArgumentParser()
    parser.add_argument("snapshot",type=Path)
    args=parser.parse_args()
    for plan in proposals(read(MANIFEST),read(args.snapshot)):
        print(json.dumps(plan,ensure_ascii=False))
