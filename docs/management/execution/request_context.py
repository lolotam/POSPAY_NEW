"""Offline context hints for a sanitized request. No shell, coordinator, writes or grants."""
import argparse
from collections import defaultdict
import json
import re
import unicodedata

from prepare import ROOT, REG, ROLES, read

SHARED = "agents/shared/"
ENGINEERING = "docs/engineering/"
EX = "docs/management/execution/"
INDEX = ROOT / "docs/execution/execution-index.json"


def normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    text = re.sub("[أإآٱ]", "ا", text.replace("ى", "ي"))
    text = re.sub("[ـً-ْ]", "", text)
    return " ".join(re.findall(r"[^\W_]+", text))


def load():
    r = read(REG)
    ix = read(INDEX)
    aliases = read(ROOT / EX / "ROUTING-MAP.json")
    if set(aliases) != set(r["workPackages"]) or ix["candidate"] != r["metadata"]["head"]:
        raise ValueError("Routing inventory drift. Reconcile with PM.")
    phrases, paths, sources = (defaultdict(set) for _ in range(3))
    units = r["execution"]["units"]
    for key, p in r["workPackages"].items():
        for name in aliases[key] + [p["displayNameAr"]]:
            phrases[normalize(name)].add(key)
        for field in ("sourcePaths", "testPaths", "endpoints", "pages"):
            for path in p[field]:
                paths[path.casefold()].add(key)
        paths[p["canonicalDocument"].casefold()].add(key)
    for uid, u in units.items():
        for field in ("originalTaskIds", "requirementIds", "criterionIds", "extraSources"):
            for source in u[field]:
                sources[source].add(uid)
        for field in ("issueId", "gateId"):
            if u[field]:
                sources[u[field]].add(uid)
        for path in u["reservedFiles"]:
            paths[path.casefold()].add(u["packageId"])
    identifiers = {name.casefold(): name for group in (
        r["previousUnitMap"], r["requirements"], r["acceptanceDefinitions"], r["tasks"],
        sources, units) for name in group}
    return r, ix, phrases, paths, sources, identifiers


def references(ctx, raw):
    r, _, _, paths, sources, identifiers = ctx
    packages, ids, exact, unknown = set(), set(), [], []
    for token in re.findall(r"[\w.:/\\\[\]()@-]+", raw):
        token = token.strip("(),.").replace("\\", "/")
        if "/" in token:
            packages.update(paths.get(token.casefold().removeprefix("./"), ()))
            continue
        ref = identifiers.get(token.casefold())
        if ref:
            exact.append(ref)
            if ref in r["execution"]["units"]:
                ids.add(ref)
            elif ref in r["previousUnitMap"]:
                ids.update(r["previousUnitMap"][ref])
            else:
                ids.update(sources[ref])
                for field in ("tasks", "requirements", "acceptanceDefinitions"):
                    if ref in r[field]:
                        packages.add(r[field][ref]["package"])
        elif token in r["workPackages"] and not (
            token == "QR" and re.search(r"attendance|حضور", raw, re.I)
            and not re.search(r"guest|ضيف", raw, re.I)
        ):
            packages.add(token)
        elif token.lower().startswith(("module:", "package:")):
            kind, key = token.lower().split(":", 1)
            if kind == "module" and key in r["modules"]:
                packages.update(r["modules"][key]["packages"])
            elif kind == "package" and key.upper() in r["workPackages"]:
                packages.add(key.upper())
            else:
                unknown.append(token)
        elif re.fullmatch(r"(?i)(?:\d{3}:|T\d{3}|[A-Z]+-[A-Z]+-\d).*", token):
            unknown.append(token)
    for sid in re.findall(r"(?i)(?:(?<![\w-])(?:spec(?:ification)?|station|مواصفة|المواصفة)[ #:-]*|specs/|^)(\d{3})\b(?!:|-T\d)", raw):
        if sid in r["specifications"]:
            packages.update(r["specifications"][sid]["packages"])
            exact.append(sid)
        elif sid not in r["additionalStations"]:
            unknown.append(sid)
    packages.update(r["execution"]["units"][uid]["packageId"] for uid in ids)
    return packages, sorted(ids), exact, unknown


def leads(ctx, raw, query):
    r, _, phrases, *_ = ctx
    if raw.lower() in r["modules"]:
        return set(r["modules"][raw.lower()]["packages"])
    if raw.upper() in r["workPackages"]:
        return {raw.upper()}
    found = set()
    for phrase, codes in phrases.items():
        if " " + phrase + " " in " " + query + " ":
            found.update(codes)
    if re.search(r"\b(fif[o0]|fifi[o0])\b", query):
        found.add("FIFO")
    if re.search(r"\b(chekout|checkuot|check out|checkot)\b", query):
        found.add("CHECK")
    if re.search(r"\b(offline|اوفلاين|اوف لاين|بدون نت|دون اتصال)\b", query):
        if re.search(r"commercial|uom|وحدات|تجاري", query):
            found.add("UOFF")
        if re.search(r"handoff|hand off|تسليم", query):
            found.add("HAND")
    if "OFF" in found and re.search(r"checkout queue|queue recovery", query):
        found.discard("CHECK")
    if "ATT" in found and re.search("qr|حضور", query) and not re.search("guest|ضيف", query):
        found.difference_update({"QR", "POS"})
    for specific, generic in (("QR","REST"), ("SALQA","SALON"), ("RESTQA","REST"), ("PROV","PAY"),
                              ("PLAT","DEL"), ("LEDGER","STOCK"), ("FIFO","STOCK"),
                              ("HAND","OFF"), ("UOFF","OFF"), ("UOFF","UNIT"),
                              ("CHECK","POS")):
        if specific in found and not re.search("رصيد الدفتر|against|مع حركات", query) and not re.search(r"\b(and|vs|versus|or|مع|ولا|او|و)\b", query):
            found.discard(generic)
    if len(found) > 1:
        found.discard("PERF")
    return found


def classify(q, has_package):
    def has(pattern):
        return re.search(r"\b(?:" + pattern + r")\b", q)

    question = re.match(r"^(?:why|how|what|where|can you explain|اشرح|فهمني|ليه|ازاي|ايه|فين|هل|لماذا|كيف)\b", q)
    question = question or has("read only|without changes|do not|dont|no edits|بدون تعديل|ماتعدلش|من غير تعديل|متعدلش")
    change = has("activate|retry|recover|reduce|record|فعل|قلل|استانف|اعد محاولة|fix|repair|implement|complete|create|add|improve|update|build|edit|modify|change|write|deploy|release|pull|push|merge|delete|run|execute|claim|resume|continue|start|صلح|اصلح|عدل|نفذ|كمل|اكمل|اعمل|ضيف|اضف|حسن|شغل|حدث|انشر|ارفع|اسحب|غير|ابدا")
    mode = "read" if question or not change else "change"
    rules = [
        ("production-g8", "production|deploy|production deployment|production server|production database|prod server|go live|برودكشن|البرودكشن|انشر|سيرفر الانتاج"),
        ("reservation-conflict", "reserved|holds the reservation|locked file|concurrent edit|other writer|محجوز|محجوزة|بالتوازي"),
        ("recovery", "provider is unavailable|unavailable model|provider outage|model availability|استانف|provider failure|model unavailable|model failure|quota|rate limit|provider unavailable|interrupted|resume task|continue task|continue my|كمل من|انقطاع|الموديل|انقطع"),
        ("next-eligible", "next task|next eligible|next ready|المهمة التالية|التاسك الجاي|المهمة الجاية|اشتغل علي ايه"),
        ("decision", "structured hold|السلات المعلقة|g3|owner decision|business decision|قرار المالك"),
        ("dependency", "blocked|dependencies|dependency|cross portfolio|اعتماديات|موقوف|محظور"),
        ("release", "release acceptance|approve release|قبول الاصدار"),
        ("git-sync", "git|pull|sync master|update master|master branch|اسحب|حدث الماستر"),
        ("status", "project status|progress|readiness|حالة المشروع|المشروع فين|وصلنا لفين|حاله المشروع|وضع المشروع"),
        ("documentation", "وثيقة|documentation|docs|readme|agents md|التوثيق|الوثائق"),
        ("scope-intake", "unapproved|new scope|new unrelated|unsupported feature|live connector|live integration|غير معتمد|غير معتمدة|ربط مباشر"),
        ("verify", "test|tests|retest|verify|regression|اختبر|اختبار|جرب|تاكد"),
        ("explain", "explain|architecture|how does|اشرح|فهمني"),
        ("investigate", "review|inspect|investigate|debug|trace|bug|error|failed|inconsistency|راجع|افحص|حقق|مشكلة|خطا"),
    ]
    for intent, pattern in rules:
        if has(pattern):
            return intent, mode
    if has("continue|resume|كمل الشغل|استكمل المهمة") and not has_package:
        return "recovery", mode
    return ("change" if mode == "change" else "lookup"), mode


def guides(q, packages, intent):
    paths = [SHARED + "REQUEST-ROUTING.md"]
    if packages or intent in {"change", "verify", "investigate", "explain"}:
        paths += [ENGINEERING + "ARCHITECTURE.md", ENGINEERING + "BUSINESS-INVARIANTS.md",
                  ENGINEERING + "TESTING.md", SHARED + "QUALITY-GATES.md"]
    if re.search(r"\b(ui|ux|frontend|screen|page|dashboard|rtl|واجهة|شاشة|لوحة|الواجهة|الشاشة)\b", q):
        paths += [ENGINEERING + "FRONTEND.md", ".agents/skills/ui-sdk/SKILL.md"]
    if intent == "scope-intake" or packages & {"UOFF","LEDGER","FIFO","PROD","VAR","PLAT","QR"}:
        paths += [".claude/skills/speckit-" + stage + "/SKILL.md"
                  for stage in ("specify","clarify","plan","tasks","analyze","implement")]
    if intent == "recovery":
        paths.append(SHARED + "RECOVERY.md")
    if intent in {"git-sync","documentation","release","production-g8"}:
        paths.append("docs/delivery-pipeline.md")
    return paths


def route(ctx, text):
    r, ix, *_ = ctx
    raw = text.strip()
    q = normalize(raw)
    keys, ids, refs, unknown = references(ctx, raw)
    explicit = bool(keys)
    if not explicit:
        keys = leads(ctx, raw, q)
    elif not ids and not refs and not re.search(r"(?i)(?:package:|module:|/)", raw):
        other = leads(ctx, raw, q)
        if re.search(r"\b(and|or|vs|with|مع|ولا|او|و)\b", q) or "UOFF" in other and keys == {"OFF"}:
            keys.update(other)
    intent, mode = ("lookup", "read") if raw.casefold() in {s.casefold() for s in refs} else classify(q, bool(keys))
    alerts = ["No admission or write authority from lookup"]
    if unknown:
        alerts.append("Unresolved ID. Confirm qualified source before selection.")
    supplemental = re.search(r"(?<!\d)036(?!\d)", raw) and not ids and (
        not keys or re.search(r"(?i)specs?/|spec |036:|مواصفة", raw))
    if supplemental:
        intent = "supplemental"
        alerts.append(r["additionalStations"]["036"]["admission"])
    if "HOLD" in keys and mode == "change" and intent in {"change","investigate"}:
        intent = "decision"
        alerts.append("G3 hold. No activation or inferred approval.")
    if intent in {"git-sync","documentation","status","next-eligible"} and not explicit:
        keys.clear()
    if "PLAT" in keys:
        alerts.append("Manual intake only. Confirm 023 ownership and 0192 before changes.")
        if intent not in {"production-g8","supplemental","reservation-conflict"} and re.search(r"\b(live|webhook|connector|connectors|مباشر|تلقائي)\b", q):
            intent = "scope-intake"
    if intent == "change" and not keys:
        intent = "investigate" if re.search("fix|repair|صلح|اصلح|dashboard|شاشة", q) else "scope-intake"
    portfolio, role = "PM", "PM"
    if intent in {"status","explain","documentation"} and mode == "read":
        portfolio, role = "SUPPORT", None
    elif intent in {"lookup","verify","investigate","change"} and not unknown:
        if len(keys) == 1:
            key = next(iter(keys))
            roles = r["execution"]["packages"][key]["roles"]
            role = roles[-1] if intent == "verify" else roles[0]
            if mode == "change" and intent != "verify" and role in ("T1","T2"):
                role = "D1"
                alerts.append("Separate PM-admitted repair required. Preserve tester independence.")
            if ids:
                owners = {ix["units"][i]["role"] for i in ids}
                role = next(iter(owners)) if len(owners) == 1 else "PM"
                if intent == "verify" and role.startswith("D"):
                    alerts.append("Resolve separate independent test unit. No developer self-verification.")
                    role = "PM"
            portfolio = next((a.replace("AGENT-", "A") for a, group in r["primaryAgents"].items()
                              if role in group), "PM")
        elif not keys and mode == "read" and intent == "lookup":
            portfolio, role = "SUPPORT", None
    if len(keys) > 1 and intent in {"lookup","investigate","verify","change"} and not unknown and not ids:
        lanes = {tuple(r["execution"]["packages"][k]["roles"]) for k in keys}
        if (mode == "read" or keys <= {"CHECK","MONEY","PAY"}) and lanes and all(set(lane) <= set(r["primaryAgents"]["AGENT-2"]) for lane in lanes):
            portfolio, role = "A2", None if mode == "read" else "D1"
        if re.search(r"\b(or|vs|versus|ولا|او)\b", q) or {"HAND","OFF"} <= keys:
            portfolio, role = "PM", "PM"
    if not keys and not unknown and intent == "investigate" and re.search(r"dashboard|لوحة التحكم|شاشة", q):
        portfolio, role = "A2", None
        alerts.append("Identify the existing screen and owning unit before assigning a role.")
    if len(keys) > 1:
        alerts.append("Multiple boundaries. Confirm interpretation, split work and serialize writers with PM.")
    if portfolio == "PM":
        alerts.append("Operator or PM resolution required: " + intent)
    if re.search(r"\b(migration|schema|ddl|drizzle|قاعدة البيانات)\b", q):
        alerts.append("PM migration allocation and exclusive reservation required.")
    if not ids:
        for key in sorted(keys):
            if r["workPackages"][key]["blockers"]:
                alerts.append(key + ": inspect " + ", ".join(r["workPackages"][key]["blockers"]))
    for i in ids:
        for field in ("holds", "awaiting", "missing"):
            if ix["units"][i][field]:
                alerts.append(f"{i}: inspect {field} in execution-index.json")
    return dict(intent=intent, mode=mode, portfolio=portfolio, role=role, admitted=False,
                packages=sorted(keys), units=ids, references=refs, unresolved=unknown,
                match="identifier/path" if explicit else "investigation leads",
                guides=guides(q, keys, intent), blockers=alerts)


def packet(ctx, result):
    """Keep the default answer short. Detailed evidence stays in contract.py."""
    r, ix, *_ = ctx
    out = dict(result, matches={}, contracts={})
    if result["intent"] == "supplemental":
        out["intake"] = r["additionalStations"]["036"]["spec"]
    if result["intent"] == "status":
        out["snapshot"] = ix["counts"]
        out["evidence"] = "docs/execution/evidence/README.md"
    if result["intent"] in {"recovery", "next-eligible", "reservation-conflict", "dependency"}:
        out["operator"] = "docs/management/COORDINATION.md"
    if result["role"]:
        out["roleCard"] = "docs/management/roles/" + result["role"] + ".md"
    if result["portfolio"] in ("A1","A2"):
        out["agent"] = f"agents/agent-{result['portfolio'][1]}/AGENTS.md"
    for key in result["packages"][:4]:
        p = r["workPackages"][key]
        view = ix["packages"][key]
        leads = {f: [path for path in p[f] if (ROOT / path).is_file()][:2]
                 for f in ("pages", "endpoints", "sourcePaths", "testPaths")}
        leads.update(tables=p["tables"][:5], migrations=p["migrations"][:5],
                     schema="src/lib/db/schema.ts" if p["tables"] else None)
        specs = {s: r["specifications"][s]["spec"] for s in p["specs"] if s in r["specifications"]}
        roles = r["execution"]["packages"][key]["roles"]
        suggestions = [i for i in view["units"] if ix["units"][i]["role"] == result["role"]]
        out["matches"][key] = dict(module=p["module"], context=p["canonicalDocument"],
            responsibility=p["objective"], roles=roles, specs=specs, leads=leads,
            phase=view["phase"], plan="docs/execution/" + view["folder"],
            dependencies=p["dependencies"], holds=p["blockers"], issues=p["issueIds"],
            originalIds={field: p[field][:4] for field in ("taskIds","requirementIds","acceptanceIds")},
            gates=p["blockerIds"], expected=p["acceptance"],
            planningExamples=[] if result["units"] or result["portfolio"] in {"PM","SUPPORT"} else suggestions[:3],
            investigate="Verify source, tests and missing joins. Examples are not selected tasks.")
    for uid in result["units"][:4]:
        u = ix["units"][uid]
        out["contracts"][uid] = {field:u[field] for field in (
            "primary","role","package","status","depends","holds","contractState","allowedWrites")}
        out["contracts"][uid]["read"] = [
            f"python -B -X utf8 {EX}context.py {u['role']} {uid}",
            f"python -B -X utf8 {EX}contract.py {uid}"]
    if max(len(result["packages"]), len(result["units"])) > 4:
        out["limit"] = "Showing first four details per section. Narrow by exact ID."
    return out


def check(ctx):
    from prepare import checksum
    r, ix, _, _, sources, _ = ctx
    assert ix["sourceHash"] == checksum(r)
    assert not r["execution"]["activation"]
    assert set(ix["units"]) == set(r["execution"]["units"])
    assert set(r["tasks"]) <= sources.keys()
    assert (set(r["issues"]) | set(r["blockers"])) <= sources.keys()
    for ref in (*r["tasks"], *r["requirements"], *r["acceptanceDefinitions"]):
        match = route(ctx, ref)
        assert ref in match["references"] and match["units"] == sorted(sources.get(ref, ())), ref
    for sid, station in r["specifications"].items():
        assert (ROOT / station["spec"]).is_file(), sid
    for path in guides("ui", {"QR"}, "change"):
        assert (ROOT / path).is_file(), path
    assert set(r["modules"]) == {v["module"] for v in r["workPackages"].values()}
    assert {p for p, v in r["execution"]["packages"].items() if "D2" in v["roles"]} == {
        "UOFF", "LEDGER", "FIFO", "PROD", "VAR", "PLAT", "QR"}
    for mid, module in r["modules"].items():
        assert set(route(ctx, "module:" + mid)["packages"]) == set(module["packages"]), mid
    for key, p in r["workPackages"].items():
        hit = route(ctx, "package:" + key)
        assert hit["packages"] == [key] and not hit["admitted"], key
        assert hit["portfolio"] == ("PM" if key in {"PROV","PERF","AI"} else
                                    "A1" if "D2" in ix["packages"][key]["roles"] else "A2")
        view = packet(ctx, hit)["matches"][key]
        for path in [view["plan"], view["context"], *view["specs"].values(), *hit["guides"]]:
            assert (ROOT / path).is_file(), path
    for uid, u in r["execution"]["units"].items():
        hit = route(ctx, uid)
        assert hit["units"] == [uid] and hit["role"] == u["role"], uid
        assert hit["packages"] == [u["packageId"]] and not hit["admitted"], uid
        assert hit["portfolio"] == ix["units"][uid]["primary"].replace("AGENT-", "A"), uid
        assert ix["units"][uid]["allowedWrites"] == [], uid
    for role in ROLES:
        assert (ROOT / f"docs/management/roles/{role}.md").is_file()
    print("Lookup joins OK", len(r["modules"]), len(r["workPackages"]), len(ix["units"]), len(r["tasks"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", nargs="?")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        if not __debug__:
            parser.error("Validation requires assertions")
        check(load())
    elif args.request:
        context = load()
        print(json.dumps(packet(context, route(context, args.request)), ensure_ascii=False, indent=2))
    else:
        parser.error("Supply a request or --check")
