"""Offline context hints for a sanitized request. No shell, coordinator, writes or grants."""
import argparse
from collections import defaultdict
import json
import re
import unicodedata

from prepare import ROOT, REG, ROLES, checksum, read

SHARED = "agents/shared/"
ENGINEERING = "docs/engineering/"
EX = "docs/management/execution/"
INDEX = ROOT / "docs/execution/execution-index.json"


def normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    text = re.sub(r"(?<=\w)['’‘ʼ](?=\w)", "", text)
    text = re.sub("[أإآٱ]", "ا", text.replace("ى", "ي"))
    text = re.sub("[ـً-ْ]", "", text)
    return " ".join(re.findall(r"[^\W_]+", text))


def article(word):
    """Compare Arabic dictionary words with or without the definite article."""
    return re.sub(r"^ال(?=[ء-ي]{2,}$)", "", word)


def load():
    r = read(REG)
    ix = read(INDEX)
    aliases = read(ROOT / EX / "ROUTING-MAP.json")
    if (set(aliases) != set(r["workPackages"]) or ix["candidate"] != r["metadata"]["head"]
            or ix["sourceHash"] != checksum(r)):
        raise ValueError("Routing inventory drift. Reconcile with PM.")
    phrases, paths, sources = (defaultdict(set) for _ in range(3))
    units = r["execution"]["units"]
    for key, p in r["workPackages"].items():
        for name in aliases[key] + [p["displayNameAr"]]:
            phrases[" ".join(article(w) for w in normalize(name).split())].add(key)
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
    # Derive namespaces for short forms like UI-001 from real issue and unit IDs.
    prefixes = {key.partition("-")[0].upper() for key in (*r["issues"], *units)}
    return r, ix, phrases, paths, sources, identifiers, prefixes


# A qualified ID that fails resolution must not silently fall back to a word match.
ID_LIKE = re.compile(
    r"(?:\d{3}:|[\w-]+:(?:T|FR-|SC-|AC-)\d|T\d{3}|B\d+\b|"
    r"(?:X|REQ|PM|INF|SUITE|ADD|AC)-(?=[a-z-]*\d)|[a-z]+-\d{3}-(?:T|AC|FR|SC)|"
    r"[a-z]+-(?:ACCEPT|DELIVER|ASSESS)\b).*", re.I)
STATION = re.compile(
    r"(?:(?<![\w-])(?:spec(?:ification)?|station|المحطة|محطة|مواصفة|المواصفة)[ #:-]*"
    r"|specs/|(?<![\w:-]))(\d{3})\b(?!-T\d)", re.I)


def package_code(token, raw):
    """Qualified package:CODE selectors are handled separately and always win."""
    q = normalize(raw)
    if token == "OFF" and re.search(r"\b(?:turn|switch|shut|power) (?:\w+ )?off\b", q):
        return False
    if token == "QR" and re.search(r"attendance|حضور", q):
        return bool(re.search(r"guest|ضيف", q))
    if token == "REST" and re.search(r"\brest (?:api|endpoint|client|service)s?\b", q):
        return False
    if token == "ID" and re.search(
            r"\b(?:order|user|customer|tenant|branch|product|task|item|invoice|request|payment|session|store|company|employee|transaction|receipt|record|unit|shift|sale|table|device|file|account|stock|reference|cashier|client|merchant|staff|sku|warehouse|location)(?:s|es)? id\b", q):
        return False
    return True


def references(ctx, raw):
    r, _, _, paths, sources, identifiers, prefixes = ctx
    packages, ids, exact, unknown = set(), set(), [], []
    supplemental = set()
    for token in re.findall(r"[\w.:/\\\[\]()@-]+", raw):
        token = token.strip("(),.:").replace("\\", "/")
        if token.startswith("[") and token.endswith("]"):
            token = token[1:-1]
        if "/" in token:
            packages.update(paths.get(token.casefold().removeprefix("./"), ()))
            continue
        if token.startswith("و") and (
                token[1:] in r["workPackages"] or token[1:].casefold() in identifiers
                or token[1:].partition(":")[0] in r["additionalStations"]
                or ID_LIKE.fullmatch(token[1:])):
            token = token[1:]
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
        elif token in r["workPackages"] and package_code(token, raw):
            packages.add(token)
        elif token.lower().startswith(("module:", "package:")):
            kind, key = token.lower().split(":", 1)
            if kind == "module" and key in r["modules"]:
                packages.update(r["modules"][key]["packages"])
            elif kind == "package" and key.upper() in r["workPackages"]:
                packages.add(key.upper())
            else:
                unknown.append(token)
        elif token.partition(":")[0] in r["additionalStations"]:
            sid = token.partition(":")[0]
            supplemental.add(sid)
            station = r["additionalStations"][sid]
            canonical = next((code for field in ("tasks", "requirements", "acceptance")
                              for code in station[field] if code.casefold() == token.casefold()), None)
            if token == sid or canonical:
                exact.append(canonical or sid)
            else:
                unknown.append(token)
        elif ID_LIKE.fullmatch(token) or (
                token.partition("-")[0].upper() in prefixes
                and re.fullmatch(r"(?i)[a-z]+-(?:[a-z]+-)?\d+.*", token)):
            unknown.append(token)
    for match in STATION.finditer(raw):
        sid = match[1]
        if sid in r["additionalStations"]:
            supplemental.add(sid)
        elif match[0] != sid or raw == sid:
            if sid in r["specifications"]:
                packages.update(r["specifications"][sid]["packages"])
                exact.append(sid)
            else:
                unknown.append(sid)
    packages.update(r["execution"]["units"][uid]["packageId"] for uid in ids)
    return packages, sorted(ids), exact, unknown, sorted(supplemental)


def split_conjunctions(phrases, query):
    """Recognize joined package mentions without splitting roots such as وردية."""
    if "و" not in query:
        return query
    starts = {phrase.partition(" ")[0] for phrase in phrases}

    def separate(match):
        word = match[0]
        if word not in starts and article(word[1:]) in starts:
            return "و " + word[1:]
        return word

    return re.sub(r"\bو[ء-ي]{3,}\b", separate, query)


def phrase_matches(phrases, query):
    """Keep longest spans, preserving other mentions even if their labels overlap."""
    words = [article(word) for word in query.split()]
    bound = max(len(p.split()) for p in phrases)
    found = set()
    start = 0
    while start < len(words):
        word = words[start]
        forms = {word}
        # Common Egyptian conjunctions and prepositions. Only accept dictionary hits.
        if re.fullmatch(r"[ء-ي]{4,}", word):
            bare = re.sub(r"^[وف]", "", word)
            forms.update(article(form) for form in (bare, re.sub(r"^[بل]", "", bare),
                                                    re.sub(r"^لل", "", bare)))
        for end in range(min(start + bound, len(words)), start, -1):
            matches = set()
            for form in forms:
                phrase = " ".join([form, *words[start+1:end]])
                matches.update(phrases.get(phrase, ()))
            if matches:
                found.update(matches)
                start = end
                break
        else:
            start += 1
    return found


def leads(ctx, raw, query):
    r, _, phrases, *_ = ctx
    if raw.lower() in r["modules"]:
        return set(r["modules"][raw.lower()]["packages"])
    if raw.upper() in r["workPackages"]:
        return {raw.upper()}
    found = phrase_matches(phrases, query)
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
    if re.search(r"\b(?:talabat|deliveroo|طلبات دوت كوم)\b", query) and external_connector(query):
        found.add("PLAT")
    if "ATT" in found and re.search("qr|حضور", query) and not re.search("guest|ضيف", query):
        found.difference_update({"QR", "POS"})
    for specific, generic in (("QR","REST"), ("SALQA","SALON"), ("RESTQA","REST"), ("PROV","PAY"),
                              ("PLAT","DEL"), ("LEDGER","STOCK"), ("FIFO","STOCK"),
                              ("HAND","OFF"), ("UOFF","OFF"), ("UOFF","UNIT"), ("UOFF","CHECK"),
                              ("CHECK","POS")):
        if specific in found and not re.search("رصيد الدفتر|against|مع حركات", query) and not re.search(r"\b(and|vs|versus|or|مع|ولا|او|و)\b", query):
            found.discard(generic)
    if len(found) > 1 and not re.search(r"\b(and|or|vs|مع|ولا|او|و)\b", query):
        found.discard("PERF")
    return found


# A test run needs execution authority. It is distinct from a production edit.
ACTIVATION = re.compile(
    r"\b(?:(?:re)?activate|activation|enable|unfreeze|(?:re)?start|make (?:\w+ ){1,8}active|"
    r"(?:خلي|اجعل) (?:\w+ ){1,8}(?:نشطة|نشط|فعالة|فعال)|(?:turn|switch|power) (?:\w+ ){0,6}on|"
    r"[وف]?(?:تفعيل|(?:فعل|شغل|نشط)(?:ها|ه|هم)?|تشغيل|ابدا|تنشيط|فتح|افتح))\b")
EDIT = re.compile(
    r"\b(?:fix|repair|implement|complete|create|add|improve|update|build|edit|modify|change|write|"
    r"move|design|set|allow|(?:turn|switch|power) (?:\w+ ){0,6}off|show (?:\w+ ){1,12}(?:on|in|inside) (?:\w+ ){0,5}(?:display|screen|page|receipt)|"
    r"delete|remove|disable|enable|skip|hide|show only|redact|mask|replace|refactor|rename|patch|"
    r"connect|integrate|link|activate|deactivate|toggle|adjust|migrate|configure|install|upgrade|"
    # Conjunction + imperative/present stem + optional object or beneficiary.
    r"[وف]?(?:(?:صلح|اصلح|عدل|نفذ|كمل|اكمل|ضيف|اضف|حسن|حدث|غير|احذف|امسح|عطل|فعل|الغي|شيل|"
    r"اربط|وصل|اخفي|بدل|استبدل|[انتي](?:ت?عدل|ت?صلح|ضيف|ت?حدث|ت?غير|حذف|ت?نفذ|ربط|لغي|عطل))"
    r"(?:ها|هم|ه|نا|ك|لي|لنا)?|"
    r"(?:[بل]?(?:ال)?|لل)(?:تعديل|اصلاح|اضافة|تحديث|تغيير|حذف|تنفيذ|تحسين|الغاء|تعطيل|ربط)))\b")
EXECUTE = re.compile(
    r"\b(?:reverse|retry|recover|reduce|record|deploy|release|pull|push|merge|run|execute|claim|"
    r"resume|continue|start|قلل|استانف|اعد محاولة|اعمل|شغل|انشر|ارفع|اسحب|ابدا)\b")
TEST_COMMAND = re.compile(
    r"^(?:please |can you |could you |ممكن |لو سمحت )?(?:test|verify|retest|اختبر|جرب|تاكد)\b")
CONNECTOR = re.compile(
    r"\b(?:live|webhooks?|connectors?|connect(?:ed|ing)?|integrat(?:e|ed|ion)|sync|polling|"
    r"link(?:ed|ing)?|external api|provider api|ربط مباشر|"
    r"مباشر[ة]?|تلقائي[ة]?|ربط|اربط|وصل|تكامل|مزامنة)\b")


def external_connector(query):
    """Manual orders may come from third parties without a live connection."""
    if CONNECTOR.search(query):
        return True
    api = re.search(r"\b(?:apis?|واجهة برمجة)\b", query)
    if api and re.search(r"\b(?:talabat|deliveroo|طلبات دوت كوم)\b", query):
        return True
    third_party = re.search(r"\b(?:third party|جهة خارجية|طرف ثالث)\b", query)
    manual = re.search(r"\b(?:manual|manually|اليدوي|يدوي|يدويا|يدوية)\b", query)
    return bool(third_party and (api or not manual))


QUESTION = re.compile(
    r"^(?:please |ممكن |لو سمحت )?(?:why|how|what|where|when|which|explain|describe|(?:show|tell)(?: me)? how|"
    r"does|do|is|are|should|would|can|could|will|did|was|were|"
    r"اشرح|اشرحلي|فهمني|ليه|ازاي|ايه|فين|هل|لماذا|كيف|ما هو|ما هي)\b")
READ_ONLY = re.compile(r"\b(?:read only|without (?:changes|edits|modifying)|no (?:edits?|changes?|modifications?)|بدون تعديل|من غير تعديل|للقراءة فقط|قراءة فقط)\b")
NEGATION = re.compile(
    r"\b(?:do not|dont|never|not|no|shouldnt|should not|cant|cannot|can not|mustnt|must not|"
    r"wouldnt|wont|isnt|arent|couldnt|ما ?ت\w+ش|مت\w+ش|لا ت\w+|مش عايز|مش محتاج|مفيش|لا اريد|بلا تعديل)\b")


def change_requested(raw, guarded):
    """Evaluate commands per clause. All mentions still inform package selection."""
    segments = re.split(r"[,،;؛.!?؟\n]|\b(?:but|then|لكن|ثم|وبعدين)\b", raw, flags=re.I)
    clauses = [text for segment in segments if (text := normalize(segment))]
    # A final standalone restriction applies to the whole request.
    if clauses and READ_ONLY.fullmatch(re.sub(
            r"^(?:please|لو سمحت) | (?:please|لو سمحت|من فضلك)$", "", clauses[-1])):
        return False
    for clause in clauses:
        if not guarded or re.search(r"\b(?:مشكلة|خطا|اخطاء)\b", clause):
            clause = re.sub(r"\b[وف]?(?:افتح|فتح)\b", "عرض", clause)
        if re.search(r"\b(?:مشكلة|خطا|اخطاء)\b", clause):
            clause = re.sub(r"\b(?:تحدث|احدث|يتحدث)\b", "حصلت", clause)
        clause = re.sub(r"\b(?:do not|dont|never) forget to\b", "", clause).strip()
        clause = re.sub(r"^(?:please )?(?:can|could|would) you (?:please )?", "", clause)
        clause = re.sub(r"\bاعمل (?:مراجعة|فحص|تحليل)\b", "راجع", clause)
        clause = re.sub(r"\badd ons?\b", "addon", clause)
        if READ_ONLY.search(clause):
            continue
        action = NEGATION.split(clause, maxsplit=1)[0]
        # Preserve shared negatives and questions such as "How do I edit and test?".
        # A follow-up imperative can be joined to a question or a review.
        if re.match(r"^(?:can|should|could|would|do|will) (?:i|we)\b", action):
            continue
        if QUESTION.search(action) or re.match(
                r"^(?:review|inspect|investigate|plan|راجع|افحص|تقييم|مراجعة|فحص|عرض|وريني|(?:عايز |محتاج )?اشوف)\b", action):
            if re.search(r"\b(?:how|whether|كيف|ازاي|طريقة|كيفية)\b", action):
                continue
            # Use the same command vocabulary after conjunctions as at the start.
            parts = re.split(r"\s+(?:and\s+|و(?=[ء-ي]))", action)
            if any(pattern.match(part) for part in parts[1:]
                   for pattern in (EDIT, EXECUTE, TEST_COMMAND, ACTIVATION)):
                return True
            continue
        if any(pattern.search(action) for pattern in (EDIT, EXECUTE, TEST_COMMAND, ACTIVATION)):
            return True
    return False


def classify(q, packages, raw):
    def has(pattern):
        return re.search(r"\b(?:" + pattern + r")\b", q)

    mode = "change" if change_requested(raw, packages & {"STATION", "HOLD"}) else "read"
    rules = [
        ("production-g8", r"production(?! orders?\b)|deploy|prod server|go live|برودكشن|البرودكشن|انشر|سيرفر الانتاج"),
        ("reservation-conflict", "reserved|holds the reservation|locked file|concurrent edit|other writer|محجوز|محجوزة|بالتوازي"),
        ("recovery", "provider is unavailable|unavailable model|provider outage|model availability|استانف|provider failure|model unavailable|model failure|quota|rate limit|provider unavailable|interrupted|resume task|continue task|continue my|كمل من|انقطاع|الموديل|انقطع"),
        ("next-eligible", "next task|next eligible|next ready|المهمة التالية|التاسك الجاي|المهمة الجاية|اشتغل علي ايه"),
        ("decision", "structured hold|السلات المعلقة|g3|owner decision|business decision|قرار المالك"),
        ("dependency", "blocked|dependencies|dependency|cross portfolio|اعتماديات|موقوف|محظور"),
        ("release", "release acceptance|approve release|قبول الاصدار"),
        ("git-sync", "git|pull|sync master|update master|master branch|اسحب|حدث الماستر"),
        ("status", "project status|progress|project readiness|حالة المشروع|المشروع فين|وصلنا لفين|حاله المشروع|وضع المشروع"),
        ("documentation", "وثيقة|documentation|docs|readme|agents md|التوثيق|الوثائق"),
        ("scope-intake", r"unapproved|new scope|new unrelated|unsupported feature|live(?: \w+){0,3} (?:connector|integration)s?|غير معتمد|غير معتمدة|ربط مباشر"),
        ("explain", "explain|architecture|how does|(?:show|tell)(?: me)? how|اشرح|فهمني"),
        ("verify", "test|tests|retest|verify|regression|اختبر|اختبار|جرب|تاكد"),
        ("investigate", "review|inspect|investigate|debug|trace|bug|error|failed|inconsistency|راجع|افحص|مراجعة|فحص|حقق|مشكلة|خطا"),
    ]
    for intent, pattern in rules:
        if has(pattern) and not (intent == "explain" and mode == "change"):
            return intent, mode
    if has("continue|resume|كمل الشغل|استكمل المهمة") and not packages:
        return "recovery", mode
    return ("change" if mode == "change" else "lookup"), mode


def guides(q, packages, intent):
    paths = [SHARED + "REQUEST-ROUTING.md"]
    if packages or intent in {"change", "verify", "investigate", "explain"}:
        paths += [ENGINEERING + "ARCHITECTURE.md", ENGINEERING + "BUSINESS-INVARIANTS.md",
                  ENGINEERING + "TESTING.md", SHARED + "QUALITY-GATES.md"]
    if re.search(r"\b(ui|ux|frontend|screen|display|page|dashboard|rtl|واجهة|شاشة|لوحة|الواجهة|الشاشة)\b", q):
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
    q = split_conjunctions(ctx[2], normalize(raw))
    keys, ids, refs, unknown, supplemental = references(ctx, raw)
    explicit = bool(keys)
    if not explicit:
        keys = leads(ctx, raw, q)
    elif not re.search(r"(?:package:|module:|/)", raw, re.I) or re.search(r"\bو\b", q):
        # Resolve extra context, without treating components of exact IDs as ordinary words.
        rest = re.sub(r"(?i)\b(?:package|module):\S+|\S*/\S+", " ", raw)
        for ref in refs:
            rest = re.sub(r"(?<![\w:-])و?" + re.escape(ref) + r"(?![\w:-])", " ", rest, flags=re.I)
        other = leads(ctx, rest, split_conjunctions(ctx[2], normalize(rest)))
        if (re.search(r"\b(and|or|vs|with|مع|ولا|او|و)\b", q) or "+" in raw
                or ("UOFF" in other and keys == {"OFF"})):
            keys.update(other)
    intent, mode = ("lookup", "read") if raw.casefold() in {s.casefold() for s in refs} else classify(q, keys, raw)
    alerts = ["No admission or write authority from lookup"]
    if unknown:
        alerts.append("Unresolved ID. Confirm qualified source before selection.")
    if supplemental:
        if intent not in {"production-g8", "reservation-conflict"}:
            intent = "supplemental"
        for sid in supplemental:
            held = [ref for ref in refs if ref.startswith(sid + ":")]
            alerts.append(", ".join(held or [sid]) + " — " + r["additionalStations"][sid]["admission"])
    if intent in {"git-sync","documentation","status","next-eligible"} and not explicit:
        # Keep any applicable package guard even on support and continuation requests.
        keys = {key for key in keys if r["execution"]["packages"][key].get("restriction")}
    if "HOLD" in keys and re.search(r"\bhold button\b", q):
        # A UI label is not enough to identify a G3 release operation.
        keys.update(leads(ctx, raw, q))
    if intent in {"change", "lookup", "verify", "investigate", "explain"}:
        if "HOLD" in keys and mode == "change" and intent in {"change","verify","investigate"}:
            intent = "decision"
        elif "STATION" in keys and mode == "change" and ACTIVATION.search(q):
            intent = "decision"
        elif "PLAT" in keys and external_connector(q):
            intent = "scope-intake"
    if intent == "change" and not keys and not unknown:
        intent = "investigate" if re.search("fix|repair|صلح|اصلح|dashboard|شاشة", q) else "scope-intake"
    portfolio, role = "PM", "PM"
    if intent in {"status","explain","documentation"} and mode == "read" and not unknown:
        portfolio, role = "SUPPORT", None
    elif intent in {"lookup","verify","investigate","change"} and not unknown:
        if len(keys) == 1:
            key = next(iter(keys))
            roles = r["execution"]["packages"][key]["roles"]
            role = roles[-1] if intent == "verify" else roles[0]
            repair = mode == "change" and (intent != "verify" or bool(EDIT.search(q)))
            if ids:
                owners = {ix["units"][i]["role"] for i in ids}
                role = next(iter(owners)) if len(owners) == 1 else "PM"
                if repair and role.startswith("T"):
                    alerts.append("Tester unit cannot authorize a product fix. PM must admit a separate repair.")
                    role = "PM"
                elif intent == "verify" and role.startswith("D"):
                    alerts.append("Resolve separate independent test unit. No developer self-verification.")
                    role = "PM"
            elif intent == "verify" and repair:
                role = "PM"
                alerts.append("Separate implementation and independent verification before assignment.")
            elif repair and role.startswith("T"):
                role = "D2" if "D2" in roles else "D1"
                alerts.append("Separate PM-admitted repair required. Preserve tester independence.")
            portfolio = next((a.replace("AGENT-", "A") for a, group in r["primaryAgents"].items()
                              if role in group), "PM")
        elif not keys and mode == "read" and intent == "lookup":
            portfolio, role = "SUPPORT", None
    if len(keys) > 1 and intent in {"lookup","investigate","change"} and not unknown and not ids:
        lanes = {tuple(r["execution"]["packages"][k]["roles"]) for k in keys}
        if (mode == "read" or keys <= {"CHECK","MONEY","PAY"}) and lanes and all(set(lane) <= set(r["primaryAgents"]["AGENT-2"]) for lane in lanes):
            portfolio, role = "A2", None if mode == "read" else "D1"
        if re.search(r"\b(or|vs|versus|ولا|او)\b", q) or {"HAND","OFF"} <= keys:
            portfolio, role = "PM", "PM"
    if not keys and not unknown and intent == "investigate" and re.search(r"dashboard|لوحة التحكم|شاشة", q):
        portfolio, role = "A2", None
        alerts.append("Identify the existing screen and owning unit before assigning a role.")
    if intent == "verify" and len(keys) > 1:
        alerts.append("PM must split independent verification by package and tester role.")
    if len(keys) > 1:
        alerts.append("Multiple boundaries. Confirm interpretation, split work and serialize writers with PM.")
    if portfolio == "PM":
        alerts.append("Operator or PM resolution required: " + intent)
    if re.search(r"\b(migration|schema|ddl|drizzle|قاعدة البيانات)\b", q):
        alerts.append("PM migration allocation and exclusive reservation required.")
    for key in sorted(keys):
        plan = r["execution"]["packages"][key]
        for field in ("restriction", "closure"):
            if plan.get(field):
                alerts.append(f"{key} {field}: {plan[field]}")
        if r["workPackages"][key]["blockers"]:
            alerts.append(key + ": inspect " + ", ".join(r["workPackages"][key]["blockers"]))
    for i in ids:
        for field in ("holds", "awaiting", "missing"):
            if ix["units"][i][field]:
                alerts.append(f"{i}: inspect {field} in execution-index.json")
    return dict(intent=intent, mode=mode, portfolio=portfolio, role=role, admitted=False,
                packages=sorted(keys), units=ids, references=refs, unresolved=unknown, supplemental=supplemental,
                match="identifier/path" if explicit else "investigation leads",
                guides=guides(q, keys, intent), blockers=alerts)


def packet(ctx, result):
    """Keep the default answer short. Detailed evidence stays in contract.py."""
    r, ix, *_ = ctx
    out = dict(result, matches={}, contracts={})
    if result["supplemental"]:
        out["intake"] = r["additionalStations"][result["supplemental"][0]]["spec"]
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
            restriction=r["execution"]["packages"][key].get("restriction"),
            closure=r["execution"]["packages"][key].get("closure"),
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
    r, ix, _, _, sources, _, _ = ctx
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
        for field in ("restriction", "closure"):
            rule = r["execution"]["packages"][key].get(field)
            assert view[field] == rule
            assert not rule or any(rule in alert for alert in hit["blockers"]), key
        for path in [view["plan"], view["context"], *view["specs"].values(), *hit["guides"]]:
            assert (ROOT / path).is_file(), path
    for uid, u in r["execution"]["units"].items():
        hit = route(ctx, uid)
        assert hit["units"] == [uid] and hit["role"] == u["role"], uid
        assert hit["packages"] == [u["packageId"]] and not hit["admitted"], uid
        assert hit["portfolio"] == ix["units"][uid]["primary"].replace("AGENT-", "A"), uid
        assert ix["units"][uid]["allowedWrites"] == [], uid
        if u["role"].startswith("T"):
            assert route(ctx, "fix " + uid)["role"] == "PM", uid
    for sid, station in r["additionalStations"].items():
        for field in ("tasks", "requirements", "acceptance"):
            for code in station[field]:
                hit = route(ctx, f"Implement {code} for ORG")
                assert sid in hit["supplemental"] and hit["role"] == "PM", code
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
