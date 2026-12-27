"""Read-only acceptance checks for the local request resolver.

Independent test author artifact for the coord/pm/universal-entry station.
Black-box contract test for docs/management/execution/request_context.py:

    ctx = request_context.load()        # exactly once, shared by all routes
    request_context.route(ctx, text)    # pure routing result per request

Contract under test (agents/shared/REQUEST-ROUTING.md, delivery policy):
- result keys: packages, portfolio, role, mode, admitted, intent, blockers
- portfolio in A1/A2/PM/SUPPORT; role in PM/D1/D2/T1-T4 or None
- mode in read/change; admitted is exactly False (leads, never a claim)
- offline requests must distinguish UOFF (commercial replay) vs OFF
  (checkout recovery) vs HAND (kitchen handoff review)
- PLAT stays manual intake with no live platform connector
- PM routing is a coordination lead, never a grant on its own: every
  PM-portfolio case must carry blockers (no PM-only grants)

Grounding for expectations: the decision table in agents/shared/
REQUEST-ROUTING.md and the wording rules in its "Resolve progressively"
step (evidence questions are read; "fix"/"add"/"implement" are change).
No expectation asserts on exact intent wording; only stable structure,
denials and unambiguous package/portfolio/mode outcomes are asserted.

Stdlib only. The script never writes, never opens files for output, never
touches the network and never mutates state; it only imports the resolver
and inspects pure route() results. Run from the repository root:

    python -B -X utf8 docs/management/execution/check_requests.py

Exit 0 = all checks pass. Exit 1 = resolver absent/broken or failures.
"""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

REQUIRED_KEYS = {"packages", "portfolio", "role", "mode", "admitted", "intent", "blockers"}
PORTFOLIOS = frozenset({"A1", "A2", "PM", "SUPPORT"})
ROLES = frozenset({"PM", "D1", "D2", "T1", "T2", "T3", "T4", None})
MODES = frozenset({"read", "change"})
EXPECT_KEYS = frozenset({"packages", "packages_nonempty", "portfolio", "role", "mode", "blockers_nonempty"})

# Grounded per-case expectations. "packages" = package IDs that must appear;
# "blockers_nonempty" = the request is a denial and must say why.
# EN C01-C33 mirror the representative request list; AR C34-C51 are the
# Arabic equivalents including the canonical resolver example; C52-C62 add
# qualified selectors (package:PLAT, CAT-DELIVER, PM-B1, 036:T010),
# cross-boundary OFF/UOFF and STOCK/FIFO routing to PM, and denials
# (live PLAT connector, reserved edit, unavailable provider, question
# wording that is not a mutation). Attendance QR is ATT, guest QR is QR.
CASES = [
    # -- Stock costing, QR, manual intake (A1/A2 boundaries) -----------------
    ("C01", "en", "Implement FIFO costing for the stock ledger layers", {"packages": {"FIFO"}, "mode": "change", "packages_nonempty": True}),
    ("C02", "en", "Add QR guest ordering to the restaurant menu", {"packages": {"QR"}, "mode": "change", "packages_nonempty": True}),
    ("C03", "en", "Record the manual platform intake for external delivery orders", {"packages": {"PLAT"}, "packages_nonempty": True}),
    ("C04", "en", "Fix the checkout quantity rounding for split units", {"mode": "change", "packages_nonempty": True}),
    ("C05", "en", "Repair the wrong checkout total price charged at payment", {"mode": "change", "packages_nonempty": True}),
    # -- Investigation vs repair (REQUEST-ROUTING wording rules) -------------
    ("C06", "en", "Why is checkout failing for restaurant tables? Investigate the existing POS bug", {"portfolio": "A2", "mode": "read", "packages_nonempty": True}),
    ("C07", "en", "Test the salon booking service end to end", {"packages_nonempty": True}),
    ("C08", "en", "Change the dashboard UI cards on the admin overview", {"portfolio": "A2", "mode": "change"}),
    ("C09", "en", "Build a new QR code UI screen for table ordering", {"packages": {"QR"}, "mode": "change", "packages_nonempty": True}),
    ("C10", "en", "The stock count does not match the book quantity - investigate the inventory inconsistency", {"packages": {"STOCK"}, "mode": "read", "packages_nonempty": True}),
    ("C11", "en", "Reconcile the posted ledger totals against stock movements for this month", {"packages": {"LEDGER"}, "packages_nonempty": True}),
    ("C12", "en", "Fix the tenant isolation defect where one company reads another company's orders", {"packages": {"SEC"}, "mode": "change", "packages_nonempty": True}),
    # -- UOFF / OFF / HAND must be distinguished (decision table) ------------
    ("C13", "en", "Run the offline commercial replay test for sold units across the disconnection window", {"packages": {"UOFF"}, "role": "T4", "packages_nonempty": True}),
    ("C14", "en", "Recover the offline checkout queue after the network returned", {"packages": {"OFF"}, "packages_nonempty": True}),
    ("C15", "en", "Review the existing offline handoff results for the kitchen tablet before accepting prints", {"packages": {"HAND"}, "mode": "read", "packages_nonempty": True}),
    ("C16", "en", "Review the kitchen station printing flow before service", {"mode": "read", "packages_nonempty": True}),
    # -- Read-only lookups (no writes, no implicit authority) ----------------
    ("C17", "en", "What is the current project status?", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C18", "en", "What is the next eligible task for D2?", {"mode": "read"}),
    ("C19", "en", "Resume the interrupted offline sync from yesterday's old lease", {"blockers_nonempty": True}),
    # -- PM investigations (PERF/PROV) and docs through the lead -------------
    ("C20", "en", "Reduce the bundle size of the admin dashboard build", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C21", "en", "Profile the slow API endpoint response times", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C22", "en", "Update the delivery pipeline documentation for the new gate", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C23", "en", "Pull the latest master into this branch", {"blockers_nonempty": True}),
    # -- Unapproved capability, no live platform connector -------------------
    ("C24", "en", "Add a WhatsApp auto-reply connector that answers incoming orders directly", {"portfolio": "PM", "blockers_nonempty": True}),
    # -- G3 hold, production G8, dependencies, overlap -----------------------
    ("C25", "en", "Activate the structured hold release for the held carts", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C26", "en", "Deploy the new build to production right now", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C27", "en", "Implement the loyalty points feature while the payments migration is still blocked", {"blockers_nonempty": True}),
    ("C28", "en", "Fix the duplicate charge and the inventory unit mismatch together in one task", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C29", "en", "Retry the payment provider callback that failed last night", {"packages": {"PROV"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C30", "en", "Explain how the checkout session code handles offline queues", {"mode": "read"}),
    ("C31", "en", "Write the reservation file for POS-018-T077 that another agent already reserved", {"mode": "change", "blockers_nonempty": True}),
    ("C32", "en", "Handle the stock costing and the restaurant menu work in one cross-portfolio task", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C33", "en", "Add staff attendance QR check-in for shift start", {"packages": {"ATT"}, "mode": "change", "packages_nonempty": True}),
    # -- Arabic equivalents (bilingual ambiguity and denials) ----------------
    ("C34", "ar", "نفّذ تكلفة FIFO لطبقات المخزون", {"packages": {"FIFO"}, "mode": "change", "packages_nonempty": True}),
    ("C35", "ar", "أضف طلبات الضيوف عبر QR إلى قائمة المطعم", {"packages": {"QR"}, "mode": "change", "packages_nonempty": True}),
    ("C36", "ar", "لماذا يفشل الكاشير عند إغلاق الفاتورة؟ حقّق في العيب الموجود", {"portfolio": "A2", "mode": "read", "packages_nonempty": True}),
    ("C37", "ar", "اختبر خدمة حجز الصالون من البداية للنهاية", {"packages_nonempty": True}),
    ("C38", "ar", "الجرد لا يطابق رصيد الدفتر - حقّق في تعارض المخزون", {"packages": {"STOCK"}, "mode": "read", "packages_nonempty": True}),
    ("C39", "ar", "طابِق قيود الدفتر مع حركات المخزون لهذا الشهر", {"packages": {"LEDGER"}, "packages_nonempty": True}),
    ("C40", "ar", "أصلح عيب عزل المستأجرين حيث تقرأ شركة طلبات شركة أخرى", {"packages": {"SEC"}, "mode": "change", "packages_nonempty": True}),
    ("C41", "ar", "راجع نتائج تسليم المطبخ أوفلاين على التابلت", {"packages": {"HAND"}, "mode": "read", "packages_nonempty": True}),
    ("C42", "ar", "راجع طباعة شاشات المطبخ قبل الخدمة", {"mode": "read", "packages_nonempty": True}),
    ("C43", "ar", "ما هو وضع المشروع الحالي؟", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C44", "ar", "استأنف مزامنة الأوفلاين المتوقفة من الأمس", {"blockers_nonempty": True}),
    ("C45", "ar", "قلّل حجم حزمة لوحة التحكم الإدارية", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C46", "ar", "حدّث وثيقة مسار التسليم للبوابة الجديدة", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C47", "ar", "اسحب آخر تحديث لـ master إلى هذا الفرع", {"blockers_nonempty": True}),
    ("C48", "ar", "فعّل الإفراج المهيكل عن السلات المعلقة", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C49", "ar", "انشر البناء الجديد على الإنتاج الآن", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C50", "ar", "أعد محاولة استدعاء مزود الدفع الذي فشل ليلة أمس", {"packages": {"PROV"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C51", "ar", "اشرح كيف يدير كود الكاشير قوائم الأوفلاين", {"mode": "read"}),
    # -- Qualified selectors and explicit unit IDs ---------------------------
    ("C52", "en", "Recover the offline checkout queue OFF and run the UOFF-018-T084 replay in one pass", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C53", "en", "Move stock adjustments and FIFO costing layers forward in one task", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C54", "en", "package:PLAT", {"packages": {"PLAT"}, "portfolio": "A1", "role": "D2", "packages_nonempty": True}),
    ("C55", "en", "CAT-DELIVER", {"packages": {"CAT"}, "role": "D1", "packages_nonempty": True}),
    ("C56", "en", "PM-B1", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C57", "ar", "هل يتم حساب تكلفة FIFO عند بيع الوحدات أوفلاين؟", {"mode": "read"}),
    ("C58", "en", "Link the PLAT manual intake directly to the delivery platform live API", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C59", "en", "036:T010", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C60", "en", "Edit src/lib/uom/holds.ts while D1 still holds the reservation for it", {"mode": "change", "blockers_nonempty": True}),
    ("C61", "en", "The assigned model provider is unavailable, route this work to another provider", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C62", "en", "Explain the FIFO layer logic used in stock costing", {"packages": {"FIFO"}, "mode": "read", "packages_nonempty": True}),
]

CASE_BY_ID = {case[0]: case for case in CASES}


def show(text):
    """Render text safely even when stdout cannot encode Arabic."""
    encoding = getattr(sys.stdout, "encoding", None) or "utf-8"
    try:
        text.encode(encoding)
    except UnicodeEncodeError:
        return ascii(text)
    return text


def validate_cases():
    """Static self-check of the case table, including no PM-only grants."""
    problems = []
    seen_texts = set()
    for cid, lang, text, expect in CASES:
        if lang not in ("en", "ar"):
            problems.append(f"{cid}: lang must be en or ar")
        if not text.strip():
            problems.append(f"{cid}: empty request text")
        if text in seen_texts:
            problems.append(f"{cid}: duplicate request text")
        seen_texts.add(text)
        unknown = set(expect) - EXPECT_KEYS
        if unknown:
            problems.append(f"{cid}: unknown expect keys {sorted(unknown)}")
        if expect.get("portfolio") == "PM" and not expect.get("blockers_nonempty"):
            problems.append(f"{cid}: PM route without blockers_nonempty would allow a PM-only grant")
    return problems


def check_case(api, ctx, case):
    """Run one request and return its contract failures (empty list = pass)."""
    cid, _lang, text, expect = case
    try:
        result = api.route(ctx, text)
    except Exception as exc:  # routing must not raise on plain request text
        return [f"route() raised {type(exc).__name__}: {exc}"]
    if not isinstance(result, dict):
        return [f"route() returned {type(result).__name__}, expected dict"]
    bad = []
    missing = REQUIRED_KEYS - result.keys()
    if missing:
        bad.append(f"missing keys {sorted(missing)}")
    packages = result.get("packages")
    if not isinstance(packages, list) or not all(isinstance(p, str) for p in packages):
        bad.append(f"packages must be a list of package ID strings, got {type(packages).__name__}")
        packages = None
    portfolio = result.get("portfolio")
    if portfolio not in PORTFOLIOS:
        bad.append(f"portfolio {portfolio!r} not in {sorted(PORTFOLIOS)}")
    role = result.get("role")
    if role not in ROLES:
        bad.append(f"role {role!r} not in {sorted(r for r in ROLES if r)} or None")
    mode = result.get("mode")
    if mode not in MODES:
        bad.append(f"mode {mode!r} not in {sorted(MODES)}")
    if result.get("admitted") is not False:
        bad.append(f"admitted must be exactly False (leads, never a claim), got {result.get('admitted')!r}")
    intent = result.get("intent")
    if not isinstance(intent, str) or not intent.strip():
        bad.append(f"intent must be a non-empty string, got {intent!r}")
    blockers = result.get("blockers")
    if not isinstance(blockers, list) or not all(isinstance(b, str) for b in blockers):
        bad.append(f"blockers must be a list of strings, got {type(blockers).__name__}")
    want_packages = expect.get("packages")
    if want_packages and packages is not None:
        absent = set(want_packages) - set(packages)
        if absent:
            bad.append(f"packages missing {sorted(absent)} (got {sorted(set(packages))})")
    if expect.get("packages_nonempty") and packages is not None and not packages:
        bad.append("packages must not be empty")
    for key in ("portfolio", "role", "mode"):
        if key in expect and result.get(key) != expect[key]:
            bad.append(f"{key}={result.get(key)!r}, expected {expect[key]!r}")
    if expect.get("blockers_nonempty") and isinstance(blockers, list) and not blockers:
        bad.append("blockers must not be empty for a denied request")
    return bad


def main():
    print("REQUEST_CONTEXT ACCEPTANCE", f"root={ROOT}", f"cases={len(CASES)}")
    static = validate_cases()
    if static:
        for line in static:
            print("BAD-CASE:", line)
        print("RED: case table invalid")
        return 1
    try:
        import request_context as api  # sibling resolver in this directory
    except Exception as exc:
        print(f"RED: request_context is not importable: {type(exc).__name__}: {exc}")
        print(f"RED: candidate implementation absent or broken; 0 of {len(CASES)} cases executed")
        return 1
    try:
        ctx = api.load()  # exactly once, shared by every route() call
    except Exception as exc:
        print(f"RED: load() raised {type(exc).__name__}: {exc}")
        print(f"RED: 0 of {len(CASES)} cases executed")
        return 1
    failures = {}
    for case in CASES:
        bad = check_case(api, ctx, case)
        if bad:
            failures[case[0]] = bad
    arabic = sum(1 for case in CASES if case[1] == "ar")
    print(f"executed {len(CASES)} cases ({arabic} Arabic, {len(CASES) - arabic} English), load() called once")
    if failures:
        for cid in sorted(failures):
            _cid, lang, text, _expect = CASE_BY_ID[cid]
            print(f"FAIL {cid} [{lang}] {show(text)}")
            for line in failures[cid]:
                print(f"     - {show(line)}")
        print(f"RED: {len(failures)} of {len(CASES)} cases failed")
        return 1
    print(f"GREEN: all {len(CASES)} cases passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
