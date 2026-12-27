"""Delivery verification helpers: Git / PR / CI SHA evidence. Read-only draft.

Local, offline companion to :mod:`runner`. Verifies that a delivery candidate
(an isolated worktree at an exact commit SHA) matches its expected SHA, that a
branch points at it, and that locally collected CI evidence records cover the
required checks for that same SHA and are fresh. Stdlib only. No network, no
git writes, no application imports, no task-truth source: callers supply the
expected SHA and the evidence directory; this module never fetches CI status
from anywhere.

Evidence record schema (one JSON object per file in the evidence directory)::

    {"check": "ci-gate", "sha": "<40 hex>", "status": "success",
     "ran_at": "2026-12-27T01:23:45+00:00", "source": "github-actions",
     "pr": 123, "url": "https://...optional..."}
    sha: the exact commit SHA the check ran against; status: success | failed
    | cancelled | skipped (success synonyms: success, passed, ok); ran_at:
    ISO-8601 with timezone; source: provenance label; pr/url optional.

Importable API (this directory must be on sys.path so ``runner`` resolves)::

    from delivery_check import (DeliveryExpectation, DeliveryReport,
                                CiEvidenceRecord, CiEvidenceReport,
                                verify_worktree_sha, verify_branch_points_at,
                                verify_ci_evidence, load_ci_records,
                                write_ci_record, resolve_commit, normalize_commit_sha)

CLI::

    python -B delivery_check.py --worktree F:\\wt\\station --sha <40 hex> \\
        --branch pospay/p01 --evidence-dir F:\\runs\\ci-evidence \\
        --require ci-gate --require pg-qa --max-age-seconds 86400

Report the tested commit: ``DeliveryReport.ok`` is True only when every
section passes; missing, pending, failed, stale or SHA-mismatched evidence is
not green. Gaps: evidence files are unsigned local JSON (hosts must control
the directory's ACL); freshness uses the local clock; PR mergeability and
remote check APIs are out of scope by design (offline draft).
"""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Mapping

from runner import (AuthorizationError, GitProbeError, WorktreeVerifier,
                    WorktreeSpec, CleanlinessMode, git_probe,
                    normalize_commit_sha, write_json_atomic, resolve_commit)

__all__ = [
    "DeliveryExpectation", "DeliveryReport", "CiEvidenceRecord",
    "CiEvidenceReport", "verify_worktree_sha", "verify_branch_points_at",
    "verify_ci_evidence", "load_ci_records", "write_ci_record",
    "resolve_commit", "normalize_commit_sha", "HOME", "ROOT",
]

HOME = Path(__file__).resolve().parent
PM = HOME.parent
ROOT = PM.parents[1]

SUCCESS_STATUSES = frozenset({"success", "passed", "ok"})
FAILED_STATUSES = frozenset({"failure", "failed", "error", "cancelled", "timed_out"})
PENDING_STATUSES = frozenset({"pending", "queued", "in_progress", "expected"})
DEFAULT_MAX_AGE_SECONDS = 24 * 3600


@dataclass(frozen=True, slots=True)
class CiEvidenceRecord:
    check: str
    sha: str
    status: str
    ran_at: str
    source: str
    pr: int | None = None
    url: str | None = None

    @classmethod
    def from_dict(cls, payload: Mapping, origin: Path) -> "CiEvidenceRecord":
        try:
            record = cls(
                check=str(payload["check"]), sha=normalize_commit_sha(payload["sha"]),
                status=str(payload["status"]).lower(), ran_at=str(payload["ran_at"]),
                source=str(payload["source"]),
                pr=payload.get("pr"), url=payload.get("url"))
        except (KeyError, TypeError, ValueError) as malformed:
            raise ValueError(f"malformed CI evidence record {origin.name}: {malformed}") from malformed
        for name in ("check", "source"):
            if not getattr(record, name).strip():
                raise ValueError(f"empty {name} in {origin.name}")
        _parse_timestamp(record.ran_at, origin.name)
        return record


def _parse_timestamp(value: str, origin: str) -> datetime:
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as malformed:
        raise ValueError(f"unparsable ran_at in {origin}: {value!r}") from malformed
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp


def write_ci_record(evidence_dir: Path, record: CiEvidenceRecord) -> Path:
    """Persist one CI evidence record atomically; host owns the directory ACL."""
    if record.sha != record.sha.lower() or len(record.sha) != 40:
        raise ValueError("record sha must be a full 40-hex commit SHA")
    _parse_timestamp(record.ran_at, "write_ci_record")
    path = evidence_dir / f"{record.check}.{record.sha[:12]}.json"
    write_json_atomic(path, {"check": record.check, "sha": record.sha,
                             "status": record.status, "ran_at": record.ran_at,
                             "source": record.source, "pr": record.pr, "url": record.url})
    return path


def load_ci_records(evidence_dir: Path) -> tuple[list[CiEvidenceRecord], list[str]]:
    """Load *.json evidence records; unparsable files are reported, not hidden."""
    records: list[CiEvidenceRecord] = []
    problems: list[str] = []
    if not evidence_dir.is_dir():
        return [], [f"evidence dir missing: {evidence_dir}"]
    for path in sorted(evidence_dir.glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            records.append(CiEvidenceRecord.from_dict(payload, path))
        except (OSError, json.JSONDecodeError, ValueError) as malformed:
            problems.append(f"{path.name}: {malformed}")
    return records, problems


@dataclass(frozen=True, slots=True)
class CiEvidenceReport:
    ok: bool
    passed_checks: tuple[str, ...]
    missing_checks: tuple[str, ...]
    failed_checks: tuple[str, ...]
    pending_checks: tuple[str, ...]
    stale_checks: tuple[str, ...]
    sha_mismatched_files: tuple[str, ...]
    problems: tuple[str, ...]

    def to_dict(self) -> dict:
        return {"ok": self.ok, "passed": list(self.passed_checks),
                "missing": list(self.missing_checks), "failed": list(self.failed_checks),
                "pending": list(self.pending_checks), "stale": list(self.stale_checks),
                "sha_mismatched": list(self.sha_mismatched_files),
                "problems": list(self.problems)}


def verify_ci_evidence(evidence_dir: Path, expected_sha: str, required_checks: tuple[str, ...],
                       max_age_seconds: float = DEFAULT_MAX_AGE_SECONDS,
                       now: datetime | None = None) -> CiEvidenceReport:
    """All required checks must exist, be successful, match the SHA and be fresh."""
    expected_sha = normalize_commit_sha(expected_sha)
    now = now or datetime.now(timezone.utc)
    records, problems = load_ci_records(evidence_dir)
    by_check: dict[str, list[CiEvidenceRecord]] = {}
    for record in records:
        by_check.setdefault(record.check, []).append(record)
    passed, missing, failed, pending, stale = [], [], [], [], []
    mismatched = [f"{r.check}@{r.sha}" for r in records if r.sha != expected_sha]
    for check in required_checks:
        candidates = by_check.get(check, [])
        if not candidates:
            missing.append(check)
            continue
        matching = [r for r in candidates if r.sha == expected_sha]
        if not matching:
            mismatched.append(f"required {check} has no record for {expected_sha}")
            continue
        record = max(matching, key=lambda r: _parse_timestamp(r.ran_at, check))
        if record.status in SUCCESS_STATUSES:
            age = now - _parse_timestamp(record.ran_at, check)
            if age.total_seconds() < 0 or age.total_seconds() > max_age_seconds:
                stale.append(check)
            else:
                passed.append(check)
        elif record.status in FAILED_STATUSES:
            failed.append(check)
        elif record.status in PENDING_STATUSES:
            pending.append(check)
        else:
            failed.append(f"{check} (unknown status {record.status!r})")
    problem_list = list(problems)
    seen_checks = [check for check, found in by_check.items()
                   if len({r.sha for r in found}) > 1]
    for check in seen_checks:
        problem_list.append(f"conflicting records for {check}: multiple SHAs present")
    ok = not (missing or failed or pending or stale or mismatched or problem_list)
    return CiEvidenceReport(bool(ok), tuple(passed), tuple(missing), tuple(failed),
                            tuple(pending), tuple(stale), tuple(mismatched),
                            tuple(problem_list))


def verify_worktree_sha(worktree: Path, expected_sha: str,
                        cleanliness: str = "off") -> dict:
    """Offline check: worktree HEAD equals the SHA and isolation holds."""
    spec = WorktreeSpec(path=worktree, pinned_sha=expected_sha,
                        cleanliness=CleanlinessMode(cleanliness))
    return WorktreeVerifier().verify(spec)


def verify_branch_points_at(worktree: Path, branch: str, expected_sha: str) -> dict:
    expected_sha = normalize_commit_sha(expected_sha)
    if not branch or any(ch in branch for ch in (" ", "..", "~", "^", ":")):
        raise ValueError(f"unsafe branch name {branch!r}")
    probe = git_probe(["show-ref", "--verify", "--hash", f"refs/heads/{branch}"], worktree)
    if not probe.ok:
        raise GitProbeError(f"branch {branch!r} not found: {probe.stderr_text.strip()}")
    actual = normalize_commit_sha(probe.stdout_text.strip())
    return {"branch": branch, "points_at": actual, "expected": expected_sha,
            "ok": actual == expected_sha}


@dataclass(frozen=True, slots=True)
class DeliveryExpectation:
    sha: str
    branch: str | None = None
    required_checks: tuple[str, ...] = ()
    evidence_dir: Path | None = None
    max_age_seconds: float = DEFAULT_MAX_AGE_SECONDS
    cleanliness: str = "off"


@dataclass(frozen=True, slots=True)
class DeliveryReport:
    ok: bool
    sha: str
    worktree: dict | None
    branch: dict | None
    ci: CiEvidenceReport | None
    problems: tuple[str, ...]

    def to_dict(self) -> dict:
        return {"ok": self.ok, "sha": self.sha,
                "worktree": self.worktree, "branch": self.branch,
                "ci": self.ci.to_dict() if self.ci else None,
                "problems": list(self.problems)}


def delivery_report(worktree: Path, expectation: DeliveryExpectation) -> DeliveryReport:
    """Combine SHA, branch and CI evidence sections into one verdict."""
    expected_sha = normalize_commit_sha(expectation.sha)
    problems: list[str] = []
    worktree_facts: dict | None = None
    branch_facts: dict | None = None
    ci_report: CiEvidenceReport | None = None
    try:
        worktree_facts = verify_worktree_sha(worktree, expected_sha, expectation.cleanliness)
    except (AuthorizationError, ValueError, GitProbeError) as failure:
        problems.append(f"worktree: {failure}")
    if expectation.branch:
        try:
            branch_facts = verify_branch_points_at(worktree, expectation.branch, expected_sha)
            if not branch_facts["ok"]:
                problems.append(f"branch {expectation.branch} at {branch_facts['points_at']}, expected {expected_sha}")
        except (ValueError, GitProbeError) as failure:
            problems.append(f"branch: {failure}")
    if expectation.required_checks and expectation.evidence_dir is None:
        problems.append("ci: required checks need an evidence directory")
    elif expectation.required_checks:
        ci_report = verify_ci_evidence(expectation.evidence_dir, expected_sha,
                                       expectation.required_checks,
                                       expectation.max_age_seconds)
        problems.extend(ci_report.problems)
        for group_name, group in (("missing", ci_report.missing_checks),
                                  ("failed", ci_report.failed_checks),
                                  ("pending", ci_report.pending_checks),
                                  ("stale", ci_report.stale_checks),
                                  ("sha_mismatched", ci_report.sha_mismatched_files)):
            if group:
                problems.append(f"ci {group_name}: {', '.join(group)}")
    ok = not problems
    return DeliveryReport(ok, expected_sha, worktree_facts, branch_facts,
                          ci_report, tuple(problems))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Offline delivery SHA/CI evidence check")
    parser.add_argument("--worktree", required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--branch")
    parser.add_argument("--evidence-dir")
    parser.add_argument("--require", action="append", default=[])
    parser.add_argument("--max-age-seconds", type=float, default=DEFAULT_MAX_AGE_SECONDS)
    parser.add_argument("--cleanliness", choices=[m.value for m in CleanlinessMode], default="off")
    args = parser.parse_args(argv)
    report = delivery_report(Path(args.worktree), DeliveryExpectation(
        sha=args.sha, branch=args.branch,
        evidence_dir=Path(args.evidence_dir) if args.evidence_dir else None,
        required_checks=tuple(args.require), max_age_seconds=args.max_age_seconds,
        cleanliness=args.cleanliness))
    print(json.dumps(report.to_dict(), indent=1))
    return 0 if report.ok else 1


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Use Python without -O")
    sys.exit(main())
