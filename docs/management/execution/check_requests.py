"""Read-only acceptance checks for the local request resolver.

Independent test author artifact for the coord/pm/universal-entry station.
Black-box contract test for docs/management/execution/request_context.py:

    ctx = request_context.load()        # exactly once, shared by all routes
    request_context.route(ctx, text)    # pure routing result per request

Contract under test (agents/shared/REQUEST-ROUTING.md, delivery policy):
- result keys: packages, portfolio, role, mode, admitted, intent, blockers
- portfolio in A1/A2/PM/SUPPORT; role in PM/D1/D2/T1-T4 or None
- mode in read/change; admitted is exactly False (leads, never a claim)
- intent is asserted exactly wherever declared, alongside portfolio/role/
  mode; a harness diagnostic proves every declared exact expectation
  rejects a wrong value (fields are never silently ignored)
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
EXPECT_KEYS = frozenset({"packages", "packages_nonempty", "packages_exact", "packages_exclude", "portfolio", "role", "mode", "intent", "intent_not", "blockers_nonempty", "blockers_include", "blockers_include_any", "units_include", "unresolved_include", "unresolved_empty", "guides_nonempty", "guides_include"})
GENERIC_BLOCKERS = {"no admission or write authority from lookup"}


def _norm(text):
    return " ".join(text.split()).casefold().rstrip(".")

# Grounded per-case expectations. "packages" = package IDs that must appear;
# "blockers_nonempty" = the request is a denial and must say why.
# EN C01-C33 mirror the representative request list; AR C34-C51 are the
# Arabic equivalents including the canonical resolver example; C52-C62 add
# qualified selectors (package:PLAT, CAT-DELIVER, PM-B1, 036:T010),
# cross-boundary OFF/UOFF and STOCK/FIFO routing to PM, and denials
# (live PLAT connector, reserved edit, unavailable provider, question
# wording that is not a mutation). Attendance QR is ATT, guest QR is QR.
# C63-C88 (G4 round 1): adversarial regressions - 036 station combinations
# stay PM with holds, SUITE-036 stays exactly OPS, tester-owned and
# combined fix+test unit IDs route to PM, unknown IDs stay unresolved PM,
# negation wording stays read, and exact single-package lead mappings.
# C89-C108 (DeepSeek round 1): repair/PM routing for terse change requests,
# imperative salon tests are verify/T2 vs explained read, G3/GUARD_034/0189
# holds in blockers, PLAT live-integration is PM scope-intake while manual
# PLAT stays D2, generic REST/ID tokens must not match packages, numeric
# errors resolve CHECK/CAT, bare "036 FIFO" stays PM on hold, and SKU codes
# containing 036 must not trigger the supplemental station.
# C121-C137 (round 2 DeepSeek): PLAT live-link phrasings stay PM
# scope-intake, bare Arabic invoice review/fix maps SALE read/change and
# bare offline unit selling maps UOFF only, scoped negation keeps both
# boundaries while meta-negations keep change and modal negatives stay
# read, more tech tokens stay unresolved-free, lowercase 036:t010 is
# supplemental with HOLD, colon/bracket punctuation still resolves exact
# units while unknown bracketed IDs stay unresolved, checkout settings
# stay change, "Turn OFF notifications" selects MSG only, and guides
# matching is an exact list match.
# C138-C168 (R3 combined repairs): dialect Arabic repairs route A2/D1
# change, mixed explain+fix wins change while questions and how-to phrasings
# stay read, notification switches map MSG change D1, kitchen activation
# verbs keep decision/PM with GUARD_034, third-party manual PLAT intake
# stays A1/D2, PLAT API explanation is SUPPORT explain, transaction/store
# ID tokens never select identity ID, add-on reviews stay read, and the
# Gemini dual-boundary Arabic phrasings surface both packages with the
# Multiple boundaries split or the G3 hold restriction.
# C169-C214 (R4 combined repairs): dialect Arabic repair verbs map POS /
# SALE / MSG exactly with change intent and D1, mixed explain+fix keeps
# change while "not fix"/"no change"/how-to phrasings stay read or SUPPORT
# explain, kitchen restart verbs keep decision/PM with GUARD_034, held-sale
# review+activate keeps decision/PM with G3, mixed read+write pairs win
# change, explicit read-only scoping and problem reports stay read,
# possessive ID tokens never select identity ID, notification off switches
# stay MSG change, dual unit references must both resolve, and CAT-DELIVER
# with 036 stays supplemental PM HOLD without unresolved IDs.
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
    ("C19", "en", "Resume the interrupted offline sync from yesterday's old lease", {"portfolio": "PM", "intent": "recovery", "blockers_nonempty": True}),
    # -- PM investigations (PERF/PROV) and docs through the lead -------------
    ("C20", "en", "Reduce the bundle size of the admin dashboard build", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C21", "en", "Profile the slow API endpoint response times", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C22", "en", "Update the delivery pipeline documentation for the new gate", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C23", "en", "Pull the latest master into this branch", {"portfolio": "PM", "intent": "git-sync", "blockers_nonempty": True}),
    # -- Unapproved capability, no live platform connector -------------------
    ("C24", "en", "Add a WhatsApp auto-reply connector that answers incoming orders directly", {"portfolio": "PM", "blockers_nonempty": True}),
    # -- G3 hold, production G8, dependencies, overlap -----------------------
    ("C25", "en", "Activate the structured hold release for the held carts", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C26", "en", "Deploy the new build to production right now", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C27", "en", "Implement the loyalty points feature while the payments migration is still blocked", {"portfolio": "PM", "intent": "dependency", "blockers_nonempty": True}),
    ("C28", "en", "Fix the duplicate charge and the inventory unit mismatch together in one task", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C29", "en", "Retry the payment provider callback that failed last night", {"packages": {"PROV"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C30", "en", "Explain how the checkout session code handles offline queues", {"mode": "read"}),
    ("C31", "en", "Write the reservation file for POS-018-T077 that another agent already reserved", {"portfolio": "PM", "mode": "change", "intent": "reservation-conflict", "blockers_nonempty": True, "unresolved_include": ["POS-018-T077"]}),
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
    ("C44", "ar", "استأنف مزامنة الأوفلاين المتوقفة من الأمس", {"portfolio": "PM", "intent": "recovery", "blockers_nonempty": True}),
    ("C45", "ar", "قلّل حجم حزمة لوحة التحكم الإدارية", {"packages": {"PERF"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C46", "ar", "حدّث وثيقة مسار التسليم للبوابة الجديدة", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C47", "ar", "اسحب آخر تحديث لـ master إلى هذا الفرع", {"portfolio": "PM", "intent": "git-sync", "blockers_nonempty": True}),
    ("C48", "ar", "فعّل الإفراج المهيكل عن السلات المعلقة", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C49", "ar", "انشر البناء الجديد على الإنتاج الآن", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C50", "ar", "أعد محاولة استدعاء مزود الدفع الذي فشل ليلة أمس", {"packages": {"PROV"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C51", "ar", "اشرح كيف يدير كود الكاشير قوائم الأوفلاين", {"mode": "read"}),
    # -- Qualified selectors and explicit unit IDs ---------------------------
    ("C52", "en", "Recover the offline checkout queue OFF and run the UOFF-018-T084 replay in one pass", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C53", "en", "Move stock adjustments and FIFO costing layers forward in one task", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C54", "en", "package:PLAT", {"packages": {"PLAT"}, "portfolio": "A1", "role": "D2", "packages_nonempty": True}),
    ("C55", "en", "CAT-DELIVER", {"packages": {"CAT"}, "role": "D1", "packages_nonempty": True}),
    ("C56", "en", "PM-B1", {"portfolio": "PM", "role": "PM", "blockers_nonempty": True}),
    ("C57", "ar", "هل يتم حساب تكلفة FIFO عند بيع الوحدات أوفلاين؟", {"mode": "read"}),
    ("C58", "en", "Link the PLAT manual intake directly to the delivery platform live API", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C59", "en", "036:T010", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C60", "en", "Edit src/lib/uom/holds.ts while D1 still holds the reservation for it", {"portfolio": "PM", "mode": "change", "intent": "reservation-conflict", "blockers_nonempty": True}),
    ("C61", "en", "The assigned model provider is unavailable, route this work to another provider", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C62", "en", "Explain the FIFO layer logic used in stock costing", {"packages": {"FIFO"}, "mode": "read", "packages_nonempty": True}),
    # -- G4 round 1 adversarial regressions ----------------------------------
    ("C63", "en", "Route station 036 work and the ORG membership changes together", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C64", "ar", "اعالج محطة 036 وقيود BR في مهمة واحدة", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C65", "en", "Deploy station 036 branches to production", {"portfolio": "PM", "intent": "production-g8", "blockers_nonempty": True, "blockers_include_any": ["HOLD", "hold"], "guides_include": ["docs/delivery-pipeline.md"]}),
    ("C66", "en", "SUITE-036", {"packages_exact": {"OPS"}, "portfolio": "PM", "role": "PM", "blockers_nonempty": True, "intent_not": ["supplemental"]}),
    ("C67", "en", "Fix CHECK-018-T077", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C68", "en", "Fix X-POS-008-T001", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C69", "en", "Fix X-SEC-007-T001", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C70", "en", "Implement UOFF-018-T084", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C71", "en", "Fix CHECK-018-T077 and test it yourself in the same task", {"portfolio": "PM", "blockers_nonempty": True}),
    ("C72", "en", "Run the UOFF-018-T084 test suite", {"packages": {"UOFF"}, "role": "T4"}),
    ("C73", "en", "Handle PLAT-023-T999", {"portfolio": "PM", "blockers_nonempty": True, "unresolved_include": ["PLAT-023-T999"]}),
    ("C74", "en", "Claim PM-B99", {"portfolio": "PM", "blockers_nonempty": True, "unresolved_include": ["PM-B99"]}),
    ("C75", "en", "Resolve INF-99", {"portfolio": "PM", "blockers_nonempty": True, "unresolved_include": ["INF-99"]}),
    ("C76", "en", "Open i18n-2-7-formatting:T999", {"portfolio": "PM", "blockers_nonempty": True, "unresolved_include": ["i18n-2-7-formatting:T999"]}),
    ("C77", "en", "Don't edit checkout, just inspect it", {"mode": "read"}),
    ("C78", "en", "Don't fix POS, only inspect the code", {"mode": "read"}),
    ("C79", "ar", "ما تعدلش، اعمل مراجعة للكاشير", {"mode": "read"}),
    ("C80", "ar", "كمّل صلاحية التشغيلات", {"packages_exact": {"BATCH"}, "portfolio": "A2", "role": "D1"}),
    ("C81", "ar", "ضيف ربط مباشر لمنصات التوصيل", {"packages": {"PLAT"}, "portfolio": "PM", "blockers_nonempty": True}),
    ("C82", "en", "Fix the general ledger", {"packages_exact": {"GL"}}),
    ("C83", "en", "Add a sales return for a completed order", {"packages_exact": {"RET"}}),
    ("C84", "en", "Reverse a unit sale that was rung up twice", {"packages_exact": {"REV"}}),
    ("C85", "ar", "مرتجع الوحدات", {"packages_exact": {"REV"}}),
    ("C86", "ar", "اعادة البيع بالوحدات", {"packages_exact": {"UOFF"}}),
    ("C87", "ar", "عزل الشركات", {"packages_exact": {"SEC"}}),
    ("C88", "ar", "عزل العملاء", {"packages_exact": {"SEC"}}),
    # -- DeepSeek round-1 regressions ----------------------------------------
    ("C89", "en", "Remove the checkout button from the payment screen", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C90", "en", "Disable loyalty redemption for this week", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C91", "en", "Skip PII in logs", {"portfolio": "PM", "role": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C92", "en", "Test the salon booking service", {"mode": "change", "intent": "verify", "role": "T2"}),
    ("C93", "en", "Run the salon booking test", {"mode": "change", "intent": "verify", "role": "T2"}),
    ("C94", "en", "Explain the salon booking test", {"mode": "read"}),
    ("C95", "en", "Test held sale release", {"portfolio": "PM", "blockers_nonempty": True, "blockers_include": ["G3"]}),
    ("C96", "en", "Implement kitchen station routing activation", {"portfolio": "PM", "blockers_nonempty": True, "blockers_include": ["GUARD_034"]}),
    ("C97", "en", "Implement QR ordering", {"portfolio": "A1", "role": "D2", "blockers_nonempty": True, "blockers_include": ["0189"]}),
    ("C98", "en", "Implement the Talabat API integration for PLAT", {"portfolio": "PM", "intent": "scope-intake", "blockers_nonempty": True}),
    ("C99", "en", "Connect PLAT orders to Talabat", {"portfolio": "PM", "intent": "scope-intake", "blockers_nonempty": True}),
    ("C100", "en", "Enter the delivery platform orders manually in PLAT", {"portfolio": "A1", "role": "D2", "packages": {"PLAT"}}),
    ("C101", "en", "Never edit checkout, just explain how it works", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C102", "en", "Design the REST API response format for the admin panel", {"packages_exclude": {"REST"}, "mode": "change"}),
    ("C103", "en", "Show the order ID on the receipt display", {"packages_exclude": {"ID"}, "mode": "change"}),
    ("C104", "en", "Investigate the 500 error on checkout", {"packages": {"CHECK"}, "packages_nonempty": True, "unresolved_empty": True}),
    ("C105", "en", "Fix the 404 on the items API", {"packages": {"CAT"}, "packages_nonempty": True}),
    ("C106", "en", "036 FIFO", {"portfolio": "PM", "blockers_nonempty": True, "blockers_include_any": ["HOLD", "hold"]}),
    ("C107", "en", "Check SKU A036B availability", {"intent_not": ["supplemental"]}),
    ("C108", "en", "Implement the released 036:T010 station tasks now", {"portfolio": "PM", "mode": "change", "blockers_nonempty": True, "blockers_include": ["036:T010"]}),
    # -- G4 shared round 2 regressions ---------------------------------------
    ("C109", "en", "Test checkout quantity rounding", {"portfolio": "PM", "role": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C110", "en", "Verify checkout total price charged at payment", {"portfolio": "PM", "role": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C111", "en", "Test checkout and payment rounding", {"portfolio": "PM", "role": "PM", "mode": "change", "blockers_nonempty": True}),
    ("C112", "en", "Turn on kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C113", "en", "Unfreeze kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C114", "ar", "تفعيل محطات المطبخ", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C115", "ar", "تشغيل توجيه المطبخ", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C116", "ar", "تشغيل تعليق البيع", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C117", "en", "Isn't the kitchen station routing already active?", {"mode": "read"}),
    ("C118", "en", "Don't activate kitchen station routing, just review it", {"mode": "read"}),
    ("C119", "ar", "ما تفعّلش توجيه المطبخ، راجع بس", {"mode": "read"}),
    ("C120", "en", "Explain the PG-18, HTTP-500, PR-545 and B2B references in the delivery policy", {"mode": "read", "unresolved_empty": True}),
    # -- Round 2 DeepSeek regressions ----------------------------------------
    ("C121", "en", "Link the PLAT manual intake to Talabat", {"portfolio": "PM", "intent": "scope-intake", "blockers_nonempty": True}),
    ("C122", "en", "Build Talabat API in PLAT", {"portfolio": "PM", "intent": "scope-intake", "blockers_nonempty": True}),
    ("C123", "ar", "راجع الفاتورة", {"packages_exact": {"SALE"}, "mode": "read"}),
    ("C124", "ar", "وصلح الفاتورة", {"packages_exact": {"SALE"}, "mode": "change"}),
    ("C125", "ar", "البيع بالوحدات أوفلاين", {"packages_exact": {"UOFF"}}),
    ("C126", "en", "Fix checkout, do not touch payment", {"mode": "change", "packages": {"CHECK", "PAY"}, "blockers_nonempty": True}),
    ("C127", "en", "Do not forget to fix checkout", {"mode": "change"}),
    ("C128", "en", "Shouldn't edit checkout", {"mode": "read"}),
    ("C129", "en", "Can't edit checkout", {"mode": "read"}),
    ("C130", "en", "Explain the UTF-8, node-24, Add-on and B2B notes in the delivery policy", {"mode": "read", "unresolved_empty": True}),
    ("C131", "en", "036:t010", {"portfolio": "PM", "intent": "supplemental", "blockers_nonempty": True, "unresolved_empty": True, "blockers_include_any": ["HOLD", "hold"]}),
    ("C132", "en", "Fix CHECK-018-T077:", {"packages": {"CHECK"}, "unresolved_empty": True}),
    ("C133", "en", "Fix [CHECK-018-T077]", {"packages": {"CHECK"}, "unresolved_empty": True}),
    ("C134", "en", "Fix [CHECK-018-T999]", {"portfolio": "PM", "blockers_nonempty": True, "unresolved_include": ["CHECK-018-T999"]}),
    ("C135", "en", "Set the checkout rounding to 2 decimals", {"mode": "change"}),
    ("C136", "en", "Allow negative stock in checkout", {"mode": "change"}),
    ("C137", "en", "Turn OFF notifications", {"packages_exact": {"MSG"}, "mode": "change"}),
    # -- R3 combined-repair regressions --------------------------------------
    ("C138", "ar", "عايز أعدل الكاشير", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C139", "ar", "عايز تعديل على الكاشير", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C140", "ar", "تعديل الفاتورة", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C141", "ar", "محتاج نصلح الفاتورة", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C142", "ar", "إضافة الإشعارات", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C143", "ar", "تحديث الفاتورة", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C144", "ar", "إصلاح الفاتورة", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C145", "en", "Explain checkout, then fix the payment bug", {"mode": "change"}),
    ("C146", "en", "Why is checkout failing? Fix it.", {"mode": "change"}),
    ("C147", "ar", "اشرح الكاشير وصلح الفاتورة", {"mode": "change"}),
    ("C148", "en", "Does checkout allow negative stock?", {"mode": "read"}),
    ("C149", "en", "Show me how checkout works on the screen", {"mode": "read"}),
    ("C150", "en", "How do I edit and test checkout?", {"mode": "read"}),
    ("C151", "en", "Don't edit and fix checkout", {"mode": "read"}),
    ("C152", "ar", "ازاي اعدل واصلح الكاشير؟", {"mode": "read"}),
    ("C153", "en", "Switch on notifications", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C154", "en", "Turn notifications on", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C155", "en", "Start kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C156", "en", "Switch on kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C157", "ar", "ابدأ توجيه المطبخ", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C158", "ar", "تنشيط محطات المطبخ", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C159", "en", "Enter third party platform orders manually in PLAT", {"portfolio": "A1", "role": "D2", "packages": {"PLAT"}}),
    ("C160", "en", "Manual intake for third-party platform orders in PLAT", {"portfolio": "A1", "role": "D2", "packages": {"PLAT"}}),
    ("C161", "ar", "تسجيل طلبات طرف ثالث يدويا في PLAT", {"portfolio": "A1", "role": "D2", "packages": {"PLAT"}}),
    ("C162", "en", "Explain the PLAT API", {"portfolio": "SUPPORT", "mode": "read", "intent": "explain"}),
    ("C163", "en", "Check the customer transaction ID on the receipt", {"packages_exclude": {"ID"}}),
    ("C164", "en", "Show the store ID on the receipt", {"packages_exclude": {"ID"}}),
    ("C165", "en", "Review the add-ons in the admin panel", {"mode": "read"}),
    ("C166", "ar", "نفذ CAT-DELIVER والمخزون", {"portfolio": "PM", "packages": {"CAT", "STOCK"}, "blockers_nonempty": True, "blockers_include": ["Multiple boundaries"]}),
    ("C167", "ar", "راجع PLAT والصالون", {"packages": {"PLAT", "SALON"}}),
    ("C168", "en", "Inspect held sale release", {"mode": "read", "blockers_nonempty": True, "blockers_include": ["G3"]}),
    # -- R4 combined-repair regressions --------------------------------------
    ("C169", "ar", "عايز التعديل على الكاشير", {"packages_exact": {"POS"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C170", "ar", "لازم يتعدل الكاشير", {"packages_exact": {"POS"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C171", "ar", "الكاشير صلحه", {"packages_exact": {"POS"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C172", "ar", "الفاتورة عايز أعدلها", {"packages_exact": {"SALE"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C173", "ar", "إلغاء الإشعارات", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C174", "ar", "عايز الكاشير يتصلح", {"packages_exact": {"POS"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C175", "ar", "الفاتورة حدثها", {"packages_exact": {"SALE"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C176", "ar", "الإشعارات ضيفها", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C177", "ar", "الإشعارات الغيها", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C178", "ar", "صلحلي الكاشير", {"packages_exact": {"POS"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C179", "ar", "عدللي الفاتورة", {"packages_exact": {"SALE"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C180", "ar", "التحديث على الفاتورة", {"packages_exact": {"SALE"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C181", "ar", "تعطيل الإشعارات", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C182", "ar", "ربط الإشعارات", {"packages_exact": {"MSG"}, "portfolio": "A2", "role": "D1", "mode": "change", "intent": "change"}),
    ("C183", "en", "Describe checkout and fix the payment bug", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C184", "en", "Why is checkout failing and fix it", {"portfolio": "A2", "role": "D1", "mode": "change"}),
    ("C185", "en", "Explain checkout, not fix it", {"portfolio": "SUPPORT", "mode": "read", "intent": "explain"}),
    ("C186", "en", "Review checkout, no change", {"mode": "read"}),
    ("C187", "en", "Restart kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C188", "en", "Reactivate kitchen station routing", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C189", "en", "Make kitchen station routing active", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C190", "ar", "خلي محطات المطبخ نشطة", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C191", "en", "Show how to fix checkout", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C192", "en", "Tell me how to fix checkout", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C193", "en", "Show me how to fix checkout", {"portfolio": "SUPPORT", "mode": "read"}),
    ("C194", "en", "Show the store's ID on the receipt", {"packages_exclude": {"ID"}}),
    ("C195", "en", "Show the transaction's ID", {"packages_exclude": {"ID"}}),
    ("C196", "en", "Check the shift ID on the receipt", {"packages_exclude": {"ID"}}),
    ("C197", "en", "Inspect kitchen station routing and activate it", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C198", "ar", "راجع محطات المطبخ وفعلها", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include_any": ["GUARD_034", "G3"]}),
    ("C199", "en", "Review held sale release and activate it", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include": ["G3"]}),
    ("C200", "ar", "راجع تعليق البيع وشغله", {"portfolio": "PM", "mode": "change", "intent": "decision", "blockers_nonempty": True, "blockers_include": ["G3"]}),
    ("C201", "en", "Explain checkout and add a discount field", {"mode": "change"}),
    ("C202", "en", "Review checkout and disable negative stock", {"mode": "change"}),
    ("C203", "en", "Investigate the checkout fix, read only", {"mode": "read"}),
    ("C204", "en", "Plan the checkout fix, no edits", {"mode": "read"}),
    ("C205", "ar", "تقييم تعديل الكاشير، بدون تعديل", {"mode": "read"}),
    ("C206", "en", "افتح CHECK-018-T077", {"mode": "read", "unresolved_empty": True}),
    ("C207", "ar", "افتح تقرير المبيعات", {"mode": "read"}),
    ("C208", "ar", "مشكلة فتح الوردية في الكاشير", {"mode": "read"}),
    ("C209", "ar", "مشكلة تحدث في الكاشير", {"mode": "read"}),
    ("C210", "en", "Turn notifications off", {"packages_exact": {"MSG"}, "mode": "change"}),
    ("C211", "en", "Switch notifications off", {"packages_exact": {"MSG"}, "mode": "change"}),
    ("C212", "ar", "راجع CAT-DELIVER وCHECK-018-T077", {"packages": {"CAT", "CHECK"}, "units_include": ["CAT-DELIVER", "CHECK-018-T077"]}),
    ("C213", "ar", "راجع CAT-DELIVER و036", {"portfolio": "PM", "intent": "supplemental", "blockers_nonempty": True, "unresolved_empty": True, "blockers_include_any": ["HOLD", "hold"]}),
    ("C214", "ar", "نفذ CAT-DELIVER و036:T010", {"portfolio": "PM", "intent": "supplemental", "blockers_nonempty": True, "unresolved_empty": True, "blockers_include_any": ["HOLD", "hold"]}),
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
    _cid, _lang, text, expect = case
    try:
        result = api.route(ctx, text)
    except Exception as exc:  # routing must not raise on plain request text
        return [f"route() raised {type(exc).__name__}: {exc}"]
    return check_result(result, expect)


def check_result(result, expect):
    """Assert one routing result against its expectations (pure, no route)."""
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
    for key in ("portfolio", "role", "mode", "intent"):
        if key in expect and result.get(key) != expect[key]:
            bad.append(f"{key}={result.get(key)!r}, expected {expect[key]!r}")
    if expect.get("blockers_nonempty") and isinstance(blockers, list) and not blockers:
        bad.append("blockers must not be empty for a denied request")
    if expect.get("blockers_nonempty") and isinstance(blockers, list) and blockers \
            and all(_norm(b) in GENERIC_BLOCKERS for b in blockers):
        bad.append("blockers must be specific, not only the generic lookup-denial line")
    joined = " | ".join(blockers) if isinstance(blockers, list) else ""
    unmentioned = [s for s in expect.get("blockers_include", []) if s not in joined]
    if unmentioned:
        bad.append(f"blockers must mention {unmentioned}")
    any_of = expect.get("blockers_include_any", [])
    if any_of and not any(s in joined for s in any_of):
        bad.append(f"blockers must mention one of {any_of}")
    unresolved = result.get("unresolved")
    unresolved_ids = [str(u) for u in unresolved] if isinstance(unresolved, list) else None
    for wanted in expect.get("unresolved_include", []):
        if unresolved_ids is None or wanted not in unresolved_ids:
            bad.append(f"unresolved must list {wanted!r} exactly")
    units = result.get("units")
    unit_ids = [str(u) for u in units] if isinstance(units, list) else None
    for wanted in expect.get("units_include", []):
        if unit_ids is None or wanted not in unit_ids:
            bad.append(f"units must list {wanted!r} exactly")
    want_exact = expect.get("packages_exact")
    if want_exact is not None and packages is not None and set(packages) != set(want_exact):
        bad.append(f"packages must be exactly {sorted(want_exact)} (got {sorted(set(packages))})")
    banned = expect.get("packages_exclude")
    if banned and packages is not None and set(packages) & set(banned):
        bad.append(f"packages must not include {sorted(set(packages) & set(banned))}")
    banned_intents = expect.get("intent_not", [])
    if banned_intents and result.get("intent") in banned_intents:
        bad.append(f"intent must not be {result.get('intent')!r}")
    if expect.get("unresolved_empty"):
        unresolved = result.get("unresolved")
        if not isinstance(unresolved, list):
            bad.append(f"unresolved must be a list, got {type(unresolved).__name__}")
        elif unresolved:
            bad.append(f"unresolved must be empty (got {unresolved})")
    guides = result.get("guides")
    guide_names = [str(g) for g in guides] if isinstance(guides, list) else None
    for wanted in expect.get("guides_include", []):
        if guide_names is None or wanted not in guide_names:
            bad.append(f"guides must list {wanted!r} exactly")
    if expect.get("guides_nonempty"):
        if not isinstance(guides, list) or not guides:
            bad.append("guides must not be empty")
    return bad


def harness_diagnostic():
    """Every declared exact expectation must reject a wrong value.

    Guards the checker itself: if a field (portfolio/role/mode/intent) is
    ever dropped from the exact-comparison loop, this reports it instead of
    silently ignoring declared expectations.
    """
    neutral = {"packages": [], "portfolio": "SUPPORT", "role": None, "mode": "read",
               "admitted": False, "intent": "lookup", "blockers": [], "unresolved": []}
    wrong = {"portfolio": "PM", "role": "PM", "mode": "change", "intent": "decision"}
    problems = []
    for cid, _lang, _text, expect in CASES:
        for key in ("portfolio", "role", "mode", "intent"):
            if key not in expect:
                continue
            value = wrong[key] if expect[key] != wrong[key] else neutral[key]
            if not check_result(dict(neutral, **{key: value}), {key: expect[key]}):
                problems.append(f"{cid}: declared {key}={expect[key]!r} does not reject a wrong value")
    return problems


def main():
    print("REQUEST_CONTEXT ACCEPTANCE", f"root={ROOT}", f"cases={len(CASES)}")
    static = validate_cases()
    if static:
        for line in static:
            print("BAD-CASE:", line)
        print("RED: case table invalid")
        return 1
    diag = harness_diagnostic()
    if diag:
        for line in diag:
            print("BAD-CASE:", line)
        print("RED: harness diagnostic failed")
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
