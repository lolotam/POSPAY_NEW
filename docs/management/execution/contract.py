"""Resolve a concrete work contract for one execution unit from the canonical registry.

Read-only planning output derived only from docs/management/PROJECT-STATUS.json:
neither a lease, an assignment, a readiness claim nor evidence of execution.
Canonical original texts, source lines, amendments, package case design, paths
and test candidates stay registry references tagged unverified. Missing or
ambiguous evidence is listed in ``gaps`` instead of being invented; nothing here
marks a unit ready or complete. Offline standard library only; never imports
timeline.py; never writes the registry, tests or any other file.

CLI (from the repository root, Python 3.12, UTF-8, no bytecode):
    python -B -X utf8 docs/management/execution/contract.py UNIT-ID
    python -B -X utf8 docs/management/execution/contract.py --check

Importable (pass a prebuilt index when resolving many units; building the
index per call is linear in registry size and would be quadratic in a loop):
    from contract import load, build_index, resolve
    registry = load()
    contract = resolve(registry, build_index(registry), "X-SEC-007-T001")
"""
from collections import Counter
import argparse
import json
import re

from prepare import REG, ROLES, checksum, read

# Primary agent routing per unit role. AGENT-1 carries the new-development lane
# (D2 build, T4 independent verification); AGENT-2 carries existing-work lanes
# (D1 partial completion, T1/T2/T3 verification); PM units stay with PM.
# This constant is the fallback: when the registry carries `primaryAgents`,
# build_index derives the map from it and the registry wins.
PRIMARY = {"D2": "AGENT-1", "T4": "AGENT-1",
           "D1": "AGENT-2", "T1": "AGENT-2", "T2": "AGENT-2", "T3": "AGENT-2",
           "PM": "PM"}

# Phase policy mirroring the published execution views: same registry inputs,
# same routing, no competing source. Category 01/02/03/04 map to phases 03-06;
# packages without a category investigate under PM.
PHASES = {
    "01": ("01-BASELINE-SYNC", "Baseline", "Confirm selected blobs, provenance, migration chain and review route.",
           "Compare protected paths and upstream hashes. Run product checks on the candidate and reconcile recovery before publication.",
           "Independent reviews, CI, approved integration, seed verification and rollback receipt."),
    "02": ("02-ISSUES-RECONCILIATION", "Issue reconciliation", "Reproduce each source claim on the frozen product.",
           "Distinguish risks, historic evidence, owner decisions and failures. Route defects to the original PM unit.",
           "Document reproduced or rejected claim, bounded correction, independent retest and disposition."),
    "03": ("03-DONE-TESTED", "Regression", "Locate the exact historical receipt and limitations.",
           "Recreate original fixtures then repeat affected integrations and negative paths on candidate.",
           "Candidate-bound regression and device evidence accepted."),
    "04": ("04-DONE-UNTESTED", "Existing workflows", "Confirm current entry points and required fixtures.",
           "Exercise positive, rejected, cross-tenant and failure paths. Route confirmed defects only.",
           "Independent scenario evidence and defect retests accepted."),
    "05": ("05-PARTIALLY-IMPLEMENTED", "Complete existing work", "Compare source with missing behavior before any edit.",
           "Preserve working paths. PLAT retains D2/T4 and B. Author failing case separately.",
           "Bounded delta reviewed, independently tested and accepted after integration."),
    "06": ("06-NOT-STARTED", "New development", "Require approved original contract, analysis, slots and ownership.",
           "Prepare isolated failure cases before business logic. Integrate shared writers one at a time.",
           "Agreed business capability, safe rollout and independent acceptance."),
    "07": ("07-UNRESOLVED", "Investigations", "Name the single question and allowed environment.",
           "Gather missing evidence only. Defer, narrow or propose classified work.",
           "Record owner disposition and evidence. No implicit implementation."),
    "08": ("08-INTEGRATION-TESTING", "Integration", "Freeze a combined revision after relevant package handoffs.",
           "Reconcile replay, failure, money, stock and permissions across writers.",
           "Independent integrated results, regression and residual risk disposition."),
    "09": ("09-RELEASE-ACCEPTANCE", "Acceptance", "Collect candidate evidence, open risks and owner approvals.",
           "Verify ten exits individually, UAT and recovery. Preserve G8.",
           "All applicable exits signed on the exact candidate. Deployment is separate."),
}
CATEGORY_PHASE = {"01": "03", "02": "04", "03": "05", "04": "06", None: "07"}
# Completion stages from the delivery policy definition of done.
STAGES = ["Implementation or scope disposition", "Developer verification", "Independent review", "Independent testing",
          "Bug correction or evidenced N/A", "Retest or evidenced N/A", "Integration", "Acceptance"]
# Role policy summary (docs/management/TEAM.md). Titles come from the registry
# via prepare.ROLES; these constants add only the published lane facts.
ROLE_POLICY = {
    "PM": {"branch": "coord/pm/<unit>", "counterpart": "separate lead commits; PM owns closure",
           "boundaries": ["Prioritize, reconcile disputed evidence, triage gates and unclassified packages",
                          "Numbers migrations and merges only within separate authority",
                          "No production or irreversible action without explicit owner approval (G8)"]},
    "D1": {"branch": "dev/d1/<unit>", "counterpart": "T3, independent of D1",
           "boundaries": ["Close proven partial paths only; preserve working behavior",
                          "Deliver scoped diffs to the lead; never self-verify; never commit"]},
    "D2": {"branch": "dev/d2/<unit>", "counterpart": "T4, independent of D2",
           "boundaries": ["Build only approved missing capability behind an approved original contract, analysis, slots and ownership",
                          "Deliver scoped diffs to the lead; never self-verify; never commit"]},
    "T1": {"branch": "qa/t1/<unit>", "counterpart": "reports to PM",
           "boundaries": ["Recheck historical successes on the exact candidate SHA",
                          "Never implement or patch production code"]},
    "T2": {"branch": "qa/t2/<unit>", "counterpart": "reports to PM",
           "boundaries": ["Independently verify existing behavior on positive, rejected, cross-tenant and failure paths",
                          "Never implement or patch production code"]},
    "T3": {"branch": "qa/t3/<unit>", "counterpart": "independent of D1",
           "boundaries": ["Verify partial-path corrections independently",
                          "Never implement or patch production code"]},
    "T4": {"branch": "qa/t4/<unit>", "counterpart": "independent of D2",
           "boundaries": ["Verify new capabilities independently",
                          "Never implement or patch production code"]},
}
SHARED_RULES = ["Work inside granted scope only; preserve tenant and branch filters, exact money, lock order and idempotency.",
                "Hand off, never self-verify; an author never certifies their own work.",
                "At most three shared review rounds carried across handoff or rebase; each extra round needs owner approval.",
                "Record outcomes as PASSED / FAILED / BLOCKED / NOT_EXECUTED / INCONCLUSIVE against the exact tested SHA.",
                "A checkbox is never proof; missing, stale or inconclusive evidence stays open.",
                "Direct T3 assignments follow agents/shared/WORKFLOW.md. A lookup or historical checkpoint cannot authorize edits."]
EXCLUDED = ["Other packages and lanes: coordinate via inputs and shared boundaries; never duplicate a writer.",
            "Migration numbering, applied migration history and journal rewrites stay PM-owned; never renumber applied history.",
            "Historical evidence never credits a scoped pass; existing receipts are evidence only.",
            "Endpoints, privileges or schema beyond the cited specification need an explicit scope decision; no blanket permission.",
            "Production deployment, production migrations, secrets, spend and deployment settings require explicit owner approval (G8).",
            "Never inspect another worktree to infer abandonment; record a handover instead."]
DEVICE_PACKAGES = ("POS", "HAND", "STATION", "PRINT", "DISPLAY", "RESTQA", "ATT", "SALQA", "KDS", "OFF", "UOFF")
PROVIDER_PACKAGES = ("PAY", "PROV", "DEP", "BILL")
CHECKPOINT_TYPES = ("acceptance", "delivery", "evidence", "triage", "release-gate", "infrastructure")
IMPLEMENT_TYPES = ("build", "gap-review", "infrastructure")
ADMISSION = ("Planning contract only. Confirm the direct T3 assignment with the lead, "
             "including scope, actual dependencies and applicable approvals.")
UNVERIFIED = ("Registry references only. Existence and applicability on the current candidate are unverified here; "
              "resolve each item at the cited source before any change.")
EVIDENCE_DISCLAIMER = ("Historical evidence is separate and never credits a scoped pass. No execution result, "
                       "review receipt or acceptance is claimed by this contract.")


def load(path=REG):
    """Parse the canonical registry with duplicate-key and BOM handling."""
    return read(path)


def build_index(registry):
    """Build the O(1) lookup tables used by resolve. Call once per registry."""
    review = registry.get("readinessReview") or {}
    unresolved = registry.get("unresolved") or {}
    amendments_by_unit = {}
    for key, record in (review.get("taskAmendments") or {}).items():
        for unit_id in record.get("currentUnits") or []:
            amendments_by_unit.setdefault(unit_id, []).append(dict(record, key=key))
    issues_by_package = {}
    for issue_id, issue in (registry.get("issues") or {}).items():
        issues_by_package.setdefault(issue.get("package"), []).append(issue_id)
    primary_map = {role: agent for agent, roles in (registry.get("primaryAgents") or {}).items()
                   for role in roles or []}
    for role in ROLES:
        primary_map.setdefault(role, "PM")
    return {
        "units": registry["execution"]["units"],
        "packages": registry["workPackages"],
        "plans": registry["execution"]["packages"],
        "tasks": registry.get("tasks") or {},
        "requirements": registry.get("requirements") or {},
        "criteria": registry.get("acceptanceDefinitions") or {},
        "specs": registry.get("specifications") or {},
        "tests": registry.get("testFiles") or {},
        "issues": registry.get("issues") or {},
        "gates": registry.get("blockers") or {},
        "decisions": registry.get("decisions") or {},
        "zones": registry.get("sharedBoundaries") or {},
        "states": registry.get("states") or {},
        "modules": registry.get("modules") or {},
        "unresolved": unresolved,
        "gapActions": registry.get("gapActions") or {},
        "intakeFlags": review.get("intakeFlags") or {},
        "amendmentsByUnit": amendments_by_unit,
        "previousUnitMap": registry.get("previousUnitMap") or {},
        "noDirectTestOwner": set(unresolved.get("noDirectTestOwner") or []),
        "acceptanceWithoutTask": set(unresolved.get("acceptanceWithoutTask") or []),
        "ambiguousTaskLinks": set(unresolved.get("ambiguousTaskLinks") or []),
        "checkedExceptions": set(unresolved.get("checkedExceptions") or []),
        "primaryMap": primary_map or dict(PRIMARY),
        "issuesByPackage": issues_by_package,
    }


def _uniq(items):
    return sorted({str(i) for i in (items or []) if i not in (None, "")})


def _pretty(items):
    return ", ".join(_uniq(items)) or "none recorded"


def _policy_phase(unit, package, plan):
    key = unit["packageId"]
    if unit["id"].startswith("INF-"):
        return "01"
    if unit.get("issueId"):
        return "02"
    if unit.get("gateId"):
        return "09"
    if unit.get("phase") in ("integration", "acceptance") or (
            key in ("RESTQA", "STOREQA", "SALQA")
            and unit.get("taskType") in ("verify", "accept", "integration", "acceptance")):
        return "08"
    return CATEGORY_PHASE.get(package.get("category"), "07")


def _scenarios(key, package, plan):
    """Scenario scaffold from the published policy; nothing here invents a case."""
    rows = ["Functional · " + (plan.get("plannedProbe") or "no planned probe recorded"),
            "Integration · " + (package.get("acceptance") or "no package acceptance recorded")
            + " Check inputs " + _pretty(plan.get("inputs")) + " against the same revision.",
            "Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission."
            " Expect denial and no foreign changes.",
            "Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write"
            " or private error disclosure.",
            "Regression · Repeat the original behavior with a clean session and the affected downstream consumer."
            " Compare with approved reference evidence."]
    if set(package.get("blockers") or []) & {"B4", "B6", "B7", "B8", "B1"}:
        rows.append("Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical"
                    " stock and journals exactly once. Prove rollback under contention.")
    if key == "CHECK":
        rows.append("Historical 2R · Weighed and serial sales, exact SQL lock order, COGS and immutable price snapshot."
                    " Record teardown separately. Run returns and races separately.")
    if key == "HAND":
        rows.append("Historical 4C · Paired device handoff offline, retry after reconnect in both languages."
                    " Require one visible result. No original print sign-off.")
    if key in ("RESTQA", "STATION", "HAND", "PRINT"):
        rows.append("AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal"
                    " and original/reprint outcome. Compare the pinned red fixture at dc084d0f with the UTC-normalized"
                    " oracle. Device proof remains separate.")
    if key == "CAT":
        rows.append("UI-001 · 1,001 entries with tied names. Require the last authorized item exactly once and"
                    " preserve existing array callers.")
    return rows


def _environment(key, package, plan):
    checks = " ".join(plan.get("checks") or []).lower()
    env = ["Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only"]
    if "browser" in checks or package.get("pages"):
        env.append("desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch")
    if re.search("money|financial|ledger|stock|rollback|database|concurrency", checks):
        env.append("isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks")
    if key in DEVICE_PACKAGES:
        env.append("paired device, disconnect/reconnect and physical evidence where applicable")
    if key in PROVIDER_PACKAGES:
        env.append("approved provider sandbox and replayable synthetic callbacks")
    return env


def _clause(ids, source_map, states, fields):
    """Resolve canonical clause entries; report dangling links as gaps."""
    entries, dangling = [], []
    for ref in _uniq(ids):
        row = source_map.get(ref)
        if row is None:
            dangling.append(ref)
            continue
        entry = {"id": ref, "source": row.get("source"), "lines": row.get("lines"),
                 "original": row.get("original")}
        letter = row.get("status")
        if letter is not None:
            entry["status"] = letter
            entry["statusMeaning"] = states.get(letter)
        entry.update({name: row.get(name) for name in fields if row.get(name) not in (None, "")})
        entries.append(entry)
    return entries, dangling


def resolve(registry, index, uid):
    """Return the work-contract dict for one unit, or raise KeyError for an unknown ID.

    ``registry`` is the parsed registry dict and ``index`` the matching
    build_index() result (pass None to build one; prefer a prebuilt index in
    loops). Pure and deterministic: no filesystem, network, clock or RNG use.
    """
    if index is None:
        index = build_index(registry)
    units = index["units"]
    if uid not in units:
        raise KeyError(f"Unknown execution unit ID: {uid}")
    unit = units[uid]
    key = unit["packageId"]
    package = index["packages"].get(key) or {}
    plan = index["plans"].get(key) or {}
    states = index["states"]
    primary_map = index.get("primaryMap") or PRIMARY
    gaps = []

    def gap(code, detail, kind="missing"):
        gaps.append({"kind": kind, "code": code, "detail": detail})

    # --- unit and routing facts -------------------------------------------------
    phase_id = _policy_phase(unit, package, plan)
    phase_name, phase_entry, phase_steps, phase_exit = PHASES[phase_id][1:]
    role = unit.get("role")
    policy = ROLE_POLICY.get(role, {"branch": None, "counterpart": None, "boundaries": []})
    letter = unit.get("sourceState")
    if letter and letter != "I" and letter != "X":
        meaning = states.get(letter, "unregistered state letter")
        gap(f"existing-state-{letter}", f"source state {letter}: {meaning}; "
            "existing behavior is not fully supported on the pin", "ambiguous" if letter in ("U", "S", "Z") else "missing")
    if not (unit.get("objective") or "").strip():
        gap("missing-objective", "unit has no objective recorded")
    if not (unit.get("acceptance") or "").strip():
        gap("missing-acceptance", "unit has no acceptance expectation recorded")
    if not (unit.get("steps") or "").strip():
        gap("missing-steps", "unit has no steps recorded")
    if unit.get("owner") is None:
        gap("no-assignment", "planning queue has no owner; check the T3 brief and interactive checkpoint",
            "expected-absence")
    if unit.get("status") == "BLOCKED":
        gap("unit-blocked", "status BLOCKED; resolve the recorded blockers before admission", "hold")
    for blocker in _uniq(unit.get("blockers")):
        gap("unit-blocker", blocker, "hold")

    # --- canonical original clauses, lines and amendments -----------------------
    tasks, dangling_tasks = _clause(unit.get("originalTaskIds"), index["tasks"], states,
                                    ("baselineStatus", "flags", "assessment", "package"))
    for ref in dangling_tasks:
        gap("dangling-task", f"originalTaskIds reference {ref} is not registered in tasks")
    for entry in tasks:
        if entry["status"] in ("U", "N", "B", "D", "S", "Z"):
            gap(f"task-state-{entry['status']}", f"{entry['id']}: {entry.get('statusMeaning')}", "missing")
        if entry["id"] in index["ambiguousTaskLinks"]:
            gap("ambiguous-task-link", f"{entry['id']} is registered as an ambiguous task link; "
                "resolve the governing clause with PM before relying on it", "ambiguous")
    requirements, dangling_requirements = _clause(unit.get("requirementIds"), index["requirements"], states,
                                                  ("baselineStatus", "assessment", "package"))
    for ref in dangling_requirements:
        gap("dangling-requirement", f"requirementIds reference {ref} is not registered in requirements")
    for entry in requirements:
        if entry["status"] == "P":
            gap("requirement-partial-evidence", f"{entry['id']}: partial evidence only per the registry state map",
                "unverified")
        elif entry["status"] in ("U", "N", "B", "D", "S", "Z"):
            gap(f"requirement-state-{entry['status']}", f"{entry['id']}: {entry.get('statusMeaning')}", "missing")
    criteria, dangling_criteria = _clause(unit.get("criterionIds"), index["criteria"], states,
                                          ("verification", "taskLeads", "obligationSource"))
    for ref in dangling_criteria:
        gap("dangling-criterion", f"criterionIds reference {ref} is not registered in acceptanceDefinitions")
    for entry in criteria:
        verification = entry.get("verification") or "no verification recorded"
        if "unverified" in verification.lower() or "unknown" in verification.lower():
            gap("criterion-unverified", f"{entry['id']}: {verification}", "unverified")
        if entry["id"] in index["acceptanceWithoutTask"]:
            gap("criterion-without-task", f"{entry['id']} is registered without a direct task; "
                + (index["gapActions"].get("noDirectTask") or "record the actual source before linking"), "ambiguous")
    amendments = index["amendmentsByUnit"].get(uid) or []
    for amendment in sorted(amendments, key=lambda a: a["key"]):
        if amendment.get("historicalOnly"):
            gap("amendment-historical-only", f"{amendment['key']} is marked historicalOnly; current authorization "
                f"needs an owner decision at {amendment.get('reviewAt') or 'the recorded review'}", "ambiguous")
    intake = []
    for previous in _uniq(unit.get("previousIds")):
        for mapped in index["previousUnitMap"].get(previous) or [previous]:
            flags = index["intakeFlags"].get(mapped)
            if flags:
                intake.append({"previousId": mapped, "flags": list(flags)})
            else:
                gap("intake-not-approved", f"{mapped}: no intake flags recorded; an empty flag list conveys no approval")
    specs = []
    for spec_id in _uniq(unit.get("specificationIds")):
        row = index["specs"].get(spec_id)
        if row is None:
            gap("dangling-specification", f"specificationIds reference {spec_id} is not registered")
        else:
            specs.append({"id": spec_id, "name": row.get("name"), "purpose": row.get("purpose"),
                          "spec": row.get("spec"), "plan": row.get("plan"), "taskFile": row.get("taskFile"),
                          "baseline": row.get("baseline")})
    if not (tasks or requirements or criteria) and unit.get("taskType") not in CHECKPOINT_TYPES:
        gap("no-direct-clause", "no original task, requirement or criterion link on this unit; "
            + (index["gapActions"].get("noTaskPackage") or "the owning checkpoint owns scenario discovery"), "ambiguous")

    # --- package context --------------------------------------------------------
    module = index["modules"].get(package.get("module")) or {}
    package_criteria = _uniq(plan.get("criteria")) + _uniq(plan.get("relatedCriteria"))
    if not package_criteria and not package.get("acceptanceIds") and not package.get("linkedAcceptanceIds"):
        if unit.get("taskType") in CHECKPOINT_TYPES:
            gap("acceptance-source-missing", "no acceptance criteria registered for the package", "missing")
    unresolved_package = (index["unresolved"].get("packages") or {}).get(key)
    if unresolved_package:
        gap("package-unresolved", f"{key}: {unresolved_package.get('needed')}", "missing")
    blocked_package = (index["unresolved"].get("blockedPackages") or {}).get(key)
    if blocked_package:
        gap("package-blocked", f"{key}: {blocked_package}", "hold")
    missing_trace = (index["unresolved"].get("missingTrace") or {}).get(key)
    if missing_trace:
        gap("missing-trace", f"{key}: untraced slots {', '.join(sorted(missing_trace))}")
    if package.get("untraced"):
        gap("untraced-paths", f"{key}: {_pretty(package.get('untraced'))}")
    suites = _uniq(plan.get("suites"))
    candidate_only = _uniq(plan.get("candidateOnly"))
    scope_leads = _uniq(plan.get("scopeReviewLeads"))
    if not suites and not candidate_only:
        gap("no-direct-suite", "no direct suite candidate registered for the package; "
            + (index["gapActions"].get("noSuite") or "no inference from candidate files"), "missing")
    unowned = [s for s in suites if s in index["noDirectTestOwner"]]
    if unowned:
        gap("unowned-test", f"suite candidates without a direct test owner: {_pretty(unowned)}", "missing")
    unindexed = [s for s in suites + candidate_only + scope_leads if s not in index["tests"]]
    if unindexed:
        gap("unindexed-test", f"test candidates absent from the registry test index: {_pretty(unindexed)}", "unverified")
    if suites or candidate_only or scope_leads:
        gap("test-execution-unverified", "suite execution is unknown on the pin; no scoped pass is credited here",
            "unverified")
    for gate_id in _uniq(unit.get("releaseGates")):
        gate = index["gates"].get(gate_id)
        if gate is None:
            gap("dangling-gate", f"releaseGates reference {gate_id} is not registered in blockers")
        elif gate.get("state") != "CLOSED":
            gap("gate-open", f"{gate_id}: {gate.get('state')} — {gate.get('reason')}", "hold")
    if unit.get("issueId") and unit["issueId"] not in index["issues"]:
        gap("dangling-issue", f"issueId {unit['issueId']} is not registered in issues")
    for decision_id in _uniq(plan.get("decisions")):
        if decision_id not in index["decisions"]:
            gap("dangling-decision", f"plan decision {decision_id} is not registered in decisions")
    if unit.get("taskType") in IMPLEMENT_TYPES:
        gap("tier-unrecorded", "delivery tier (Light/Medium/Heavy) is not recorded in the registry; "
            "the manager classifies before work", "missing")
        gap("perf-target-unrecorded", "no performance target recorded in the registry; obtain one from PM "
            "if the tier requires it", "unverified")

    # --- contract ---------------------------------------------------------------
    dependencies = []
    for dep in _uniq(unit.get("dependencies")):
        row = units.get(dep)
        if row is None:
            gap("dangling-dependency", f"dependencies reference {dep} is not a registered unit")
        else:
            dependencies.append({"id": dep, "status": row.get("status"), "role": row.get("role"),
                                 "priority": row.get("priority")})
    for input_id in _uniq(unit.get("inputPackages")):
        if input_id not in index["packages"]:
            gap("dangling-input-package", f"inputPackages reference {input_id} is not a registered package")
    gates = []
    for gate_id in _uniq(unit.get("releaseGates")):
        gate = index["gates"].get(gate_id) or {}
        gates.append({"id": gate_id, "state": gate.get("state"), "reason": gate.get("reason"),
                      "exit": gate.get("exit"), "decision": gate.get("decision"),
                      "ownerProposal": gate.get("ownerProposal")})
    issues = []
    if unit.get("issueId"):
        row = index["issues"].get(unit["issueId"])
        if row is not None:
            issues.append({"id": unit["issueId"], "severity": row.get("severity"), "kind": row.get("kind"),
                           "package": row.get("package"), "evidenceAndImpact": row.get("evidenceAndImpact"),
                           "correctionAndAcceptance": row.get("correctionAndAcceptance"),
                           "current": row.get("current"), "status": row.get("status")})
    existing_missing = [package.get("acceptance")] + list(package.get("remainingActions") or [])
    existing_missing = [text for text in existing_missing if text]
    excluded = list(EXCLUDED)
    if plan.get("restriction"):
        excluded.append("Package restriction · " + plan["restriction"])
    if package.get("applicability"):
        excluded.append("Applicability limit · " + package["applicability"])
    for reservation in _uniq(plan.get("reservations")):
        excluded.append(f"Historical hold {reservation} applies to this package; reconcile the recorded slice "
                        "with PM before any writer in its paths")
    if phase_id == "07":
        excluded.append("One evidence pass only; no feature or provider configuration during investigation")
    if unit.get("taskType") == "hold":
        excluded.append("Keep all holds frozen until documented clearance; " + (plan.get("closure") or
                        "no write, conversion or schema change before the recorded disposition"))
    excluded.append("Where the cited specification is silent, deny new offline writes and seek an explicit scope "
                    "decision before extending any endpoint, privilege or schema")
    tests_entries = []
    suite_roles = {}
    for suite, role_flag in ([(s, "suite") for s in suites] + [(s, "candidate") for s in candidate_only]
                             + [(s, "lead") for s in scope_leads]):
        if suite in suite_roles:
            continue
        suite_roles[suite] = role_flag
        meta = index["tests"].get(suite) or {}
        tests_entries.append({"path": suite, "family": meta.get("family"), "signals": meta.get("signals"),
                              "execution": meta.get("execution") or "unverified", "unowned": suite in unowned,
                              "candidateOnly": role_flag == "candidate", "scopeReviewLead": role_flag == "lead"})
    checks = list(plan.get("checks") or [])
    checks_text = " ".join(checks).lower()
    db_plan = {"tables": _uniq(package.get("tables")), "migrations": _uniq(package.get("migrations")),
               "unitMigration": unit.get("migration"),
               "note": "PM allocates the next free migration only after checking the current journal and all "
                       "reservations; no changes to applied history"}
    if re.search("money|financial|ledger|stock|rollback|database|concurrency", checks_text):
        db_plan["isolation"] = "isolated DB, capture before/after and rollback; approved PG 18.7 required for real locks"
    ui_plan = {"pages": _uniq(package.get("pages")), "endpoints": _uniq(package.get("endpoints"))}
    if "browser" in checks_text or ui_plan["pages"]:
        ui_plan["viewport"] = "desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch"
    review_plan = {"policy": "docs/delivery-pipeline.md", "recorded": list(unit.get("reviewHistory") or []),
                   "retests": list(unit.get("retestHistory") or []),
                   "rule": "independent cross-family --read-only review per the delivery tier; an author never "
                           "certifies their own work and round counts carry across handoff"}
    ci_plan = {"gate": "ci-gate must pass; missing, pending, failed or skipped required checks are not green",
               "recorded": list(unit.get("testResults") or []),
               "vocabulary": "PASSED / FAILED / BLOCKED / NOT_EXECUTED / INCONCLUSIVE against the exact tested SHA"}
    contract = {
        "id": uid,
        "source": "docs/management/PROJECT-STATUS.json#/execution/units/" + uid,
        "candidate": (registry.get("synchronization") or {}).get("candidate"),
        "registryHead": (registry.get("metadata") or {}).get("head"),
        "admission": ADMISSION,
        "interactiveCheckpoint": registry.get("interactiveWork", {}).get(uid),
        "evidenceStatus": "unverified",
        "primary": primary_map[role],
        "role": {"id": role, "title": ROLES.get(role), "branchPattern": policy["branch"],
                 "counterpart": policy["counterpart"], "boundaries": list(policy["boundaries"]),
                 "lanePeers": _uniq(plan.get("roles")), "authorityDoc": f"docs/management/roles/{role}.md"
                 if role else None, "sharedRules": SHARED_RULES},
        "routing": {"policyPhase": phase_id, "phaseName": phase_name, "phaseEntry": phase_entry,
                    "phaseSteps": phase_steps, "phaseExit": phase_exit,
                    "contractPath": f"docs/execution/{PHASES[phase_id][0]}/{key}/README.md",
                    "registryPhase": unit.get("phase"), "category": package.get("category"),
                    "originalCategory": package.get("originalCategory")},
        "unit": {"taskType": unit.get("taskType"), "priority": unit.get("priority"),
                 "severity": unit.get("severity"), "status": unit.get("status"), "owner": unit.get("owner"),
                 "assigned": unit.get("owner") is not None, "version": unit.get("version"),
                 "sourcePhase": unit.get("sourcePhase"), "story": unit.get("story"),
                 "sourceState": letter, "sourceStateMeaning": states.get(letter) if letter else None,
                 "migration": unit.get("migration"), "previousIds": _uniq(unit.get("previousIds")),
                 "issueId": unit.get("issueId"), "gateId": unit.get("gateId"),
                 "context": unit.get("context"), "definitionOfDone": unit.get("definitionOfDone"),
                 "review": unit.get("review"), "handoff": unit.get("handoff"),
                 "checksRef": unit.get("checksRef"), "scopeRef": unit.get("scopeRef"),
                 "marker": unit.get("marker")},
        "original": {"tasks": tasks, "requirements": requirements, "criteria": criteria,
                     "specifications": specs, "extraSources": _uniq(unit.get("extraSources")),
                     "amendments": [{"key": a["key"], "source": a.get("source"), "line": a.get("line"),
                                     "mentions": _uniq(a.get("mentions")), "reviewAt": a.get("reviewAt"),
                                     "historicalOnly": bool(a.get("historicalOnly"))}
                                    for a in sorted(amendments, key=lambda x: x["key"])],
                     "intakeFlags": intake},
        "package": {"id": key, "module": package.get("module"),
                    "moduleName": module.get("name"),
                    "objective": package.get("objective"), "implementation": package.get("implementation"),
                    "acceptance": package.get("acceptance"), "sourceDelta": package.get("sourceDelta"),
                    "caseDesign": list(package.get("caseDesign") or []),
                    "scenarios": _scenarios(key, package, plan),
                    "plannedProbe": plan.get("plannedProbe"), "coverage": package.get("coverage"),
                    "remainingActions": list(package.get("remainingActions") or []),
                    "restriction": plan.get("restriction"), "closure": plan.get("closure"),
                    "decisions": _uniq(plan.get("decisions")), "checks": checks,
                    "requirements": _uniq(plan.get("requirements")), "criteria": package_criteria,
                    "stationContext": _uniq(plan.get("stations")),
                    "release": package.get("release")},
        "existing": {"state": letter, "meaning": states.get(letter) if letter else None,
                     "supportedBehavior": package.get("implementation"), "delta": package.get("sourceDelta"),
                     "missing": existing_missing,
                     "disclaimer": "Existing-behavior wording is the registry package summary, not a verified "
                                   "runtime observation; confirm on the pin before relying on it"},
        "paths": {"reservedFiles": _uniq(unit.get("reservedFiles")),
                  "sharedFiles": _uniq(package.get("sharedFiles")),
                  "changedPaths": _uniq(package.get("changedPaths")),
                  "sourcePaths": _uniq(package.get("sourcePaths")),
                  "trace": {slot: _uniq(items) for slot, items in sorted((package.get("trace") or {}).items())},
                  "sharedBoundaries": [{"name": name, "packages": _uniq((index["zones"].get(name) or {}).get("packages")),
                                        "paths": _uniq((index["zones"].get(name) or {}).get("paths")),
                                        "coordination": (index["zones"].get(name) or {}).get("coordination")}
                                       for name in _uniq(unit.get("sharedBoundaries"))],
                  "status": "unverified", "note": UNVERIFIED},
        "tests": {"suites": tests_entries, "candidateOnly": candidate_only,
                  "scopeReviewLeads": scope_leads,
                  "unowned": unowned, "receipts": "docs/execution/evidence/reconciliation.json",
                  "status": "unverified", "note": UNVERIFIED},
        "evidence": {"unitEvidence": list(unit.get("evidence") or []),
                     "testResults": list(unit.get("testResults") or []),
                     "reviewHistory": list(unit.get("reviewHistory") or []),
                     "retestHistory": list(unit.get("retestHistory") or []),
                     "commitSha": unit.get("commitSha"), "testedSha": unit.get("testedSha"),
                     "pullRequest": unit.get("pullRequest"),
                     "packageEvidence": package.get("evidence"),
                     "packageVerification": package.get("verification"),
                     "currentVerification": package.get("currentVerification"),
                     "historicalReferences": _uniq(package.get("historicalReferences")),
                     "disclaimer": EVIDENCE_DISCLAIMER},
        "coordination": {"dependencies": dependencies, "inputPackages": _uniq(unit.get("inputPackages")),
                         "planInputs": _uniq(plan.get("inputs")),
                         "sharedBoundaryNames": _uniq(unit.get("sharedBoundaries")),
                         "reservations": _uniq(plan.get("reservations")),
                         "activeWorkReservation": package.get("activeWorkReservation"),
                         "coordinationStatus": list(package.get("coordinationStatus") or []),
                         "coordinationDoc": "docs/management/COORDINATION.md"},
        "risk": {"riskNotes": package.get("riskNotes"), "confidence": package.get("confidence"),
                 "flags": _uniq(package.get("flags")), "unitBlockers": _uniq(unit.get("blockers")),
                 "gates": gates, "issues": issues,
                 "packageIssues": _uniq(index["issuesByPackage"].get(key, [])),
                 "verification": package.get("verification"),
                 "mode": package.get("mode"), "currentOwner": package.get("currentOwner"),
                 "admittedOwner": package.get("admittedOwner")},
        "scope": {"in": [text for text in (unit.get("objective"), unit.get("acceptance"),
                                           package.get("sourceDelta"), package.get("applicability")) if text],
                  "out": excluded, "release": package.get("release")},
        "steps": {"unitSteps": unit.get("steps"), "phaseSteps": phase_steps,
                  "checklist": [phase_entry, phase_steps,
                                "Confirm the original clause, owner choices and missing delta with PM "
                                + (f"({plan.get('restriction')})" if plan.get("restriction") else ""),
                                "Independent author captures a failing boundary case from the scenarios before "
                                "implementation",
                                "Pin permissions and request validation on server and client; add persistence only "
                                "after PM sequencing; exact money, idempotent keys, rollback and safe errors",
                                "Submit exact revision, diff, migration and recovery implications, independent "
                                "review, integration and rollback evidence"],
                  "exit": phase_exit},
        "testPlan": {"applicableChecks": checks, "environment": _environment(key, package, plan),
                     "fixtures": "Synthetic two-company, two-branch dataset with granted and denied identities; "
                                 "recreate original fixtures before repeating affected integrations",
                     "negative": "Reject an invalid boundary and simulate interruption; re-read state and prove no "
                                 "partial write or private error disclosure",
                     "error": "Generic validation where specified; no private error disclosure",
                     "db": db_plan, "ui": ui_plan,
                     "perf": "No performance target recorded in the registry; do not assume one",
                     "review": review_plan, "ci": ci_plan,
                     "dod": {"reference": unit.get("definitionOfDone"), "stages": STAGES,
                             "rule": "All applicable cases need independent evidence on the exact candidate; "
                                     "a checkbox is never proof; unresolved blocking findings stay open"}},
        "gaps": gaps,
        "meta": {"generator": "docs/management/execution/contract.py",
                 "policy": "G4 / G8", "registryFormat": (registry.get("execution") or {}).get("format"),
                 "note": "Derived only from the registry. Missing or ambiguous evidence is tagged in gaps; "
                         "this contract never marks a unit ready or complete."},
    }
    contract, redacted = _sanitize(contract)
    if redacted:
        contract["gaps"].append({"kind": "unverified", "code": "source-path-redacted",
                                 "detail": f"{redacted} machine-local absolute path(s) in the registry source text "
                                           "were redacted from this contract; inspect the registry original for "
                                           "provenance"})
    return contract


_PRIVATE = re.compile(r"(?:[A-Z]:[\\/](?:Users|Dev|Windows)|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|"
                      r"-----BEGIN[ A-Z]*PRIVATE KEY)")
_DRIVE_PATH = re.compile(r"[A-Za-z]:[\\/](?:Users|Dev|Windows)(?:[^\s`\"<>]*)")


def _sanitize(node):
    """Redact machine-local absolute paths from registry text. Returns (node, hit count).

    Applied to the assembled contract only; registry originals stay untouched.
    Credential and key patterns are never redacted here: they fail the --check
    scan loudly for human inspection instead.
    """
    if isinstance(node, dict):
        out, total = {}, 0
        for key, value in node.items():
            clean, hits = _sanitize(value)
            out[key] = clean
            total += hits
        return out, total
    if isinstance(node, list):
        out, total = [], 0
        for item in node:
            clean, hits = _sanitize(item)
            out.append(clean)
            total += hits
        return out, total
    if isinstance(node, str) and _DRIVE_PATH.search(node):
        return _DRIVE_PATH.sub("<redacted-local-path>", node), len(_DRIVE_PATH.findall(node))
    return node, 0


def check(registry):
    """Resolve every unit and validate links. Returns the counts dict; writes nothing."""
    index = build_index(registry)
    units = index["units"]
    counts = {"units": len(units), "resolved": 0, "failed": 0,
              "primary": Counter(), "gapsTotal": 0, "gapKinds": Counter(), "gapCodes": Counter(),
              "byTaskType": Counter(), "byPolicyPhase": Counter(),
              "holdGaps": 0, "danglingLinks": 0,
              "unownedSuites": len(index["noDirectTestOwner"]),
              "sourceHash": checksum(registry),
              "candidate": (registry.get("synchronization") or {}).get("candidate")}
    problems, gap_codes = [], set()
    for uid in sorted(units):
        try:
            contract = resolve(registry, index, uid)
            rendered = json.dumps(contract, ensure_ascii=False, sort_keys=True)
        except Exception as exc:  # noqa: BLE001 - report any resolution failure precisely
            counts["failed"] += 1
            problems.append(f"{uid}: resolution failed: {exc!r}")
            continue
        counts["resolved"] += 1
        counts["primary"][contract["primary"]] += 1
        counts["byTaskType"][contract["unit"]["taskType"]] += 1
        counts["byPolicyPhase"][contract["routing"]["policyPhase"]] += 1
        counts["gapsTotal"] += len(contract["gaps"])
        for item in contract["gaps"]:
            gap_codes.add(item["code"])
            counts["gapKinds"][item["kind"]] += 1
            counts["gapCodes"][item["code"]] += 1
            if item["kind"] == "hold":
                counts["holdGaps"] += 1
            if item["code"].startswith("dangling-"):
                counts["danglingLinks"] += 1
        if _PRIVATE.search(rendered):
            problems.append(f"{uid}: private reference pattern in contract output")
        # Contract-internal link validation against the registry sections.
        if contract["package"]["id"] not in index["packages"]:
            problems.append(f"{uid}: contract package missing from execution packages")
        if contract["primary"] not in ("AGENT-1", "AGENT-2", "PM"):
            problems.append(f"{uid}: primary outside the routing map")
        for entry in contract["coordination"]["dependencies"]:
            if entry["id"] not in units:
                problems.append(f"{uid}: dependency {entry['id']} unresolved")
        for entry in contract["original"]["intakeFlags"]:
            if entry["previousId"] not in index["intakeFlags"]:
                problems.append(f"{uid}: intake flag source {entry['previousId']} unregistered")
    # Determinism spot check on fixed samples.
    sample = sorted(units)[:3] + sorted(units)[-2:]
    for uid in sample:
        first = resolve(registry, index, uid)
        again = resolve(registry, index, uid)
        if json.dumps(first, sort_keys=True) != json.dumps(again, sort_keys=True):
            problems.append(f"{uid}: resolution is not deterministic")
    if problems:
        raise SystemExit("contract check failed:\n" + "\n".join(problems[:40]))
    counts["primary"] = dict(counts["primary"])
    counts["gapKinds"] = dict(counts["gapKinds"])
    counts["gapCodes"] = dict(sorted(counts["gapCodes"].items()))
    counts["byTaskType"] = dict(sorted(counts["byTaskType"].items()))
    counts["byPolicyPhase"] = dict(sorted(counts["byPolicyPhase"].items()))
    counts["gapCodesRegistered"] = sorted(gap_codes)
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("id", nargs="?", help="execution unit ID, e.g. X-SEC-007-T001")
    parser.add_argument("--check", action="store_true",
                        help="resolve every unit, validate links and print counts; no writes")
    args = parser.parse_args()
    if bool(args.check) == bool(args.id):
        parser.error("pass exactly one of UNIT-ID or --check")
    registry = load()
    if args.check:
        print(json.dumps(check(registry), ensure_ascii=False, indent=2))
    else:
        try:
            contract = resolve(registry, build_index(registry), args.id)
        except KeyError as exc:
            parser.error(str(exc).strip("'\"") + "; run --check for the full ID list")
        print(json.dumps(contract, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
