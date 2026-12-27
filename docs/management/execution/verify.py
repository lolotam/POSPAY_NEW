"""Offline management verification only. No application imports, services or Git writes."""
from prepare import *
from coordinator import Coordinator, fixture, resources, run_once, Refused, collide, retry_delay
from import_plan import proposals
from bridge import Bridge, catalog
from tempfile import TemporaryDirectory
from concurrent.futures import ProcessPoolExecutor
from graphlib import TopologicalSorter
from collections import Counter
import tomllib, subprocess, sys, copy
from jsonschema import Draft202012Validator

def denied(fn):
    try:fn()
    except (ValueError,Refused):return
    raise AssertionError("expected refusal")

def contend(args):
    home,name=args
    try:return Coordinator(home,name).apply(name,"claim","MOCK-A",2,version=1)["status"]
    except Refused:return "denied"

def simulate(folder):
    people={k:{"role":r,"family":f}for k,r,f in [
        ("boss","PM","Z"),("alice","D1","A"),("bob","D1","B"),("one","REVIEW","C"),
        ("two","REVIEW","D"),("tester","T3","E"),("clone","T3","A"),("clone2","T3","B")]}
    def row(k,path,depends=()):
        files,keys=resources([path],{"Sales":["src/shared/"]})
        return dict(id="MOCK-"+k,package="MOCK",role="D1",verifier="T3",paths=files,keys=keys,depends=depends)
    fixture(folder,[row("A","src/shared/A"),row("B","src/shared/B"),row("C","src/other",["MOCK-A"]),row("D","drizzle/new.sql")],people,[{"paths":["drizzle"],"keys":["DDL and journal"]}])
    boss=Coordinator(folder,"boss")
    def ready(k,event):return boss.apply(event,"ready","MOCK-"+k,1,cleared=True,evidence="intake")
    ready("A","a");ready("B","b")
    denied(lambda:ready("C","c"));denied(lambda:ready("D","d"))
    with ProcessPoolExecutor(2)as pool:
        wins=list(pool.map(contend,[(folder,"alice"),(folder,"bob")]))
    assert sorted(wins)==["IN PROGRESS","denied"]
    holder=boss.snapshot()["tasks"]["MOCK-A"]["lease"]["actor"]
    other="bob" if holder=="alice"else "alice"
    old=Coordinator(folder,holder)
    alt=Coordinator(folder,other)
    assert old.apply(holder,"claim","MOCK-A",2,version=1)["replayed"]
    denied(lambda:old.apply(holder,"claim","MOCK-B",2,version=1))
    denied(lambda:alt.apply("collision","claim","MOCK-B",3,version=1))
    denied(lambda:old.apply("own2","claim","MOCK-B",3,version=1))
    old.apply("hb","heartbeat","MOCK-A",5,epoch=2)
    denied(lambda:old.apply("large","checkpoint","MOCK-A",6,epoch=2,tokens=3000,evidence="x"))
    old.apply("cp","checkpoint","MOCK-A",7,epoch=2,tokens=100,evidence="checkpoint")
    denied(lambda:boss.apply("early","recover","MOCK-A",63,evidence="early"))
    boss.apply("expired","recover","MOCK-A",66,evidence="inspected")
    denied(lambda:old.apply("z","submit","MOCK-A",67,epoch=2,sha="a"*40,evidence="stale"))
    boss.apply("restart","ready","MOCK-A",68,cleared=True,evidence="PM handover")
    def work(k,t):
        return dict(sha="a"*40,tokens=10,checkpoint="safe",proof="synthetic result",pr="fixture")
    assert run_once(alt,"job",work,lambda:False,70)["status"]=="REVIEW"
    assert run_once(alt,"job",work,lambda:False,71)=="reconcile prior tick"
    denied(lambda:old.apply("collision2","claim","MOCK-B",72,version=1))
    def act(person,op,id,rev="a",**args):
        return Coordinator(folder,person).apply(id,op,"MOCK-A",80,sha=rev*40,evidence="receipt",**args)
    denied(lambda:act(other,"verify","self",outcome="PASSED"))
    denied(lambda:act("boss","close","premature",gates=True))
    def review(tag,rev,ok):
        act("one","review",tag+"1",rev,passReview=ok)
        denied(lambda:act("one","review",tag+"dup",rev,passReview=True))
        return act("two","review",tag+"2",rev,passReview=True)["status"]
    assert review("r1","a",False)=="NEEDS FIX"
    def correction(tag,rev):
        def fix(k,t):return dict(work(k,t),sha=rev*40)
        assert run_once(alt,tag,fix,lambda:False,80)["status"]=="REVIEW"
    correction("fix1","b")
    assert review("r2","b",True)=="TESTING"
    denied(lambda:act("tester","verify","stale","a",outcome="PASSED"))
    denied(lambda:act("tester","verify","empty","b",outcome="INCONCLUSIVE"))
    denied(lambda:act("clone" if other=="alice" else "clone2","verify","family","b",outcome="PASSED"))
    bug=dict(id="MOCK-BUG",task="MOCK-A",package="MOCK",sha="b"*40,severity="high",priority="critical",environment="fixture",steps=["replay"],expected="one",actual="two",evidence="receipt",requirements=["mock"],developer=other,regression="repeat")
    act("tester","defect","defect","b",bug=bug)
    correction("fix2","c")
    assert review("r3","c",True)=="TESTING"
    act("tester","verify","pass","c",outcome="PASSED")
    denied(lambda:act("boss","close","gates","c",gates=False))
    assert act("boss","close","done","c",gates=True)["status"]=="DONE"
    assert boss.snapshot()["tasks"]["MOCK-A"]["bugs"][0]["retest"]
    assert run_once(old,"stop",work,lambda:True,88)=="paused"
    a=Bridge("D1",old)
    assert a.call("next_eligible",{})["id"]=="MOCK-B"
    lease=a.call("claim",dict(id="MOCK-B",event="available",args={"version":1}))["lease"]
    a.call("release",dict(id="MOCK-B",event="stop",args=dict(epoch=lease["epoch"],evidence="parked")))
    assert retry_delay(1,10)==10
    denied(lambda:retry_delay(3))
    assert boss.snapshot()["tasks"]["MOCK-B"]["status"]=="BLOCKED"
    print("Fixture OK: two process claim, conflict, expiry, fencing, budget, checkpoint, review and test failures, retest, closure, shutdown")


def verify_inspection(audit, rows, units):
    """Validate the supplemental evidence separately from historical inventory figures."""
    from collections import Counter
    import bisect
    evidence = audit["evidencePass"]
    stats = evidence["summary"]
    for mapping in ("productDigests", "sourceDigests"):
        for path, digest in evidence[mapping].items():
            source = (ROOT / path).resolve()
            assert source.is_relative_to(ROOT) and hashlib.sha256(source.read_bytes()).hexdigest() == digest, path
    findings = evidence["findings"]
    assert set(k.split(":")[0] for x in findings.values() for k in x["ids"]) == set(
        k.split(":")[0] for k in rows)
    for code, rec in findings.items():
        assert rec["observed"] and rec["remaining"] and rec["locations"], code
        for key in rec["ids"]:
            assert code in audit["obligations"][key]["inspection"]["reviews"]
        for p, n in rec["locations"]:
            assert p in evidence["sourceDigests"] and 1 <= n <= len((ROOT / p).read_bytes().splitlines())
    fr = set()
    ac = set()
    route_counts = Counter()
    source_lines = {}
    for ref, row in audit["obligations"].items():
        rec = row["inspection"]
        path = rows[ref]["source"]
        if path not in source_lines:
            source_lines[path] = (ROOT / path).read_text(encoding="utf-8-sig").splitlines()
        src = source_lines[path]
        assert rec["checks"] and set(rec["checks"]) <= set(evidence["checks"])
        assert rec["disposition"] in evidence["dispositions"]
        route_counts[rec["disposition"]] += 1
        more = rec["reviewSpans"]
        assert all(1 <= a <= b <= len(src) for a, b in more)
        assert all(any(u <= a <= b <= v for u, v in more) for a, b in row["textLines"]), ref
        if "sectionLine" in rec:
            assert src[rec["sectionLine"] - 1].startswith("#")
        for key in rec.get("sourceCriteria", []):
            fr.add((ref, key))
        for key in rec.get("parentRequirements", []):
            ac.add((key, ref))
        for key in ("requirementsViaCriterion", "viaSourceRelation", "otherBaselineLinks"):
            assert set(rec.get(key, [])) <= rows.keys()
        for token, source, test in rec.get("anchors", []):
            if source:
                assert source[0] in evidence["productDigests"]
            if test:
                meta = audit["suites"][test[0]]
                assert -1 <= test[2] < len(meta["cases"])
                assert any(z[0] == test[1] and z[3] == test[2] for z in meta["inspection"]["oracleSpans"])
        assert set(rec.get("reviews", [])) <= findings.keys()
    assert fr == ac and len(fr) == stats["sourceRelations"]
    assert len({x for x, _ in fr}) == stats["requirementsWithSourceCriteria"]
    assert len({x for _, x in fr}) == stats["criteriaWithSourceParent"]
    assert sum("sectionLine" in x["inspection"] and not x["inspection"].get("parentRequirements")
               for x in audit["obligations"].values()) == stats["criteriaWithSectionOnly"]
    assert route_counts == stats["routed"]
    classes = Counter()
    modalities = Counter()
    total = 0
    for path, suite in audit["suites"].items():
        raw = (ROOT / path).read_bytes()
        line_ends = [i for i, char in enumerate(raw) if char == 10]
        analysis = suite["inspection"]
        entries = analysis["caseAnalysis"]
        assert len(entries) == len(suite["cases"])
        assert suite["inspectUnder"] or any(path in units[t].get("unassignedPaths", []) for t in suite["scopeUnits"])
        assert not set(analysis.get("excludeFromCoverage", {})).intersection(suite["inspectUnder"])
        seen = set()
        matches = Counter()
        for line, a, b, j, op, flags, guards, var, x, y, u, v, kind in analysis["oracleSpans"]:
            assert 0 <= a < b <= len(raw) and (a, b) not in seen
            assert bisect.bisect_left(line_ends, a) + 1 == line
            assert -1 <= j < len(entries)
            assert 0 <= x < y < u <= v < b - a, (path, line)
            assert raw[a:b].startswith(b"expect") and op.encode() in raw[a+y:a+u]
            assert raw[a+u-1] == 40 and raw[a+v] == 41
            seen.add((a, b))
            matches[j] += 1
            modalities[kind] += 1
        total += len(seen)
        for j, e in enumerate(entries):
            assert matches[j] == e["direct"]
            if e["direct"]:
                classes["directExpect"] += 1
            elif e.get("helperLines") or e.get("helperChecks"):
                classes["helperOnly"] += 1
            else:
                assert e["nonMatcherReview"] in evidence["nonMatcherActions"]
                classes["nonMatcher"] += 1
    assert all(classes[k] == stats[k] for k in classes) and sum(classes.values()) == stats["cases"]
    assert total == stats["expectCalls"] and modalities == stats["forms"]
    assert stats["suites"] == len(audit["suites"]) and stats["obligations"] == len(rows)
    print("Static evidence verified", len(fr), "relations,", sum(classes.values()), "cases,", total, "expect calls")


def verify_review(r, units):
    """Verify the frozen 04.2 evidence. Never grant semantic or execution credit."""
    audit = read(ROOT / r["readinessReview"]["reviewIndex"])
    assert audit["sourceRevision"] == r["metadata"]["head"] and audit["execution"] is False
    review = r["readinessReview"]
    rows = {}
    for d in (r["tasks"], r["requirements"], r["acceptanceDefinitions"],
              review["additionalRequirements"], review["taskAmendments"]):
        assert not rows.keys() & d.keys()
        rows.update(d)
    sources = {}
    links = defaultdict(set)
    tasks = {}
    for key, unit in units.items():
        for field in ("originalTaskIds", "requirementIds", "criterionIds", "extraSources"):
            for ref in unit[field]:
                links[ref].add(key)
        for ref in unit["originalTaskIds"]:
            tasks[ref] = key
    assert set(links) == set(rows) == set(audit["obligations"])
    for ref, rec in audit["obligations"].items():
        raw = rows[ref]
        p = raw["source"]
        if p not in sources:
            sources[p] = (ROOT / p).read_text(encoding="utf-8-sig").splitlines()
        lines = sources[p]
        assert set(rec["units"]) == links[ref], ref
        spans = [n for lo, hi in rec["textLines"] for n in range(lo, hi + 1)]
        assert spans == sorted(set(spans)) and 1 <= min(spans) <= max(spans) <= len(lines), ref
        assert set(raw.get("lines", [raw.get("line")])) <= set(spans), ref
        text = raw.get("original", rec.get("text"))
        excerpts = [s for s in text.splitlines() if s.strip()]
        assert len(excerpts) == len(spans), ref
        for n, part in zip(spans, excerpts):
            assert " ".join(part.split()) in " ".join(lines[n - 1].split()), (ref, n)
        for field in ("testLeads", "indirectTestsViaTask"):
            assert set(rec.get(field, [])) <= set(audit["suites"]), ref
        if "readWholeSection" in rec:
            lo, hi = rec["readWholeSection"]
            assert 1 <= lo <= hi <= len(lines) and [lo, hi] == review["requirementReadRanges"][ref]
        if raw.get("status") == "U":
            assert rec.get("implementationAction") == "investigate"
    family = review["familyTrace"]
    assert "Every AC reference includes all lettered variants" in sources[family["source"]][family["line"] - 1]
    assert set(family["byCriterion"]) == {i for i in r["acceptanceDefinitions"] if i.startswith("031:")}
    for task, group in family["byTask"].items():
        names = set(re.findall(r"AC-(\d\d)[a-z]?\b", rows[task]["original"]))
        assert set(group["criteria"]) == {i for i in family["byCriterion"] if i[7:9] in names}
        for i in group["criteria"]:
            assert task in family["byCriterion"][i] and i in units[tasks[task]]["criterionIds"]
    for task, key in tasks.items():
        if "[HOLD]" in rows[task]["original"] and not rows[task]["checkbox"]:
            assert units[key]["status"] == "BLOCKED", task
    for k, pack in r["execution"]["packages"].items():
        assert pack["plannedProbe"] and set(pack["scopeReviewLeads"]) == {
            p for p, s in r["testFiles"].items() if k in s.get("scopeReview",{}).get("packages",[])
        }
    assert set(r["unresolved"]["noDirectTestOwner"]) == {
        p for p, s in r["testFiles"].items() if s.get("scopeReview")
    }
    assert set(audit["stations"]) == set(r["specifications"])
    assert set(audit["documents"]) == {p for p in read(PM / "migration.json")["files"] if p.endswith(".md")}
    for path, meta in audit["activeMarkdown"].items():
        if "sha256" in meta:
            raw = (ROOT / path).read_bytes()
            # Windows checkout can consistently translate LF to CRLF. Keep
            # production, suite, Spec Kit and mixed-ending evidence byte exact.
            alternatives = [raw]
            if path.endswith(".md") and b"\r\n" in raw:
                lf = raw.replace(b"\r\n", b"\n")
                if b"\r" not in lf and lf.replace(b"\n", b"\r\n") == raw:
                    alternatives.append(lf)
            assert any(hashlib.sha256(x).hexdigest() == meta["sha256"] for x in alternatives), path
    for key, src in audit["obligations"].items():
        if "sourceLeads" in src:
            via = src["sourceLeads"]
            assert set(via["requirements"]) <= set(r["requirements"])
            assert set(via["criteria"]) <= set(r["acceptanceDefinitions"])
            assert set(via["tests"]) <= set(r["testFiles"])
    for key, links in review["sourceTaskLinks"].items():
        assert links == audit["obligations"][key]["sourceTasks"]
        assert all(tasks[i] in units[tasks[key]]["dependencies"] for i in links)
    for task, (_, role) in audit["roleCorrections"].items():
        assert units[tasks[task]]["role"] == role
    for start, end in (("025:T001", "025:T002"), ("025:T002", "025:T003"),
                       ("028:T017", "028:T016"), ("029:T005", "029:T006"),
                       ("035:T100", "035:T101"), ("034:T070", "034:T090")):
        assert tasks[start] in units[tasks[end]]["dependencies"]
    assert units[tasks["034:T090"]]["status"] == units[tasks["035:T025"]]["status"] == "BLOCKED"
    assert audit["planning"]["units"] == len(units) == r["totals"]["executionUnits"]
    assert audit["planning"]["edges"] == sum(len(t["dependencies"]) for t in units.values())
    for name, field in [("roles","role"), ("states","status")]:
        assert audit["planning"][name] == Counter(t[field] for t in units.values())
    assert set(audit["suites"]) == set(r["testFiles"])
    for p, meta in audit["suites"].items():
        raw = (ROOT / p).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == meta["sha"], p
        assert all(1 <= lo <= hi <= meta["lines"] for lo, hi, *_ in meta["cases"]), p
        assert all(1 <= n <= meta["lines"] for n, _ in meta["assertions"]), p
        assert r["testFiles"][p]["cases"] == [case[0] for case in meta["cases"][:4]]
        if meta["parserError"]:
            assert meta["inspectSyntax"], p
    verify_inspection(audit, rows, units)
    print("04.2 spans, unit joins, role corrections and suite fingerprints OK", len(rows), len(audit["suites"]))


def main():
    d=read(MANIFEST);r=read(REG);units=d["units"];w=r["workPackages"]
    verify_review(r, units)
    assert build(r)==d and d["activation"] is False
    assert d["format"] == r["changeHistory"][-1]["revision"] == "P04.2"
    assert not d["criteriaWithoutTask"] and len(d["intakeCriteriaWithoutTask"]) == 68
    history=r["previousUnitMap"]
    assert len(history)==925 and all(ids and all(i in units and old in units[i]["previousIds"] for i in ids) for old,ids in history.items())
    assert len([k for k in units if k.startswith("INF-")])==25
    review=r["readinessReview"]
    for key,pointer in review["pmSources"].items():
        target=r
        for bit in pointer["condition"].strip("/").split("/"):target=target[bit]
        assert units[key]["acceptance"]==target,key
    for key,issue in r["issues"].items():assert units["PM-"+key]["releaseGates"]==issue["releaseDependencies"]
    assert {i for t in units.values() for i in t["requirementIds"]}==set(r["requirements"])
    assert {i for t in units.values() for i in t["criterionIds"]}==set(r["acceptanceDefinitions"])
    assert set(review["additionalRequirements"])<={i for t in units.values() for i in t["extraSources"]}
    assert {p for t in units.values() for p in t.get("unassignedPaths",[])}==set(d["unassignedTests"])
    schema=read(HOME/"unit.schema.json")
    Draft202012Validator.check_schema(schema)
    validator=Draft202012Validator(schema)
    for k,t in units.items():
        validator.validate(t)
        assert k==t["id"] and t["owner"] is None and t["status"] in ("BACKLOG","BLOCKED")
        assert set(t["dependencies"])<=units.keys()
        assert t["moduleId"]==w[t["packageId"]]["module"]
        assert (ROOT/t["context"]).is_file()
        assert all(r["tasks"][x]["package"]==t["packageId"] for x in t["originalTaskIds"])
    assert len(list(TopologicalSorter({k:x["dependencies"] for k,x in units.items()}).static_order()))==len(units)
    assert Counter(t for x in units.values()for t in x["originalTaskIds"])==Counter(list(r["tasks"]))
    assert Counter(k for v in d["roles"].values()for k in v["queue"])==Counter(list(units))
    assert [len(d["roles"][k]["packages"])for k in ROLES]==[3,15,7,2,44,15,7]
    for key,n in [("criteria","acceptanceDefinitions"),("requirements","requirements")]:
        assert Counter(i for p in d["packages"].values()for i in p[key])==Counter(list(r[n]))
    assert {s for p in d["packages"].values()for s in p["suites"]}|set(d["unassignedTests"])==set(r["testFiles"])
    for n,f in [("gateId","blockers"),("issueId","issues")]:
        assert Counter(t[n]for t in units.values()if t[n])==Counter(list(r[f]))
    assert set(d["packages"])==set(w)
    assert set(x["module"] for x in w.values())==set(r["modules"])
    assert all((ROOT/p).is_file()for p in r["testFiles"])
    assert all((ROOT/p).is_file()for p in r["supplementalPlans"])
    assert sum(bool(v["plan"]) for v in r["specifications"].values())+len(r["supplementalPlans"])==38
    assert all((ROOT/v[f]).is_file()for v in r["specifications"].values()for f in ("spec","plan","taskFile")if v[f])
    assert all((PM/"roles"/(k+".md")).is_file()for k in ROLES)
    assert "## Completion" in (PM/"DELIVERY.md").read_text(encoding="utf-8")
    assert all(set(x["inputPackages"])<=set(w) and set(x["releaseGates"])<=set(r["blockers"]) for x in units.values())
    for k,x in d["packages"].items():
        assert set(x["criteria"]+x["relatedCriteria"])<=set(r["acceptanceDefinitions"])
        assert set(x["suites"]+x["candidateOnly"])<=set(r["testFiles"])
        # PLAT remains in its original commercial lane by explicit scheduling exception.
        expected = ["D2","T4"] if k == "PLAT" and w[k]["category"]=="03" else LANES[w[k]["category"]]
        assert x["roles"]==expected
        if k=="PLAT":
            assert w[k]["originalCategory"]=="04" and w[k]["commercialMilestone"]=="B"
    res=read(HOME/"reservations.json")
    assert all(x["status"]=="BLOCKED" for x in units.values() if set(x["originalTaskIds"])&{t for v in res["taskHolds"].values()for t in v})
    def rs(p):
        paths,keys=resources([p],res["domains"])
        return dict(paths=paths,keys=keys)
    assert collide(rs("src/lib/db/schema.ts"),rs("drizzle/meta/_journal.json"))
    assert collide(rs("SRC/lib/Commissions"),rs("src/lib/commissions/reversals.ts"))
    denied(lambda:rs("../sibling"))
    board=read(HOME/"board.json")
    assert board["transitions"]==NEXT and len(board["views"])==13 and board["active"] is False
    initial=proposals(d,read(HOME/"fixture-export.json"))
    assert len(initial)==len(units) and all(x["action"]=="PROPOSE" for x in initial)
    for plan in initial:
        assert set(plan["labels"])<=set(board["labels"])
        for name,value in plan["fields"].items():
            spec=board["fields"][name]
            if isinstance(spec,list):assert value in spec
    assert {v["where"]["Role"]for v in board["views"] if "Role"in v["where"]}==set(ROLES)
    after=dict(complete=True,pending=[],items=[dict(x,node=str(i))for i,x in enumerate(initial)])
    assert all(x["action"]=="REUSE"for x in proposals(d,after))
    denied(lambda:proposals(d,dict(after,items=after["items"]+after["items"][:1])))
    denied(lambda:proposals(d,dict(after,pending=["uncertain"])))
    denied(lambda:proposals(d,dict(after,complete=False)))
    for change in (dict(title="[P4/OTHER] conflict"),dict(node=""),dict(body=initial[0]["body"]+" <!-- pospay-unit:? -->"),dict(executionId=None,body="",title="")):
        denied(lambda:proposals(d,dict(after,items=[dict(after["items"][0],**change)])))
    after["items"][0]["identity"]="drift"
    denied(lambda:proposals(d,after))
    assert not tomllib.loads((HOME/"codex.template.toml").read_text())["mcp_servers"]["pospay-preparation"]["enabled"]
    assert read(HOME/"mcp.template.json")["mcpServers"]["pospay-preparation"]["args"][-1]=="<ROLE>"
    assert read(HOME/"capabilities.json")["tools"]==catalog()
    b=Bridge("D1")
    assert b.call("next_eligible",{})["id"] is None
    denied(lambda:b.call("claim",{}))
    denied(lambda:b.call("task_context",{"id":"PM-B1"}))
    for role in ROLES:
        b.role=role
        ids=d["roles"][role]["queue"]
        pages=[t["id"]for offset in range(0,len(ids),20)for t in b.call("assigned_tasks",{"offset":offset})]
        assert pages==ids
        for key in ids:
            view=b.call("task_context",{"id":key})
            assert view["unit"]["role"]==role
            assert all(v is not None for v in view["extra"].values())
            assert all(p in r["testFiles"] for p in view["testLeads"])
            assert set(view["priorFlags"])==set(units[key]["previousIds"])
            source=[r["tasks"][i] for i in units[key]["originalTaskIds"]]
            assert len({v["status"] for v in source})<=1 and len({v["checkbox"] for v in source})<=1
            assert all((ROOT/f).is_file() for f in view["readFirst"])
            assert bool(view["gate"])==bool(units[key]["gateId"])
            assert bool(view["issue"])==bool(units[key]["issueId"])
            assert set(view["tasks"])==set(units[key]["originalTaskIds"])
    requests=[("initialize",{"protocolVersion":"2025-06-18"}),("tools/list",{}),("tools/call",{"name":"task_context","arguments":{"id":"PM-B1"}}),("tools/call",{"name":"claim","arguments":{}})]
    stream="".join(json.dumps(dict(jsonrpc="2.0",id=i,method=n,params=p))+"\n"for i,(n,p)in enumerate(requests))
    out=subprocess.check_output([sys.executable,"-B","-X","utf8",str(HOME/"bridge.py"),"--role","PM"],input=stream.encode(),timeout=30)
    replies=[json.loads(line)for line in out.splitlines()]
    assert replies[1]["result"]["tools"]==catalog() and "PM-B1" in str(replies[2]["result"]) and "error"in replies[3]
    print("Local schema, graph, role context, stdio probe, import replay and negative checks OK",len(units))
    with TemporaryDirectory(dir=PM/".local-recovery" if (PM/".local-recovery").exists()else None)as tmp:
        simulate(Path(tmp)/"synthetic")

if __name__=="__main__":
    if not __debug__:raise SystemExit("Use Python without -O")
    main()
