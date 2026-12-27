"""Read only. Neither a lease nor a live recommendation."""
import argparse
import hashlib
import json
from bridge import Bridge
from prepare import PM, ROOT, ROLES, read


def inspect_evidence(view, ref, suite, case_line=None):
    """Select a single registered obligation or test inside the authorized unit."""
    unit = view["unit"]
    audit = read(PM / "REVIEW-042.json")
    evidence = audit["evidencePass"]
    if case_line is not None and suite is None:
        raise ValueError("Select a suite before a case")
    if ref is not None:
        row = audit["obligations"].get(ref)
        if not row or unit["id"] not in row["units"]:
            raise ValueError("Outside this unit's source scope")
        detail = row["inspection"]
        return {"checks": [evidence["checks"][tag] for tag in detail["checks"]],
                "next": evidence["dispositions"][detail["disposition"]],
                "findings": [evidence["findings"][i] for i in detail.get("reviews", [])],
                "id": ref, "unit": unit["id"], "trace": row,
                "actions": [audit["meaning"][row[key]] for key in
                            ("traceAction", "implementationAction", "verificationAction")
                            if key in row]}
    allowed = set(view["testLeads"])
    for name in ("suites", "candidateOnly", "scopeReviewLeads"):
        allowed.update(view["scope"][name])
    for field in ("originalTaskIds", "requirementIds", "criterionIds", "extraSources"):
        for key in unit[field]:
            row = audit["obligations"][key]
            allowed.update(row.get("testLeads", []))
            allowed.update(row.get("indirectTestsViaTask", []))
    if suite not in allowed or suite not in audit["suites"]:
        raise ValueError("Outside this unit's test scope")
    meta = audit["suites"][suite]
    path = (ROOT / suite).resolve()
    if not path.is_relative_to(ROOT) or not path.is_file():
        raise ValueError("Expected an indexed local test")
    if hashlib.sha256(path.read_bytes()).hexdigest() != meta["sha"]:
        raise ValueError("Test changed since review")
    if case_line is not None:
        selected = [i for i, c in enumerate(meta["cases"]) if c[0] == case_line]
        if not selected:
            raise ValueError("Expected a declaration start line in this suite")
        detail = meta["inspection"]
        cases = []
        for index in selected:
            info = detail["caseAnalysis"][index]
            item = {"declaration": meta["cases"][index][:3], "analysis": info,
                    "expressions": [s for s in detail["oracleSpans"] if s[3] == index]}
            if "nonMatcherReview" in info:
                item["limitation"] = evidence["nonMatcherActions"][info["nonMatcherReview"]]
            cases.append(item)
        return {"path": suite, "unit": unit["id"], "execution": "unverified",
                "format": evidence["format"], "cases": cases,
                "excluded": detail.get("excludeFromCoverage", {}),
                "findings": [evidence["findings"][i] for i in detail.get("reviews", [])]}
    return {"path": suite, "unit": unit["id"], "execution": "unverified",
            "staticReview": meta, "actions": [audit["testReviewActions"][s] for s in meta["followUp"]]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("role", choices=ROLES)
    parser.add_argument("id", nargs="?")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--obligation")
    selection.add_argument("--suite")
    parser.add_argument("--case-line", type=int)
    args = parser.parse_args()
    if args.case_line is not None and args.suite is None:
        parser.error("--case-line requires --suite")
    focused = args.obligation is not None or args.suite is not None
    if focused and not args.id:
        parser.error("Supply a unit ID for an evidence lookup")
    bridge = Bridge(args.role)
    if args.id:
        view = bridge.call("task_context", {"id": args.id})
        if focused:
            try:
                view = inspect_evidence(view, args.obligation, args.suite, args.case_line)
            except ValueError as exc:
                parser.error(str(exc))
        print(json.dumps(view, ensure_ascii=False, indent=2))
    else:
        print("No live grants. Local planning queue only.")
        for key in bridge.data["roles"][args.role]["queue"]:
            row = bridge.data["units"][key]
            print(key, row["priority"], row["phase"], row["status"], row["objective"])
