"""Offline T3 routing suggestions. Never grant credentials or launch a worker."""
import argparse
import json
from pathlib import Path

POOL = Path(__file__).resolve().parents[3] / "agents/shared/MODEL-POOL.json"
PURPOSES = ("coordinate", "plan", "tools", "implement", "test", "review", "contracts", "documentation")
FAMILIES = ("GPT", "GLM", "DeepSeek", "Gemini")


def candidates(purpose, level, allow, denied, author=None, reviewer=None):
    """Allow list is the operator's live, pre-screened intersection, never inferred."""
    if purpose in ("review", "test") and not author:
        raise ValueError("provide the implementer family before independent work")
    if purpose not in PURPOSES or level not in (1, 2, 3, 4):
        raise ValueError("unsupported task")
    for m in json.loads(POOL.read_text(encoding="utf8"))["models"]:
        key = m["providerInstanceId"] + ":" + m["model"]
        if key not in allow or key in denied or purpose not in m["uses"]:
            continue
        if m["family"] in {author, reviewer} or m["model"] == "gpt-6.2-astra":
            continue
        effort = "high" if level >= 3 or purpose in ("review", "plan") else "medium"
        if effort not in m["effort"] and level == 1 and purpose not in ("review", "plan"):
            effort = "low"
        if effort not in m["effort"]:
            continue
        options = {m["control"]: effort}
        if m.get("serviceTier") == "priority":
            options["serviceTier"] = "priority"
        elif m["speed"] != "owner exception" or m["family"] not in {"GLM", "Gemini", "DeepSeek"}:
            continue
        yield dict(providerInstanceId=m["providerInstanceId"], model=m["model"],
                   options=options, family=m["family"], speed=m["speed"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("purpose", choices=PURPOSES)
    parser.add_argument("level", type=int, choices=range(1, 5))
    parser.add_argument("--allow", action="append", default=[], help="approved available provider:model, repeatable")
    parser.add_argument("--exclude", action="append", default=[], help="exhausted, unsafe or unavailable provider:model")
    parser.add_argument("--author", choices=FAMILIES)
    parser.add_argument("--reviewer", choices=FAMILIES, help="first review family to exclude")
    args = parser.parse_args()
    try:
        options = list(candidates(args.purpose, args.level, args.allow, args.exclude, args.author, args.reviewer))
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps({"decision": "PM_SELECTION" if options else "PAUSE", "candidates": options}, indent=2))
